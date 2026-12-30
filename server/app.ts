import {buildVaultPost} from "./vault-post.ts";
import { registerVault } from './vault.ts';
import { publicationMetrics } from './production-metrics.ts';
import { knowledgeInput, knowledgeScope } from '../shared/knowledge.ts';
import type { Idea } from '../shared/domain.ts';
import { globalPublication, publicationProfile } from '../shared/publications.ts';
import express, { type NextFunction, type Request, type Response } from 'express';
import { createHash, randomUUID } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { z } from 'zod';
import {
  discoveryPreferences, slideSchema, textSlide, captionBasisSchema, captionLengths, captionSchema, creativeReference, storyFormat, directionSchema, focusSchema, frameSchema, httpsUrl, identifier, languageSchema, mediaSchema,
  permissionSchema, privatePermissionSchema, presetInput, text, type Bootstrap, type DiscoveryRequest, type MusicChoice, type Workspace,
} from '../shared/domain.ts';
import { authentication } from './auth.ts';
import { bufferTarget, presets, type Configuration } from './config.ts';
import { recordCreatorGrant } from './creator-rights.ts';
import { publicAsset, publicReceipt, Store, type AssetWrite } from './db.ts';
import { AppError } from './errors.ts';
import { editorialResolution, imageUploadAdmission, imageWork, nativeArtifact, readImageUpload, releaseImageUpload, renderSlide, thumbnail } from './images.ts';
import { registerIntake } from './intake.ts';
import { registerTaste } from './taste-routes.ts';
import { reactionInput } from '../shared/taste.ts';
import { BufferDrafts, type DraftProvider } from './providers/buffer.ts';
import { LiveEditorial, type DiscoveryReport } from './providers/editorial.ts';
import { FixtureDrafts, FixtureEditorial } from './providers/fixtures.ts';
import { PHOTO_BYTES_MAX } from './providers/http.ts';
import { configuredImageSearch } from './providers/image-search.ts';
import { identify, namedVisualSubject } from './providers/sources.ts';
import { Publication } from './publication.ts';
import { rightsOrder, StudioProduction } from './production.ts';
import { UsageLedger, usageHeader } from './usage-ledger.ts';
import type { EditorialProvider } from './providers/types.ts';

const revision = z.number().int().positive();
const note = z.string().trim().max(500);
const decision = z.object({ revision, decision: z.enum(['approved', 'declined']), reason: note.optional() }).strict();
const patchStory = z.object({ revision, caption: captionSchema.optional(), captionBasis: captionBasisSchema.optional(), media: mediaSchema.optional(), title: text(170).optional(), angle: text(1100).optional(), savedForLater: z.boolean().optional() }).strict()
  .refine(value => Object.keys(value).some(key => !['revision', 'captionBasis'].includes(key)) &&
    (value.captionBasis === undefined || value.caption !== undefined), 'Enter an edit to save.');
const photoInput = z.object({
  source: httpsUrl.optional(), imageUrl: httpsUrl.optional(), title: text(230), creator: z.string().trim().max(180),
  note: z.string().trim().max(600), date: z.string().trim().max(100), exact: z.boolean(), owned: z.boolean().optional(),
}).strict().refine(input => input.owned || input.source, 'Enter the original source.');
const cropQuery = z.object({
  frame: frameSchema.default('portrait'),
  x: z.coerce.number().pipe(focusSchema.shape.x).default(50), y: z.coerce.number().pipe(focusSchema.shape.y).default(50),
  fit: z.literal('contain').optional(),
}).strict();
const rawUpload = express.raw({ type: 'multipart/form-data', limit: PHOTO_BYTES_MAX + 48 * 1024 });

function sendImage(res: Response, bytes: Buffer) {
  return new Promise<void>(resolve => {
    if (res.destroyed) { resolve(); return; }
    const complete = () => {
      res.off('finish', complete);
      res.off('close', complete);
      resolve();
    };
    res.once('finish', complete);
    res.once('close', complete);
    res.set('Cache-Control', 'private, no-cache').type('jpeg').send(bytes);
  });
}

type AppOverrides = {
  editorial?: EditorialProvider; drafts?: DraftProvider;
  observeDiscovery?: (brand: string, request: DiscoveryRequest, report?: DiscoveryReport) => void;
};

export function createApp(config: Configuration, overrides: AppOverrides = {}) {
  const app = express();
  const auth = authentication(config);
  const store = new Store(config.databasePath, config.fixture, config.brands);
  const live = new LiveEditorial(config, configuredImageSearch(config.imageSearch, store));
  const editorial = overrides.editorial || (config.fixture ? new FixtureEditorial() : live);
  const draftProvider = config.fixture ? overrides.drafts || new FixtureDrafts() : new BufferDrafts(config.bufferToken);
  const publications = new Map([...config.brands, ...store.managedPublications()].map(brand => [brand.id, brand]));
  const provisioned = new Map(config.targets);
  const targets = new Map(provisioned);
  for (const [brandId, target] of store.publicationTargets()) {
    if (brandId === globalPublication || !publications.has(brandId) || targets.has(brandId) ||
        [...targets.values()].some(existing => existing.channelId === target.channelId)) continue;
    targets.set(brandId, target);
  }
  const publication = new Publication(store, { ...config, targets }, draftProvider);
  const usage = new UsageLedger(store);
  const production = new StudioProduction(store, editorial, usage);

  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.set({
      'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'self'; img-src 'self' blob: https://thumb.wikimedia.org https://upload.wikimedia.org https://live.staticflickr.com https://www.artic.edu; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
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
  const vaultDir=registerVault(app, auth, config.databasePath, config.fixture,store);
  app.post("/api/vault/build/:edition",async(req,res)=>{
    const edition=z.enum(["Global","Brasil"]).parse(req.params.edition);
    res.json(await production.once("vault-build",()=>buildVaultPost(store,live,vaultDir,edition,req.body)));
  });
  app.delete('/api/session', (_req, res) => { auth.logout(res); });
  app.get('/api/verification/carousel/:file', (req, res) => {
    const file = String(req.params.file);
    const oldProof = /^(?:orelhao-(?:[1-5]|single)|v32-(?:costume-book|global|brasil)-[12]-[1-9]|v3[34]-(?:global|brasil)-[12]-[1-9]|v35-(?:passinho|copo|brasil)-[12]-[1-9]|working-football)\.jpg$/;
    const currentProof = /^board-(?:porto-alegre|football|documentary|passinho|(?:copo|baile)(?:-baseline|-supplemental)?|(?:global(?:-story)?|brasil(?:-visual)?)(?:-[12])?)-[1-9]\.jpg$/;
    const freshProof = /^fresh-(?:global|brasil)-[12]-[1-9]\.jpg$/;
    if (process.env.MI_RENDER_STAGING !== '1' || !oldProof.test(file) && !currentProof.test(file) && !freshProof.test(file)) return res.sendStatus(404);
    const path = resolve(dirname(config.databasePath), '.mildincident-v31-photo-proof', file);
    if (!existsSync(path)) return res.sendStatus(404);
    res.sendFile(path);
  });
  app.get('/api/bootstrap', (_req, res) => {
    const bootstrap: Bootstrap = {
      fixture: config.fixture, presets,
      brands: [...publications.values()].map(brand => {
        const settings = store.publication(brand.id);
        return { ...brand, name: settings.name, settings, draftTarget: targets.get(brand.id)?.handle ?? null };
      }),
      providers: { research: editorial.research, vision: editorial.vision, caption: editorial.caption, music: editorial.music,
        draft: config.allowBuffer && (config.fixture || Boolean(config.bufferToken)) },
    };
    res.json(bootstrap);
  });

  app.get('/api/usage', (_req, res) => { res.json(usage.dashboard()); });
  const usdCap = z.number().finite().min(0.01).max(100_000)
    .refine(value => Math.abs(Math.round(value * 100) - value * 100) < 0.00001).nullable();
  app.put('/api/usage/limits', (req, res) => {
    const limits = z.object({ dailyUsd: usdCap, monthlyUsd: usdCap }).strict().parse(req.body);
    res.json(usage.saveLimits(limits));
  });

  app.post('/api/publications', (req, res) => {
    if (publications.size >= 20) throw new AppError(409, 'publication_limit', 'The workspace has reached its publication limit.');
    const created = store.createPublication(publicationProfile.parse(req.body));
    publications.set(created.id, { id: created.id, name: created.name });
    res.status(201).json(created);
  });

  const brandRoute = '/api/brands/:brand';
  const storyRoute = brandRoute + '/stories/:id';
  const getBrand = (req: Request) => {
    const brand = identifier.parse(req.params.brand);
    if (!publications.has(brand)) throw new AppError(404, 'brand_missing', 'This brand is unavailable.');
    return brand;
  };
  const getStory = (req: Request) => store.get(getBrand(req), identifier.parse(req.params.id));
  const workspace = (req: Request): Workspace => {
    const saved = getStory(req);
    const story = saved.trashedAt ? saved : production.recover(saved);
    const attempt = store.attempt(story.id);
    const named = namedVisualSubject(story.idea);
    const assets = store.assetList(story.id).map(asset => {
      if (!named || asset.relevance !== 'uncertain' || !asset.imageUrl) return asset;
      const match = identify(story.idea, asset);
      return match.relevance === 'rejected' ? { ...asset, ...match } : asset;
    });
    return {
      story,
      assets: assets.sort((a, b) => rightsOrder[a.eligibility.status] - rightsOrder[b.eligibility.status] || b.visualScore - a.visualScore),
      receipt: publicReceipt(attempt),
      approvedCaption: attempt && attempt.state !== 'rejected' ? attempt.snapshot.text : null,
      photoResearch: production.photoResearch(story),
      apiUsage: usage.storyCosts(story.brandId, story.id),
    };
  };
  const studioStory = (req: Request) => {
    const story = getStory(req);
    if (story.trashedAt) throw new AppError(409, 'story_trashed', 'Restore this story from Archive.');
    if (story.status !== 'approved') throw new AppError(409, 'needs_selection', 'Select this story for Studio first.');
    return story;
  };
  app.get(brandRoute + '/publication', (req, res) => { res.json(store.publication(getBrand(req))); });
  app.put(brandRoute + '/publication', (req, res) => {
    const { revision, profile } = z.object({ revision: z.number().int().nonnegative(), profile: publicationProfile }).strict().parse(req.body);
    res.json(store.savePublication(getBrand(req), revision, profile));
  });
  app.post(brandRoute + '/publication/destination', async (req, res) => {
    const brand = getBrand(req);
    const target = bufferTarget.parse(req.body);
    if (brand === globalPublication || targets.has(brand) || [...targets.values()].some(existing => existing.channelId === target.channelId)) {
      throw new AppError(409, 'destination_in_use', 'This publication or Instagram channel already has a destination binding.');
    }
    if (!config.allowBuffer || (!config.fixture && !config.bufferToken)) {
      throw new AppError(503, 'buffer_config', 'Buffer connection is unavailable in this workspace.');
    }
    await draftProvider.check(target);
    store.bindPublication(brand, target, provisioned);
    targets.set(brand, target);
    res.status(201).json({ draftTarget: target.handle });
  });
  const knowledgeRoute = brandRoute + '/knowledge';
  const knowledgeSelection = (req: Request, scope: string, preset?: string) => {
    const brand = getBrand(req);
    if (preset) store.preset(brand, preset);
    if (scope === 'preset' && !preset) throw new AppError(400, 'knowledge_scope', 'Choose a preset for this note.');
    return scope === 'universal' ? scope : scope === 'publication' ? 'publication/' + brand : 'preset/' + brand + '/' + preset;
  };
  app.get(knowledgeRoute, (req, res) => {
    const brand = getBrand(req);
    const preset = identifier.optional().parse(req.query.presetId);
    if (preset) store.preset(brand, preset);
    res.json(store.knowledge.list(brand, preset));
  });
  app.post(knowledgeRoute, (req, res) => {
    const input = z.object({ scope: knowledgeScope, presetId: identifier.optional(), entry: knowledgeInput }).strict().parse(req.body);
    res.status(201).json(store.knowledge.add(knowledgeSelection(req, input.scope, input.presetId), input.entry));
  });
  app.delete(knowledgeRoute + '/:entry', (req, res) => {
    const { scope, presetId } = z.object({ scope: knowledgeScope, presetId: identifier.optional() }).parse(req.query);
    const id = z.string().regex(/^[a-f0-9]{64}$/).parse(req.params.entry);
    store.knowledge.remove(knowledgeSelection(req, scope, presetId), id);
    res.sendStatus(204);
  });
  app.get(brandRoute + '/production-metrics', (req, res) => { res.json(publicationMetrics(store, getBrand(req))); });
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
  app.put(brandRoute + '/creative-reference', (req, res) => {
    const brand = getBrand(req);
    const { revision, ...input } = creativeReference.extend({ revision: z.number().int().nonnegative() }).parse(req.body);
    res.json(store.saveCreativeReference(brand, revision, input));
  });
  registerIntake(app, brandRoute, getBrand, store, live, production, usage);
  registerTaste(app, brandRoute, getBrand, store, live.model, production, usage);
  app.post(brandRoute + '/adapt-story', (req, res) => {
    const brand = getBrand(req);
    const input = z.object({ fromPublication: identifier, storyId: identifier, presetId: identifier }).strict().parse(req.body);
    if (input.fromPublication === brand || !publications.has(input.fromPublication)) {
      throw new AppError(400, 'adapt_publication', 'Choose a different publication for this research.');
    }
    const story = store.get(input.fromPublication, input.storyId);
    if (story.trashedAt) throw new AppError(409, 'story_trashed', 'Restore this research before adapting it.');
    const preset = store.preset(brand, input.presetId);
    const labels = { en: 'Review the sources and write a new angle for this publication.',
      'pt-BR': 'Revise as fontes e escreva um novo recorte para esta publicação.',
      es: 'Revisa las fuentes y prepara un enfoque para esta publicación.',
      fr: 'Relisez les sources et préparez un angle pour cette publication.' };
    const { subject, aliases, context, sources, date, place, kind, visuals } = story.idea;
    const [result] = store.addIdeas(brand, preset, '', [{
      subject, title: subject.slice(0, 170), angle: labels[preset.language], aliases, context, sources, date, place, kind,
      visuals: { note: labels[preset.language], leads: visuals.leads, strength: 'limited' },
    }]);
    if (!result) throw new AppError(409, 'adapt_duplicate', 'This publication already has the story or has removed it from discovery.');
    res.status(201).json(result);
  });
  app.get(brandRoute + '/stories', (req, res) => { res.json(store.list(getBrand(req))); });
  app.post(brandRoute + '/discover', async (req, res) => {
    const brand = getBrand(req);
    const body = z.object({ presetId: identifier, direction: directionSchema, language: languageSchema.optional(), format: storyFormat.optional(), preference: z.enum(discoveryPreferences).optional() }).strict().parse(req.body);
    const saved = store.preset(brand, body.presetId);
    const preset = { ...saved, language: body.language || saved.language };
    const ideas = await production.once(brand + '/discovery', () => usage.run({ operation: 'discovery', brandId: brand, presetId: preset.id }, async () => {
      const history = store.discoveryHistory(brand);
      const previous = history.map(story => story.subject);
      const discovery = { brandId: brand, preset, direction: body.direction, previous, history,
        format: body.format, preference: body.preference, guidance: store.creativeGuidance(brand), taste: store.tasteContext(brand, preset.id, 'discovery', [preset.niche, body.direction].join(' ')) };
      const observe = overrides.observeDiscovery;
      observe?.(brand, discovery);
      const covers = new Map<Idea, AssetWrite[]>();
      const ideas = editorial instanceof LiveEditorial
        ? await editorial.discover(discovery, observe && (report => observe(brand, discovery, report)), (idea, asset) => {
          const existing = covers.get(idea);
          if (existing) existing.push(asset);
          else covers.set(idea, [asset]);
        })
        : await editorial.discover(discovery);
      return store.addIdeas(brand, preset, body.direction, ideas, undefined, covers);
    }, { onComplete: usageHeader(res) }));
    res.status(201).json(ideas);
  });

  app.get(storyRoute, (req, res) => {
    res.locals.operation = 'studio_open';
    res.json(workspace(req));
  });
  const translations = new Map<string, Awaited<ReturnType<LiveEditorial['model']['englishReview']>>>();
  app.post(storyRoute + '/english-review', async (req, res) => {
    const story = getStory(req);
    if (story.trashedAt || story.preset.language !== 'pt-BR') throw new AppError(422, 'translation_scope', 'English review is available for active Portuguese copy.');
    const key = story.id + ':' + createHash('sha256').update(JSON.stringify([story.idea.title, story.idea.angle, story.caption])).digest('hex');
    const result = await production.once(key + '/translation', () => usage.run({
      operation: 'translation', brandId: story.brandId, presetId: story.presetId, storyId: story.id,
    }, async () => {
      const cached = translations.get(key);
      if (cached) return cached;
      const output = config.fixture ? { title: 'Fixture English headline', pitch: 'Fixture English pitch.', caption: story.caption ? 'Fixture English caption.' : '' }
        : await live.model.englishReview(story.idea.title, story.idea.angle, story.caption);
      if (translations.size >= 40) translations.delete(translations.keys().next().value!);
      translations.set(key, output);
      return output;
    }, { onComplete: usageHeader(res) }));
    res.json(result);
  });
  app.get(storyRoute + '/cover', (req, res) => {
    const story = getStory(req);
    res.set('Cache-Control', 'private, no-cache').type('jpeg').send(store.coverPreview(story.brandId, story.id));
  });
  app.put(storyRoute + '/feedback', (req, res) => {
    const story = getStory(req);
    res.json(store.feedback(story.brandId, story.id, reactionInput.parse(req.body)));
  });
  app.post(storyRoute + '/lifecycle', (req, res) => {
    const story = getStory(req);
    const input = z.object({ revision, action: z.enum(['trash', 'restore', 'return']) }).strict().parse(req.body);
    if (production.storyBusy(story.id)) throw new AppError(409, 'story_busy', 'Wait for the current Studio work to finish before moving this story.');
    res.json(store.transition(story.brandId, story.id, input.revision, input.action));
  });
  const purgeInput = { confirm: z.literal(true), keepPass: z.boolean().default(false) };
  const storyBusy = (id: string) => production.storyBusy(id);
  function finishPurge(res: Response, ids: string[]) {
    res.json({ ids });
    if (ids.length) setImmediate(() => {
      try { store.reclaimTrash(); }
      catch { console.warn(JSON.stringify({ event: 'archive_reclamation_deferred' })); }
    }).unref();
  }
  app.post(storyRoute + '/purge', (req, res) => {
    const brand = getBrand(req);
    const id = identifier.parse(req.params.id);
    const input = z.object({ ...purgeInput, revision }).strict().parse(req.body);
    if (storyBusy(id)) throw new AppError(409, 'story_busy', 'Wait for the current Studio work to finish before deleting this story.');
    finishPurge(res, store.purgeStory(brand, id, input.revision, input.keepPass));
  });
  app.get(brandRoute + '/trash/purge', (req, res) => {
    const plan = store.trashPlan(getBrand(req), storyBusy);
    res.json({ count: plan.candidates.length, blocked: plan.blocked, token: plan.token });
  });
  app.post(brandRoute + '/trash/purge', (req, res) => {
    const input = z.object({ ...purgeInput, token: z.string().regex(/^[a-f0-9]{64}$/) }).strict().parse(req.body);
    finishPurge(res, store.emptyTrash(getBrand(req), input.token, input.keepPass, storyBusy));
  });
  app.patch(storyRoute, (req, res) => {
    const story = getStory(req);
    const { revision, ...edits } = patchStory.parse(req.body);
    store.edit(story.brandId, story.id, revision, edits);
    res.json(workspace(req));
  });
  app.post(storyRoute + '/decision', (req, res) => {
    res.locals.operation = 'story_decision';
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
    const result = await production.caption(story, options, selectionMedia, usageHeader(res));
    res.json(result);
  });
  app.post(storyRoute + '/photos', async (req, res) => {
    const story = studioStory(req);
    const { direction, like, background, retry } = z.object({ direction: directionSchema, like: identifier.optional(),
      background: z.boolean().optional(), retry: z.boolean().optional() }).strict().parse(req.body);
    const example = like ? publicAsset(store.asset(story.id, like, false)) : undefined;
    if (background) {
      if (production.photoResearch(story)?.state !== 'running') {
        void production.photos(story, direction, example, 'research', retry).catch(error => {
          if (!(error instanceof AppError)) console.error(JSON.stringify({ event: 'photo_research_interrupted' }));
        });
      }
      res.status(202).json(workspace(req));
      return;
    }
    const feedback = await production.photos(story, direction, example, 'research', retry);
    res.json({ ...workspace(req), feedback });
  });

  app.post(storyRoute + '/prepare', (req, res) => {
    const story = studioStory(req);
    const body = z.object({ revision, retryPhotos: z.boolean().optional() }).strict().parse(req.body);
    production.begin(story, body.revision, body.retryPhotos);
    res.status(202).json(workspace(req));
  });

  app.post(storyRoute + '/music/suggestions', async (req, res) => {
    const story = studioStory(req);
    const { direction } = z.object({ direction: directionSchema }).strict().parse(req.body);
    await production.soundtrack(story, direction, usageHeader(res));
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
    await production.once(story.id + '/music-check', () => usage.run({ operation: 'music-verify', brandId: story.brandId,
      presetId: story.presetId, storyId: story.id }, async () => {
      const verified = await live.catalogue.find(saved.track).catch(() => {
        throw new AppError(502, 'music_catalogue', 'MusicBrainz could not verify this recording. You can keep the editor entry.');
      });
      if (!verified) throw new AppError(422, 'music_no_match', 'No exact match. Check the artist credit or recording title.');
      store.edit(story.brandId, story.id, expected, { music: { kind: 'track', track: verified, note: saved.note } });
    }, { onComplete: usageHeader(res) }));
    res.json(workspace(req));
  });

  app.post(storyRoute + '/manual-photo', imageUploadAdmission, rawUpload, async (req, res) => {
    try {
      const story = studioStory(req);
      store.assertWritable(story);
      let meta: unknown = req.body;
      let file: Buffer | undefined;
      if (Buffer.isBuffer(req.body)) {
        const form = await readImageUpload(req).catch(() => { throw new AppError(400, 'invalid_upload', 'Select an image and enter its original source.'); });
        req.body = undefined;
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
      await production.once(story.id + '/manual', () => usage.run({ operation: 'photo-intake', brandId: story.brandId,
        presetId: story.presetId, storyId: story.id }, () => imageWork.run('manual', async () => {
        const asset = await live.manual(story.idea, input, file);
        if (!editorialResolution(asset.width, asset.height)) throw new AppError(422, 'image_resolution', 'Choose an image at least 600 pixels on its shorter edge.');
        const saved = production.savePhoto(story, asset);
        if (saved === 'limit') throw new AppError(409, 'photo_limit', 'This story has reached its photo research limit.');
        if (saved === 'duplicate') throw new AppError(409, 'duplicate_photo', 'This image is already in the research library.');
      }), { onComplete: usageHeader(res) }));
      res.status(201).json(workspace(req));
    } finally {
      releaseImageUpload(req);
    }
  });
  app.post(storyRoute + '/assets/:asset/permission', async (req, res) => {
    const story = studioStory(req);
    store.assertWritable(story);
    const asset = store.asset(story.id, identifier.parse(req.params.asset), false);
    const evidenceAsset = publicAsset(asset);
    await production.once(story.id + '/permission', async () => {
      const evidence = req.body?.kind === 'private'
        ? recordCreatorGrant(evidenceAsset, asset.checksum, privatePermissionSchema.parse(req.body), store.publication(story.brandId).name)
        : await live.sources.permission(evidenceAsset, permissionSchema.parse(req.body));
      const original = asset.hasImage ? null : await live.permittedOriginal(evidence, asset.checksum);
      store.transaction(() => {
        const currentStory = studioStory(req);
        const currentAsset = store.asset(story.id, asset.id, false);
        if (currentAsset.rights.checkedAt !== asset.rights.checkedAt || currentAsset.checksum !== asset.checksum || currentAsset.imageUrl !== asset.imageUrl) {
          throw new AppError(409, 'photo_changed', 'The original record changed while permission was checked. Review the latest evidence.');
        }
        if (original) store.resolvePhotoLead(currentStory, asset.id, original);
        else store.updateEvidence(currentStory, asset.id, evidence);
      });
    });
    res.json(workspace(req));
  });
  app.post(storyRoute + '/assets/:asset/permission-pending', (req, res) => {
    const story = studioStory(req);
    const asset = store.asset(story.id, identifier.parse(req.params.asset), false);
    const confirmedContext = asset.relevance === 'contextual' && asset.vision && Boolean(asset.verifiedContext);
    if ((asset.relevance !== 'exact' && !confirmedContext) || asset.visualRelation?.role === 'reference' ||
        asset.eligibility.status === 'ready' || !asset.checksum) {
      throw new AppError(422, 'permission_asset', 'Choose a verified original that still requires permission.');
    }
    const { id: _id, hasImage: _image, hasPreview: _preview, width: _width, height: _height, eligibility: _eligibility, ...evidence } = publicAsset(asset);
    store.transaction(() => store.updateEvidence(story, asset.id, { ...evidence, permissionPendingAt: new Date().toISOString() }));
    res.json(workspace(req));
  });

  app.patch(storyRoute + '/assets/:asset/board', (req, res) => {
    const story = studioStory(req);
    const { dismissed } = z.object({ dismissed: z.boolean() }).strict().parse(req.body);
    const asset = store.asset(story.id, identifier.parse(req.params.asset), false);
    const { id, hasImage, hasPreview, width, height, eligibility, ...evidence } = publicAsset(asset);
    store.transaction(() => store.updateEvidence(story, id, { ...evidence, dismissed }));
    res.json(workspace(req));
  });
  app.post(storyRoute + '/render-slide', async (req, res) => {
    const story = studioStory(req);
    const { frame, slide } = z.object({ frame: frameSchema, slide: slideSchema }).strict().parse(req.body);
    await imageWork.run('preview', async () => {
      if (res.destroyed) return;
      if (textSlide(slide)) {
        await sendImage(res, await renderSlide(null, frame, slide));
        return;
      }
      const asset = store.asset(story.id, slide.id);
      if (!asset.bytes || asset.eligibility.status !== 'ready' || slide.composition && !asset.eligibility.edits) {
        throw new AppError(422, 'photo_edits', 'Choose an eligible image with permission for this composition.');
      }
      await sendImage(res, await renderSlide(asset.bytes, frame, slide, nativeArtifact(asset, asset.width, asset.height)));
    });
  });
  app.get(storyRoute + '/assets/:asset/:size', async (req, res) => {
    const story = studioStory(req);
    const id = identifier.parse(req.params.asset);
    const size = z.enum(['original', 'preview', 'thumbnail']).parse(req.params.size);
    const crop = size === 'preview' ? cropQuery.parse(req.query) : null;
    await imageWork.run(size === 'thumbnail' ? 'thumbnail' : 'preview', async () => {
      if (res.destroyed) return;
      if (size === 'thumbnail') {
        const photo = store.assetThumbnail(story.id, id);
        await sendImage(res, photo.stored ? photo.bytes : await thumbnail(photo.bytes));
        return;
      }
      const asset = store.asset(story.id, id);
      if (!asset.bytes || asset.eligibility.status !== 'ready') throw new AppError(404, 'image_missing', 'No reusable high-resolution image is available.');
      await sendImage(res, crop ? await renderSlide(asset.bytes, crop.frame, crop, nativeArtifact(asset, asset.width, asset.height)) : asset.bytes);
    });
  });
  app.post(storyRoute + '/package', async (req, res) => {
    const story = studioStory(req);
    const body = z.object({revision}).strict().parse(req.body);
    const archive = await production.once('package-export', () => publication.download(story,body.revision));
    res.set('Cache-Control','private, no-store').attachment(story.brandId+'-post.zip').send(archive);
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
  app.use((error: unknown, req: Request, res: Response, _next: NextFunction) => {
    releaseImageUpload(req);
    const operation = res.locals.operation as 'studio_open' | 'story_decision' | undefined;
    if (error instanceof AppError) {
      if (operation && error.status >= 409) console.info(JSON.stringify({ event: 'workspace_request', operation, status: error.status, code: error.code }));
      res.status(error.status).json({ error: error.code, message: error.message });
    } else if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'invalid_input', message: 'Check the required fields and length limits.' });
    } else if (error && typeof error === 'object' && 'type' in error && error.type === 'entity.too.large') {
      res.status(413).json({ error: 'request_size', message: 'The request is larger than the allowed limit.' });
    } else if (error && typeof error === 'object' && 'type' in error && error.type === 'entity.parse.failed') {
      res.status(400).json({ error: 'invalid_input', message: 'The request could not be read.' });
    } else {
      console.error(JSON.stringify({ event: 'request_failure', operation, kind: error instanceof Error ? error.name : 'unknown' }));
      res.status(500).json({ error: 'server_error', message: 'The workspace could not complete this request. Retry the action.' });
    }
  });
  return { app, store, usage, isIdle: () => production.isIdle() };
}
