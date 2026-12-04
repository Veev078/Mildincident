import express, { type NextFunction, type Request, type Response } from 'express';
import { resolve } from 'node:path';
import { z } from 'zod';
import {
  captionSchema, directionSchema, focusSchema, frameSchema, httpsUrl, ideaSchema, identifier, mediaSchema, permissionSchema,
  text, type Bootstrap, type PhotoEvidence, type Workspace,
} from '../shared/domain.ts';
import { authentication } from './auth.ts';
import { presets, type Configuration } from './config.ts';
import { publicAsset, publicReceipt, Store, type AssetWrite } from './db.ts';
import { AppError } from './errors.ts';
import { editorialResolution, nearDuplicate, renderSlide } from './images.ts';
import { BufferDrafts, type DraftProvider } from './providers/buffer.ts';
import { LiveEditorial } from './providers/editorial.ts';
import { FixtureDrafts, FixtureEditorial } from './providers/fixtures.ts';
import { PHOTO_BYTES_MAX } from './providers/http.ts';
import { Publication } from './publication.ts';
import { imageRights } from './rights.ts';
import type { EditorialProvider } from './providers/types.ts';

const revision = z.number().int().positive();
const decision = z.object({ revision, decision: z.enum(['approved', 'declined']) }).strict();
const patchStory = z.object({ revision, caption: captionSchema.optional(), media: mediaSchema.optional(), title: text(170).optional(), angle: text(1100).optional() }).strict()
  .refine(value => Object.keys(value).length > 1, 'Enter an edit to save.');
const photoInput = z.object({
  source: httpsUrl, imageUrl: httpsUrl.optional(), title: text(230), creator: z.string().trim().max(180),
  note: z.string().trim().max(600), date: z.string().trim().max(100), exact: z.boolean(),
}).strict();
const cropQuery = z.object({
  frame: frameSchema.default('portrait'),
  x: z.coerce.number().pipe(focusSchema.shape.x).default(50), y: z.coerce.number().pipe(focusSchema.shape.y).default(50),
}).strict();
const rawUpload = express.raw({ type: 'multipart/form-data', limit: PHOTO_BYTES_MAX + 48 * 1024 });
const rightsOrder = { ready: 0, attention: 1, research: 2 };

function sortAssets(a: AssetWrite, b: AssetWrite) {
  return rightsOrder[imageRights(a.evidence, Boolean(a.bytes)).status] - rightsOrder[imageRights(b.evidence, Boolean(b.bytes)).status]
    || b.evidence.visualScore - a.evidence.visualScore;
}

export function createApp(config: Configuration, overrides: { editorial?: EditorialProvider; drafts?: DraftProvider } = {}) {
  const app = express();
  const auth = authentication(config);
  const store = new Store(config.databasePath, config.fixture, config.brands);
  const live = new LiveEditorial(config);
  const editorial = overrides.editorial || (config.fixture ? new FixtureEditorial() : live);
  const draftProvider = config.fixture ? overrides.drafts || new FixtureDrafts() : new BufferDrafts(config.bufferToken);
  const publication = new Publication(store, config, draftProvider);
  const registered = new Set(config.brands.map(brand => brand.id));
  const pending = new Set<string>();

  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.set({
      'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'self'; img-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
    });
    next();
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
      providers: { research: editorial.research, vision: editorial.vision, caption: editorial.caption, draft: config.allowBuffer && (config.fixture || Boolean(config.bufferToken)) },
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
    const story = getStory(req);
    return {
      story,
      assets: store.assets(story.id).map(publicAsset).sort((a, b) => rightsOrder[a.eligibility.status] - rightsOrder[b.eligibility.status] || b.visualScore - a.visualScore),
      receipt: publicReceipt(store.attempt(story.id)),
    };
  };
  const getPreset = (id: string) => {
    const preset = presets.find(entry => entry.id === id);
    if (!preset) throw new AppError(400, 'invalid_preset', 'Choose an available editorial preset.');
    return preset;
  };
  const studioStory = (req: Request) => {
    const story = getStory(req);
    if (story.status !== 'approved') throw new AppError(409, 'needs_selection', 'Select this story for Studio first.');
    return story;
  };
  async function oneAtATime<T>(key: string, run: () => Promise<T>) {
    if (pending.has(key)) throw new AppError(409, 'in_progress', 'This operation is already running. Wait for its result.');
    pending.add(key);
    try { return await run(); } finally { pending.delete(key); }
  }

  app.get(brandRoute + '/stories', (req, res) => { res.json(store.list(getBrand(req))); });
  app.post(brandRoute + '/discover', async (req, res) => {
    const brand = getBrand(req);
    const body = z.object({ presetId: identifier, direction: directionSchema }).strict().parse(req.body);
    const preset = getPreset(body.presetId);
    await oneAtATime(brand + '/discovery', async () => {
      const previous = store.list(brand).filter(story => story.presetId === preset.id).map(story => story.idea.subject);
      const ideas = await editorial.discover({ preset, direction: body.direction, previous });
      res.status(201).json(store.addIdeas(brand, preset.id, body.direction, ideas));
    });
  });
  app.post(brandRoute + '/sourced-story', (req, res) => {
    const brand = getBrand(req);
    const body = z.object({
      presetId: identifier, direction: directionSchema, title: text(170), subject: text(180),
      kind: ideaSchema.shape.kind, date: text(100), place: text(140), angle: text(1100),
      sourceTitle: text(220), source: httpsUrl, evidence: text(1600), photoSource: httpsUrl.optional(),
    }).strict().parse(req.body);
    getPreset(body.presetId);
    const [story] = store.addIdeas(brand, body.presetId, body.direction, [{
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
  app.patch(storyRoute, (req, res) => {
    const story = getStory(req);
    const { revision, ...edits } = patchStory.parse(req.body);
    store.edit(story.brandId, story.id, revision, edits);
    res.json(workspace(req));
  });
  app.post(storyRoute + '/decision', (req, res) => {
    const story = getStory(req);
    const change = decision.parse(req.body);
    store.edit(story.brandId, story.id, change.revision, { decision: change.decision });
    res.json(workspace(req));
  });
  app.post(storyRoute + '/caption', async (req, res) => {
    const story = studioStory(req);
    const options = z.object({ selection: text(1200).optional(), direction: directionSchema.optional() }).strict().parse(req.body);
    const result = await oneAtATime(story.id + '/caption', () => editorial.write(story, getPreset(story.presetId), options));
    res.json(result);
  });
  app.post(storyRoute + '/photos', async (req, res) => {
    const story = studioStory(req);
    store.assertWritable(story);
    const { direction, like } = z.object({ direction: directionSchema, like: identifier.optional() }).strict().parse(req.body);
    const example: PhotoEvidence | undefined = like ? publicAsset(store.asset(story.id, like)) : undefined;
    await oneAtATime(story.id + '/photos', async () => {
      const result = await editorial.photos(story, direction, example);
      store.transaction(() => {
        store.assertWritable(getStory(req));
        const existing = store.assets(story.id);
        for (const photo of result.assets.sort(sortAssets)) {
          const sameRecord = existing.find(asset => asset.imageUrl === photo.evidence.imageUrl);
          if (sameRecord && sameRecord.checksum === photo.checksum) {
            const grant = sameRecord.rights.kind === 'permission' && !photo.evidence.rights.flags.length ? sameRecord.rights : photo.evidence.rights;
            store.updateEvidence(story, sameRecord.id, { ...photo.evidence, rights: grant });
            result.feedback.duplicates++;
            continue;
          }
          if (sameRecord && photo.checksum && sameRecord.checksum) {
            const { id: _id, hasImage: _image, eligibility: _rights, width: _width, height: _height, ...evidence } = publicAsset(sameRecord);
            store.updateEvidence(story, sameRecord.id, {
              ...evidence,
              rights: { ...evidence.rights, flags: ['The original file changed after this version was verified. Replace this image.'] },
            });
          }
          if (sameRecord || (photo.bytes && existing.some(asset =>
            asset.checksum === photo.checksum || nearDuplicate(asset.perceptualHash, photo.perceptualHash)))) {
            result.feedback.duplicates++;
            continue;
          }
          if (existing.length >= 48) break;
          const saved = store.addAsset(story.id, photo);
          if (saved) existing.push(saved);
        }
      });
      res.json({ ...workspace(req), feedback: result.feedback });
    });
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
    const asset = await oneAtATime(story.id + '/manual', () => live.manual(story.idea, input, file));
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
