import express, { type NextFunction, type Request, type Response } from 'express';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { z } from 'zod';
import sharp from 'sharp';
import {
  captionBasisSchema, captionLengths, captionSchema, creativeReference, storyFormat, directionSchema, focusSchema, frameSchema, httpsUrl, ideaSchema, identifier, languageSchema, mediaSchema,
  permissionSchema, presetInput, text, type Bootstrap, type MusicChoice, type Workspace,
} from '../shared/domain.ts';
import { authentication } from './auth.ts';
import { presets, type Configuration } from './config.ts';
import { publicAsset, publicReceipt, Store } from './db.ts';
import { AppError } from './errors.ts';
import { editorialResolution, nearDuplicate, renderSlide } from './images.ts';
import { BufferDrafts, type DraftProvider } from './providers/buffer.ts';
import { LiveEditorial } from './providers/editorial.ts';
import { FixtureDrafts, FixtureEditorial } from './providers/fixtures.ts';
import { PHOTO_BYTES_MAX } from './providers/http.ts';
import { Publication } from './publication.ts';
import { rightsOrder, StudioProduction } from './production.ts';
import type { EditorialProvider } from './providers/types.ts';

const revision = z.number().int().positive();
const note = z.string().trim().max(500);
const decision = z.object({ revision, decision: z.enum(['approved', 'declined']), reason: note.optional() }).strict();
const patchStory = z.object({ revision, caption: captionSchema.optional(), captionBasis: captionBasisSchema.optional(), media: mediaSchema.optional(), title: text(170).optional(), angle: text(1100).optional(), savedForLater: z.boolean().optional() }).strict()
  .refine(value => Object.keys(value).some(key => !['revision', 'captionBasis'].includes(key)) &&
    (value.captionBasis === undefined || value.caption !== undefined), 'Enter an edit to save.');
const photoInput = z.object({
  source: httpsUrl, imageUrl: httpsUrl.optional(), title: text(230), creator: z.string().trim().max(180),
  note: z.string().trim().max(600), date: z.string().trim().max(100), exact: z.boolean(),
}).strict();
const cropQuery = z.object({
  frame: frameSchema.default('portrait'),
  x: z.coerce.number().pipe(focusSchema.shape.x).default(50), y: z.coerce.number().pipe(focusSchema.shape.y).default(50),
}).strict();
const rawUpload = express.raw({ type: 'multipart/form-data', limit: PHOTO_BYTES_MAX + 48 * 1024 });

export function createApp(config: Configuration, overrides: { editorial?: EditorialProvider; drafts?: DraftProvider } = {}) {
  const app = express();
  const auth = authentication(config);
  const store = new Store(config.databasePath, config.fixture, config.brands);
  const live = new LiveEditorial(config);
  const editorial = overrides.editorial || (config.fixture ? new FixtureEditorial() : live);
  const draftProvider = config.fixture ? overrides.drafts || new FixtureDrafts() : new BufferDrafts(config.bufferToken);
  const publication = new Publication(store, config, draftProvider);
  const registered = new Set(config.brands.map(brand => brand.id));
  const production = new StudioProduction(store, editorial);

  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.set({
      'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'self'; img-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
    });
    next();
  });
  app.get('/healthz', (_req, res) => {
    store.db.prepare('SELECT 1').get();
    res.type('text').send('ok');
  });
  app.use('/api', (req, _res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.get('x-mi-action') !== '1') {
      return next(new AppError(403, 'action_origin', 'This action must come from the editorial workspace.'));
    }
    next();
  });
  app.use('/api', express.json({ limit: '64kb' }));

  app.post('/api/session', (req, res) => {
    auth.login(req, res, z.string().max(500).parse(req.body?.password));
  });
  app.use('/api', auth.authenticate);
  app.delete('/api/session', (_req, res) => { auth.logout(res); });
  app.get('/api/bootstrap', (_req, res) => {
    const bootstrap: Bootstrap = {
      fixture: config.fixture, presets,
      brands: config.brands.map(brand => ({ ...brand, draftTarget: config.targets.get(brand.id)?.handle ?? null })),
      providers: { research: editorial.research, vision: editorial.vision, caption: editorial.caption, music: editorial.music,
        draft: config.allowBuffer && (config.fixture || Boolean(config.bufferToken)) },
    };
    res.json(bootstrap);
  });

  const brandRoute = '/api/brands/:brand';
  const storyRoute = brandRoute + '/stories/:id';
  const getBrand = (req: Request) => {
    const brand = identifier.parse(req.params.brand);
    if (!registered.has(brand)) throw new AppError(404, 'brand_missing', 'This brand is unavailable.');
    return brand;
  };
  const getStory = (req: Request) => store.get(getBrand(req), identifier.parse(req.params.id));
  const workspace = (req: Request): Workspace => {
    const story = production.recover(getStory(req));
    const attempt = store.attempt(story.id);
    return {
      story,
      assets: store.assetList(story.id).sort((a, b) => rightsOrder[a.eligibility.status] - rightsOrder[b.eligibility.status] || b.visualScore - a.visualScore),
      receipt: publicReceipt(attempt),
      approvedCaption: attempt && attempt.state !== 'rejected' ? attempt.snapshot.text : null,
    };
  };
  const studioStory = (req: Request) => {
    const story = getStory(req);
    if (story.status !== 'approved') throw new AppError(409, 'needs_selection', 'Select this story for Studio first.');
    return story;
  };
  const presetsRoute = brandRoute + '/presets';
  app.get(presetsRoute, (req, res) => { res.json(store.presets(getBrand(req))); });
  app.post(presetsRoute, (req, res) => { res.status(201).json(store.savePreset(getBrand(req), presetInput.parse(req.body))); });
  app.put(presetsRoute + '/:preset', (req, res) => {
    const { profile, revision: expected } = z.object({ revision, profile: presetInput }).strict().parse(req.body);
    res.json(store.savePreset(getBrand(req), profile, { id: identifier.parse(req.params.preset), revision: expected }));
  });
  app.post(presetsRoute + '/:preset/duplicate', (req, res) => {
    const brand = getBrand(req);
    const { name } = z.object({ name: text(70).optional() }).strict().parse(req.body);
    const { id: _id, revision: _revision, ...profile } = store.preset(brand, identifier.parse(req.params.preset));
    res.status(201).json(store.savePreset(brand, { ...profile, name: name || profile.name.slice(0, 62) + ' copy' }));
  });
  app.get(brandRoute + '/creative-reference', (req, res) => { res.json(store.creativeReference(getBrand(req))); });
  app.post(brandRoute + '/creative-reference/screenshot',
    express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: '6mb' }), async (req, res) => {
      const brand = getBrand(req);
      if (config.fixture || !live.vision) throw new AppError(503, 'reference_vision', 'Screenshot notes need a live vision connection.');
      if (!Buffer.isBuffer(req.body) || !req.body.length) throw new AppError(415, 'reference_image', 'Choose a still JPEG, PNG or WebP screenshot.');
      await production.once(brand + '/creative-reference/screenshot', async () => {
        let jpeg: Buffer;
        try {
          const image = sharp(req.body, { limitInputPixels: 24_000_000 });
          const metadata = await image.metadata();
          if (!['jpeg', 'png', 'webp'].includes(metadata.format || '') || (metadata.pages || 1) > 1) throw new Error('Unsupported upload');
          jpeg = await image.autoOrient().resize({ width: 1400, height: 1600, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer();
        } catch {
          throw new AppError(415, 'reference_image', 'Choose a readable still JPEG, PNG or WebP screenshot.');
        }
        res.json(await live.model.readReference(jpeg));
      });
    });
  app.put(brandRoute + '/creative-reference', (req, res) => {
    const brand = getBrand(req);
    const { revision, ...input } = creativeReference.extend({ revision: z.number().int().nonnegative() }).parse(req.body);
    res.json(store.saveCreativeReference(brand, revision, input));
  });
  app.get(brandRoute + '/stories', (req, res) => { res.json(store.list(getBrand(req))); });
  app.post(brandRoute + '/discover', async (req, res) => {
    const brand = getBrand(req);
    const body = z.object({ presetId: identifier, direction: directionSchema, language: languageSchema.optional(), format: storyFormat.optional() }).strict().parse(req.body);
    const saved = store.preset(brand, body.presetId);
    const preset = { ...saved, language: body.language || saved.language };
    await production.once(brand + '/discovery', async () => {
      const history = store.discoveryHistory(brand);
      const previous = history.map(story => story.subject);
      const ideas = await editorial.discover({ preset, direction: body.direction, previous, history,
        format: body.format, guidance: store.creativeGuidance(brand) });
      res.status(201).json(store.addIdeas(brand, preset, body.direction, ideas));
    });
  });
  app.post(brandRoute + '/sourced-story', (req, res) => {
    const brand = getBrand(req);
    const body = z.object({
      presetId: identifier, direction: directionSchema, language: languageSchema.optional(), title: text(170), subject: text(180),
      kind: ideaSchema.shape.kind, date: text(100), place: text(140), angle: text(1100),
      sourceTitle: text(220), source: httpsUrl, evidence: text(1600), photoSource: httpsUrl.optional(),
    }).strict().parse(req.body);
    const saved = store.preset(brand, body.presetId);
    const [story] = store.addIdeas(brand, { ...saved, language: body.language || saved.language }, body.direction, [{
      title: body.title, subject: body.subject, date: body.date, place: body.place, kind: body.kind, angle: body.angle,
      aliases: [], context: [],
      sources: [{ title: body.sourceTitle, url: body.source, evidence: body.evidence }],
      visuals: {
        note: 'Original photo coverage can be checked in Studio.', strength: 'limited',
        leads: body.photoSource ? [{ url: body.photoSource, note: 'Original source lead supplied by the editor.' }] : [],
      },
    }]);
    if (!story) throw new AppError(409, 'duplicate_story', 'This subject, date and place already exist for this preset.');
    res.status(201).json(story);
  });

  app.get(storyRoute, (req, res) => { res.json(workspace(req)); });
  app.get(storyRoute + '/cover', (req, res) => {
    const story = getStory(req);
    res.set('Cache-Control', 'private, max-age=3600').type('jpeg').send(store.coverPreview(story.brandId, story.id));
  });
  app.patch(storyRoute, (req, res) => {
    const story = getStory(req);
    const { revision, ...edits } = patchStory.parse(req.body);
    store.edit(story.brandId, story.id, revision, edits);
    res.json(workspace(req));
  });
  app.post(storyRoute + '/decision', (req, res) => {
    const story = getStory(req);
    const change = decision.parse(req.body);
    store.edit(story.brandId, story.id, change.revision, { decision: change.decision, skipReason: change.decision === 'declined' ? change.reason : undefined });
    res.json(workspace(req));
  });
  app.post(storyRoute + '/caption', async (req, res) => {
    const story = studioStory(req);
    const { selectionMedia, ...options } = z.object({ selection: text(1200).optional(), direction: directionSchema.optional(), current: captionSchema.optional(),
      length: z.enum(captionLengths).optional(), mode: z.enum(['draft', 'rewrite', 'hook']).optional(),
      selectionMedia: mediaSchema.optional() }).strict().parse(req.body);
    const result = await production.caption(story, options, selectionMedia);
    res.json(result);
  });
  app.post(storyRoute + '/photos', async (req, res) => {
    const story = studioStory(req);
    const { direction, like } = z.object({ direction: directionSchema, like: identifier.optional() }).strict().parse(req.body);
    const example = like ? publicAsset(store.asset(story.id, like)) : undefined;
    const feedback = await production.photos(story, direction, example);
    res.json({ ...workspace(req), feedback });
  });

  app.post(storyRoute + '/prepare', (req, res) => {
    const story = studioStory(req);
    const body = z.object({ revision }).strict().parse(req.body);
    production.begin(story, body.revision);
    res.status(202).json(workspace(req));
  });

  app.post(storyRoute + '/music/suggestions', async (req, res) => {
    const story = studioStory(req);
    const { direction } = z.object({ direction: directionSchema }).strict().parse(req.body);
    await production.soundtrack(story, direction);
    res.json(workspace(req));
  });

  app.put(storyRoute + '/music', (req, res) => {
    const story = studioStory(req);
    const input = z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('open'), revision }).strict(),
      z.object({ kind: z.literal('none'), revision }).strict(),
      z.object({ kind: z.literal('note'), revision, note }).strict(),
      z.object({ kind: z.literal('suggestion'), revision, id: identifier, note }).strict(),
      z.object({ kind: z.literal('manual'), revision, artist: text(140), title: text(170), url: httpsUrl.optional(), note }).strict(),
    ]).parse(req.body);
    let music: MusicChoice;
    if (input.kind === 'open' || input.kind === 'none') {
      music = { kind: input.kind };
    } else if (input.kind === 'note') {
      if (story.creative.music.kind !== 'track') throw new AppError(400, 'music_note', 'Choose a track before saving its note.');
      music = { ...story.creative.music, note: input.note };
    } else if (input.kind === 'suggestion') {
      const track = story.creative.tracks.find(item => item.id === input.id)
        || (story.creative.music.kind === 'track' && story.creative.music.track.id === input.id ? story.creative.music.track : undefined);
      if (!track) throw new AppError(404, 'track_missing', 'That suggestion changed. Choose from the current shortlist.');
      music = { kind: 'track', track, note: input.note };
    } else {
      music = { kind: 'track', note: input.note, track: {
        id: randomUUID(), artist: input.artist, title: input.title, url: input.url || null, source: 'editor',
        year: '', mood: '', rationale: '',
      } };
    }
    store.edit(story.brandId, story.id, input.revision, { music });
    res.json(workspace(req));
  });

  app.post(storyRoute + '/music/verify', async (req, res) => {
    const story = studioStory(req);
    const { revision: expected } = z.object({ revision }).strict().parse(req.body);
    store.assertWritable(story, expected);
    if (config.fixture) throw new AppError(422, 'fixture_music', 'Live catalogue verification is available in the editorial workspace.');
    const saved = story.creative.music;
    if (saved.kind !== 'track' || saved.track.source !== 'editor') throw new AppError(400, 'verify_track', 'Add a track to verify it.');
    const verified = await production.once(story.id + '/music-check', () => live.catalogue.find(saved.track).catch(() => {
      throw new AppError(502, 'music_catalogue', 'MusicBrainz could not verify this recording. You can keep the editor entry.');
    }));
    if (!verified) throw new AppError(422, 'music_no_match', 'No exact match. Check the artist credit or recording title.');
    store.edit(story.brandId, story.id, expected, { music: { kind: 'track', track: verified, note: saved.note } });
    res.json(workspace(req));
  });

  app.post(storyRoute + '/manual-photo', rawUpload, async (req, res) => {
    const story = studioStory(req);
    store.assertWritable(story);
    let meta: unknown = req.body;
    let file: Buffer | undefined;
    if (Buffer.isBuffer(req.body)) {
      const form = await new Response(new Uint8Array(req.body), { headers: { 'Content-Type': req.get('content-type') || '' } })
        .formData().catch(() => { throw new AppError(400, 'invalid_upload', 'Select an image and enter its original source.'); });
      try { meta = JSON.parse(String(form.get('metadata'))); }
      catch { throw new AppError(400, 'invalid_upload', 'Enter the image provenance before uploading.'); }
      const upload = form.get('file');
      if (upload instanceof File) {
        if (upload.size > PHOTO_BYTES_MAX || !['image/jpeg', 'image/png', 'image/webp'].includes(upload.type)) {
          throw new AppError(415, 'upload_type', 'Upload a still JPEG, PNG or WebP up to 10 MB.');
        }
        file = Buffer.from(await upload.arrayBuffer());
      }
    }
    const input = photoInput.parse(meta);
    const asset = await production.once(story.id + '/manual', () => live.manual(story.idea, input, file));
    if (!editorialResolution(asset.width, asset.height)) throw new AppError(422, 'image_resolution', 'Choose a photograph at least 600 pixels on its shorter edge.');
    store.transaction(() => {
      store.assertWritable(getStory(req));
      const existing = store.assets(story.id);
      if (existing.length >= 48) throw new AppError(409, 'photo_limit', 'This story has reached its photo research limit.');
      if (existing.some(item => item.checksum === asset.checksum || nearDuplicate(item.perceptualHash, asset.perceptualHash))
        || !store.addAsset(story.id, asset)) throw new AppError(409, 'duplicate_photo', 'This image is already in the research library.');
    });
    res.status(201).json(workspace(req));
  });
  app.post(storyRoute + '/assets/:asset/permission', async (req, res) => {
    const story = studioStory(req);
    store.assertWritable(story);
    const asset = store.asset(story.id, identifier.parse(req.params.asset));
    const request = permissionSchema.parse(req.body);
    const evidence = await live.sources.permission(publicAsset(asset), request);
    store.transaction(() => {
      const currentStory = getStory(req);
      const currentAsset = store.asset(story.id, asset.id);
      if (currentAsset.rights.checkedAt !== asset.rights.checkedAt) {
        throw new AppError(409, 'photo_changed', 'The original record changed while permission was checked. Review the latest evidence.');
      }
      store.updateEvidence(currentStory, asset.id, evidence);
    });
    res.json(workspace(req));
  });
  app.get(storyRoute + '/assets/:asset/:size', async (req, res) => {
    const story = studioStory(req);
    const asset = store.asset(story.id, identifier.parse(req.params.asset));
    if (!asset.bytes || ['uncertain', 'rejected'].includes(asset.relevance)) {
      throw new AppError(404, 'image_missing', 'No verified image preview is available.');
    }
    const size = z.enum(['original', 'preview']).parse(req.params.size);
    const crop = size === 'preview' ? cropQuery.parse(req.query) : null;
    const bytes = crop ? await renderSlide(asset.bytes, crop.frame, crop) : asset.bytes;
    res.type('jpeg').send(bytes);
  });
  app.post(storyRoute + '/draft', async (req, res) => {
    const story = studioStory(req);
    const body = z.object({ revision, approve: z.literal(true) }).strict().parse(req.body);
    await publication.submit(story.brandId, story.id, body.revision);
    res.json(workspace(req));
  });
  app.post(storyRoute + '/verify-draft', async (req, res) => {
    const story = studioStory(req);
    const { id } = z.object({ id: z.string().regex(/^[a-zA-Z0-9_-]{5,128}$/).optional() }).strict().parse(req.body);
    await publication.reconcile(story.brandId, story.id, id);
    res.json(workspace(req));
  });

  app.use('/api', (_req, _res, next) => next(new AppError(404, 'api_missing', 'This action is unavailable.')));
  app.use(express.static(resolve('dist'), { index: false, dotfiles: 'deny' }));
  app.get(/.*/, (_req, res) => { res.sendFile(resolve('dist/index.html')); });
  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (error instanceof AppError) {
      res.status(error.status).json({ error: error.code, message: error.message });
    } else if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'invalid_input', message: 'Check the required fields and length limits.' });
    } else if (error && typeof error === 'object' && 'type' in error && error.type === 'entity.too.large') {
      res.status(413).json({ error: 'request_size', message: 'The request is larger than the allowed limit.' });
    } else if (error && typeof error === 'object' && 'type' in error && error.type === 'entity.parse.failed') {
      res.status(400).json({ error: 'invalid_input', message: 'The request could not be read.' });
    } else {
      console.error(JSON.stringify({ event: 'request_failure', kind: error instanceof Error ? error.name : 'unknown' }));
      res.status(500).json({ error: 'server_error', message: 'The workspace could not complete this request. Retry the action.' });
    }
  });
  return { app, store };
}
