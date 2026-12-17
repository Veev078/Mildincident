import { AsyncResource } from 'node:async_hooks';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { load } from 'cheerio';
import { preparationActive, textSlide, type DiscoveryPreference, type Media, type Preset, type Story, type Workspace } from '../shared/domain.ts';
import { distinctVisuals, musicCarouselKey, plannableVisual, rankedPhotoBoard, sequenceNotes, suggestedCovers, suggestedSequence, verifiedVisual, visibleVisual } from '../shared/production.ts';
import { globalPublication, brazilPublication } from '../shared/publications.ts';
import { createApp } from './app.ts';
import { monitorMemory, privateClient } from './check-runtime.ts';
import { founderCases, founderStory } from './check-v32.ts';
import { LiveEditorial } from './providers/editorial.ts';
import { normalized, parseOriginalPage } from './providers/sources.ts';
import { dedicatedImageSearch, imageSearchAllowance, reserveImageSearch } from './providers/image-search.ts';
import { credentialedJson } from './providers/http.ts';
import { visualTerritories } from './providers/visual-commission.ts';
import { AppError } from './errors.ts';
import { visualRegressionCases, visualRegressionStory } from './check-visual-regression.ts';
import { documentaryStory } from './check-v33.ts';
import type { Configuration } from './config.ts';
import type { Store } from './db.ts';
import { prepareCaption, slideCredit } from './rights.ts';
import type { UsageLedger } from './usage-ledger.ts';

type Log = (entry: Record<string, unknown>) => void;
const studioCases = [
  { name: 'porto-alegre', match: /porto alegre/, records: 4 },
  { name: 'copo', match: /copo americano/, records: 54 },
  { name: 'football', match: /futebol de (?:mesa|botao)|button football/, records: 40 },
  { name: 'baile', match: /baile?s? funk|bailes funk/, records: 36 },
  { name: 'documentary', match: /come to brasil/, records: 3 },
  { name: 'passinho', match: /passinho/, records: 20 },
] as const;

async function inspectPublisherPolicy(provider: LiveEditorial, article: string, log: Log) {
  const policyText = /reprodu[cç][aã]o|reproduzir|republica[cç][aã]o|republicar|direitos autorais|creative commons|licen[cç]a/i;
  try {
    const response = await provider.sources.http.get(article, 3_200_000, 'text/html');
    const html = response.bytes.toString('utf8');
    const $ = load(html);
    const hostname = new URL(response.url).hostname;
    const policyLinks = (page: ReturnType<typeof load>, base: string) => page('a[href]').toArray().flatMap(node => {
      try {
        const address = new URL(page(node).attr('href') || '', base);
        return (address.hostname === hostname || address.hostname === 'creativecommons.org') &&
          (policyText.test(page(node).text() + ' ' + address.pathname) || /termos de uso|quem somos|sobre o jornal/i.test(page(node).text())) ? [address.href] : [];
      } catch { return []; }
    });
    const links = policyLinks($, response.url);
    const passages = (html: string) => {
      const page = load(html);
      return [...new Set(page('footer p,li,article p,main p').toArray().map(node => page(node).text().replace(/\s+/g, ' ').trim())
        .filter(line => line.length >= 40 && line.length <= 900 && policyText.test(line)))].slice(0, 6);
    };
    log({ stage: 'studio_board_publisher_terms', url: response.url, links: [...new Set(links)].slice(0, 4), passages: passages(html),
      frames: parseOriginalPage(html, response.url).slice(0, 6).map(photo => ({ title: photo.title, credit: photo.creator,
        location: photo.articleFrame?.caption, publishedOn: photo.articleFrame?.publishedOn, type: photo.visualType })) });
    const policies = links.filter(url => new URL(url).hostname === hostname && url !== response.url);
    if (!policies.length) {
      const homepage = await provider.sources.http.get(new URL('/', response.url).href, 3_200_000, 'text/html').catch(() => null);
      if (homepage) policies.push(...policyLinks(load(homepage.bytes.toString('utf8')), homepage.url).filter(url => new URL(url).hostname === hostname));
    }
    for (const policy of [...new Set(policies)].slice(0, 2)) {
      const terms = await provider.sources.http.get(policy, 1_500_000, 'text/html');
      log({ stage: 'studio_board_publisher_terms', url: terms.url, passages: passages(terms.bytes.toString('utf8')) });
    }
  } catch (error) {
    log({ stage: 'studio_board_publisher_terms', code: error instanceof AppError ? error.code : 'source_unavailable' });
  }
}

async function checkBoardSelection(call: ReturnType<typeof privateClient>, route: string, workspace: Workspace, name: string,
  copy: Story | undefined, directory: string, log: Log, freshRun = false) {
  const { story, assets } = workspace;
  const relevant = distinctVisuals(assets.filter(asset => !asset.dismissed && verifiedVisual(asset)));
  const visualOptions = relevant.filter(plannableVisual);
  const visible = rankedPhotoBoard(visualOptions, story.idea);
  const ready = visualOptions.filter(asset => asset.eligibility.status === 'ready' && asset.hasImage);
  const working = suggestedSequence(assets, story.media.frame, story.idea, 'working');
  const cleared = suggestedSequence(assets, story.media.frame, story.idea);
  let persisted = false;
  let orderChecked = false;
  let exportBlocked = 0;
  let previewsChecked = 0;
  const rendered: string[] = [];
  for (const photo of visible.slice(0, 6)) {
    const jpeg = await call<number>(route + '/assets/' + photo.id + '/thumbnail', 'GET', undefined, 10_000, true);
    if (jpeg > 0) previewsChecked++;
  }
  if (working.slides.length) {
    let edited = await call<Workspace>(route, 'PATCH', { revision: story.revision, media: working });
    let reopened = await call<Workspace>(route);
    persisted = JSON.stringify(reopened.story.media) === JSON.stringify(working);
    if (!persisted) throw new AppError(500, 'studio_media_not_saved', 'The working carousel could not be reopened.');
    if (working.slides.length > 1) {
      const [lead, ...others] = working.slides;
      const reordered = { ...working, slides: [...others, lead] };
      edited = await call<Workspace>(route, 'PATCH', { revision: reopened.story.revision, media: reordered });
      reopened = await call<Workspace>(route);
      orderChecked = JSON.stringify(reopened.story.media) === JSON.stringify(reordered);
      if (!orderChecked) throw new AppError(500, 'studio_order_not_saved', 'Carousel order was not restored on reload.');
    }
    for (const slide of working.slides.filter(item => !ready.some(asset => asset.id === item.id))) {
      try {
        await call(route + '/render-slide', 'POST', { frame: working.frame, slide }, 12_000, true);
        throw new AppError(500, 'research_exported', 'An uncleared image was exported.');
      } catch (error) {
        if (!(error instanceof Error) || !('status' in error) || error.status !== 422) throw error;
        exportBlocked++;
      }
    }
    // Restore the founder-facing prepared sequence if the copy or fresh story had one.
    if (story.media.slides.length) await call(route, 'PATCH', { revision: edited.story.revision, media: story.media });
  }
  const production = copy ? cleared : story.media;
  for (const [index, slide] of production.slides.entries()) {
    if (!ready.some(asset => asset.id === slide.id)) continue;
    const bytes = await call<Buffer>(route + '/render-slide', 'POST', { frame: production.frame, slide }, 16_000, 'buffer');
    const nameOnDisk = (freshRun ? 'fresh-' : 'board-') + name + '-' + (index + 1) + '.jpg';
    await writeFile(join(directory, nameOnDisk), bytes, { mode: 0o600 });
    rendered.push(nameOnDisk);
  }
  const kept = await call<Workspace>(route);
  const captionPreserved = !copy || kept.story.caption === copy.caption;
  const musicPreserved = !copy || JSON.stringify(kept.story.creative.music) === JSON.stringify(copy.creative.music);
  if (!captionPreserved || !musicPreserved) throw new AppError(500, 'studio_edits_changed', 'Saved editorial edits changed during photo research.');
  const credits = production.slides.flatMap(slide => {
    const photo = ready.find(asset => asset.id === slide.id);
    return photo ? [slideCredit(photo.eligibility.credit, Boolean(slide.composition), photo.fileState === 'native', slide.fit === 'contain')] : [];
  });
  const finalCaption = prepareCaption(story.caption, credits, story.preset.language);
  const verifiedTrack = story.creative.music.kind === 'track' && ['musicbrainz', 'apple'].includes(story.creative.music.track.source);
  const packageFailure = !production.slides.length ? 'no-eligible-sequence'
    : rendered.length !== production.slides.length ? 'render-incomplete'
    : !story.caption.trim() || (story.creative.captionBasis !== 'photos' && !(copy && story.creative.captionBasis === 'manual')) ? 'caption-not-grounded-in-selected-photos'
    : [...finalCaption].length > 2200 ? 'caption-over-limit'
    : freshRun && !verifiedTrack ? 'no-verified-recording' : undefined;
  const complete = Boolean(rendered.length && rendered.length === production.slides.length && story.caption.trim() &&
    [...finalCaption].length <= 2200 && (story.creative.captionBasis === 'photos' || copy && story.creative.captionBasis === 'manual') &&
    (freshRun ? verifiedTrack : story.creative.music.kind !== 'open'));
  log({ stage: 'studio_board_result', case: name, pitch: story.idea.title, photoResearch: workspace.photoResearch?.state,
    funnel: workspace.photoResearch?.feedback?.stages, indexes: workspace.photoResearch?.feedback?.indexes,
    relevant: relevant.length, visible: visible.length, previewsChecked,
    sourceLeads: workspace.photoResearch?.feedback?.examined, unique: assets.length,
    sourceOrigins: new Set(visualOptions.filter(asset => asset.source.startsWith('https://')).map(asset => new URL(asset.source).hostname)).size,
    sourcePlaceholders: visualOptions.filter(asset => !visibleVisual(asset)).length, ready: ready.length,
    covers: suggestedCovers(assets, story.media.frame, story.idea, 'working').length,
    workingSlides: working.slides.length, workingSaved: persisted, orderChecked, exportBlocked, captionPreserved, musicPreserved, complete, rendered,
    packageFailure: complete ? undefined : packageFailure, preparation: story.creative.preparation?.steps,
    firstHandSources: freshRun ? story.idea.sources.map(source => source.url) : undefined,
    caption: !copy && complete ? finalCaption.slice(0, 1400) : undefined,
    track: !copy && story.creative.music.kind === 'track' ? { artist: story.creative.music.track.artist,
      title: story.creative.music.track.title, source: story.creative.music.track.source, url: story.creative.music.track.url } : undefined,
    scope: freshRun || name === 'porto-alegre' ? { subject: story.idea.subject, kind: story.idea.kind, date: story.idea.date, place: story.idea.place,
      originalReports: story.idea.sources.map(source => source.url) } : undefined,
    unconfirmed: name === 'porto-alegre' ? assets.filter(asset => !verifiedVisual(asset)).slice(0, 6).map(asset => ({ title: asset.title,
      credit: asset.creator, caption: asset.articleFrame?.caption, match: asset.relevance, reason: asset.matchNote.slice(0, 300) })) : undefined,
    examples: [...visible, ...visualOptions.filter(asset => !visibleVisual(asset))].slice(0, 12).map(asset => ({ title: asset.title, source: asset.source,
      creator: asset.creator, width: asset.originalSize?.width || asset.width, height: asset.originalSize?.height || asset.height,
      match: asset.relevance, quality: asset.visualScore, role: asset.viewpoint, preview: asset.hasPreview, rights: asset.eligibility.status,
      license: asset.rights.license, reason: asset.eligibility.reason, observation: asset.visualDetail,
      articleCaption: asset.articleFrame?.caption })), sequence: sequenceNotes(working, assets) });
  return { persisted, complete, selected: production.slides.length, ready: ready.length };
}

function copiedMedia(original: Store, target: Store, saved: Story, clone: Story): Media {
  const slides = saved.media.slides.flatMap(slide => {
    if (textSlide(slide)) return [slide];
    const photo = original.asset(saved.id, slide.id);
    if (!plannableVisual(photo)) return [];
    const { id, width, height, bytes, checksum, perceptualHash, hasImage, hasPreview, eligibility, permissionPendingAt, ...evidence } = photo;
    const preview = hasPreview ? original.assetThumbnail(saved.id, id) : undefined;
    const copy = target.addAsset(clone.id, { evidence, width, height, bytes: eligibility.status === 'ready' ? bytes : null,
      preview: preview?.stored ? preview.bytes : null, checksum, perceptualHash });
    return copy ? [{ ...slide, id: copy.id }] : [];
  });
  return { frame: saved.media.frame, slides };
}

async function logImageSearchCapacity(config: Configuration, store: Store, log: Log) {
  const settings = config.imageSearch;
  if (!settings) { log({ stage: 'image_search_capacity', configured: false }); return; }
  const allowance = imageSearchAllowance(store, settings);
  if (settings.provider !== 'serpapi') { log({ stage: 'image_search_capacity', provider: settings.provider, ...allowance }); return; }
  const account = new URL('https://serpapi.com/account.json');
  account.searchParams.set('api_key', settings.key);
  try {
    const answer = await credentialedJson(account.href, { headers: { Accept: 'application/json' } }, 8000);
    const usage = answer.ok && answer.body && typeof answer.body === 'object' ? answer.body as Record<string, unknown> : {};
    const numbers = Object.fromEntries(['searches_per_month', 'this_month_usage', 'plan_searches_left', 'total_searches_left']
      .flatMap(name => typeof usage[name] === 'number' ? [[name, usage[name]]] : []));
    log({ stage: 'image_search_capacity', provider: settings.provider, ...allowance, accountStatus: answer.status, account: numbers });
  } catch (error) {
    log({ stage: 'image_search_capacity', provider: settings.provider, ...allowance,
      accountStatus: error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'connection-failed' });
  }
}

export async function checkV32Workflow(config: Configuration, original: Store, ledger: UsageLedger, log: Log,
  shutdown?: AbortSignal, mode: 'v32' | 'v33' | 'v34' | 'v35-regression' | 'v35-publisher' | 'v35-fresh' | 'documentary' | 'studio-board' | 'studio-publisher' | 'studio-production' | 'fresh-baseline' = 'v32') {
  const version = mode.startsWith('v35-') ? 'v35' : mode;
  const publisher = mode === 'v35-publisher';
  const targeted = mode === 'v35-regression' || publisher;
  const fresh = mode === 'v35-fresh';
  const documentary = mode === 'documentary';
  const publisherOnly = mode === 'studio-publisher';
  const studioProduction = mode === 'studio-production';
  const baseline = mode === 'fresh-baseline';
  const board = mode === 'studio-board' || publisherOnly || studioProduction || baseline;
  const monitor = monitorMemory();
  const directory = join(dirname(config.databasePath), '.mildincident-v31-photo-proof');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  let verificationUsd = 0;
  let budgetBlocked = false;

  async function verify(name: string, brandId: string, preset: Preset, saved?: NonNullable<ReturnType<typeof founderStory>>,
    supplied: readonly string[] = [], preference: DiscoveryPreference = 'automatic') {
    if (studioProduction && (budgetBlocked || verificationUsd >= .70)) {
      log({ stage: version + '_skipped', case: name, code: budgetBlocked ? 'api_spend_limit' : 'verification_envelope' });
      return;
    }
    const deadline = performance.now() + (board && saved ? 125_000 : saved ? 120_000 : studioProduction ? 325_000 : 245_000);
    const work = await mkdtemp(join(tmpdir(), 'mi-' + version + '-'));
    let cleanup = true;
    let searchesReserved = 0;
    const indexConfig = version === 'v34' || version === 'v35' || board && !publisherOnly ? config.imageSearch : undefined;
    const dedicated = indexConfig && dedicatedImageSearch(indexConfig, () => {
      if (searchesReserved >= (studioProduction && !saved ? 2 : 1)) throw new AppError(429, 'image_search_verification_quota', 'Verification reached its supplemental index limit.');
      reserveImageSearch(original, indexConfig);
      searchesReserved++;
    });
    try {
      monitor.begin();
      let commissioning = true;
      await ledger.run({ operation: 'verification', brandId, presetId: preset.id }, async () => {
        const password = randomBytes(24).toString('hex');
        const socketPath = join(work, 'studio.sock');
        const { app, store, isIdle } = createApp({
          ...config, databasePath: join(work, 'studio.sqlite'), password, sessionKey: randomBytes(40).toString('hex'),
          allowBuffer: false, bufferToken: undefined, targets: new Map(), imageSearch: undefined,
        }, { ...(indexConfig ? { editorial: new LiveEditorial(config, dedicated) } : {}), observeDiscovery: (_brand, request, report) => {
          if (report) log({ stage: version + '_discovery_funnel', case: name, preference: request.preference,
            ...(baseline ? { catalogueDirections: visualTerritories(request) } : {}), ...report });
        } });
        const server = createServer(AsyncResource.bind(app));
        const call = privateClient(socketPath, deadline, shutdown);
        const route = '/api/brands/' + brandId;
        const path = (id: string) => route + '/stories/' + id;
        try {
          const { id, revision: _revision, ...profile } = preset;
          const starter = store.presets(brandId).find(item => item.id === id);
          const active = starter ? store.savePreset(brandId, profile, { id, revision: starter.revision }) : store.savePreset(brandId, profile);
          store.tasteContext = original.tasteContext.bind(original);
          store.creativeGuidance = original.creativeGuidance.bind(original);
          if ((studioProduction || baseline) && !saved) store.discoveryHistory = original.discoveryHistory.bind(original);
          for (const entry of documentary ? [] : original.list(brandId).slice(0, 35)) {
            if (entry.id !== saved?.id) store.addIdeas(brandId, entry.preset, entry.direction, [{ ...entry.idea, visuals: { ...entry.idea.visuals, preview: undefined } }]);
          }
          await once(server.listen(socketPath), 'listening');
          await call('/api/session', 'POST', { password });
          const bootstrap = await call<{ providers: { draft: boolean } }>('/api/bootstrap');
          if (bootstrap.providers.draft) throw new Error('draft_enabled');
          const candidates = saved
            ? store.addIdeas(brandId, active, saved.direction, [{ ...saved.idea, visuals: { ...saved.idea.visuals, preview: undefined,
              leads: [...supplied.map(url => ({ url, note: 'Original source supplied for the founder case.' })), ...saved.idea.visuals.leads] } }])
            : await call<Story[]>(route + '/discover', 'POST', { presetId: active.id, direction: '', language: active.language, preference }, 220_000);
          commissioning = false;
          log({ stage: version + '_shortlist', case: name, preference: saved ? undefined : preference,
            ideas: candidates.map(item => ({ title: item.idea.title, visual: item.idea.visuals.check, readyCount: item.idea.visuals.readyCount,
              coverSource: item.idea.visuals.coverSource, pillar: item.idea.commission?.sketch?.pillar })) });
          if (baseline) return candidates.some(item => item.idea.visuals.check === 'ready') ? 'success' as const : 'partial' as const;
          const ready = candidates.filter(item => item.idea.visuals.check === 'ready');
          const ordered = [...ready.sort((left, right) => (right.idea.visuals.readyCount || 0) - (left.idea.visuals.readyCount || 0)),
            ...candidates.filter(candidate => !ready.includes(candidate))];
          const selections = ordered.slice(0, saved || fresh || preference !== 'automatic' || board || !ready.length ? 1 : 2);
          let complete = 0;
          for (const [index, candidate] of selections.entries()) {
            if (deadline - performance.now() < 20_000) break;
            const route = path(candidate.id);
            let workspace = await call<Workspace>(route + '/decision', 'POST', { revision: candidate.revision, decision: 'approved' });
            const before = workspace.assets.filter(asset => asset.eligibility.status === 'ready').length;
            const settle = async () => {
              do {
                await delay(1200);
                workspace = await call<Workspace>(route);
              } while (workspace.photoResearch?.state === 'running' || preparationActive(workspace.story.creative.preparation));
            };
            if (board && saved) {
              const media = studioProduction && name !== 'football' ? copiedMedia(original, store, saved, workspace.story) : workspace.story.media;
              let edited = store.edit(brandId, workspace.story.id, workspace.story.revision, { media,
                ...(saved.caption ? { caption: saved.caption, captionBasis: saved.creative.captionBasis } : {}) });
              edited = store.updateCreative(brandId, workspace.story.id, creative => ({ ...creative, music: saved.creative.music, tracks: saved.creative.tracks }));
              const previous = original.photoResearch(saved.id);
              if (studioProduction && previous) store.savePhotoResearch(edited.id, previous);
              if (studioProduction) {
                await call<Workspace>(route + '/prepare', 'POST', { revision: edited.revision, retryPhotos: true });
              } else await call<Workspace>(route + '/photos', 'POST', { direction: '', background: true });
              await settle();
              if (JSON.stringify(media) !== JSON.stringify(workspace.story.media) && media.slides.some(slide => !textSlide(slide))) {
                throw new AppError(500, 'studio_selection_changed', 'The saved selection changed during photographic retry.');
              }
              log({ stage: version + '_retry', case: name, savedResearch: previous?.state,
                existingSlides: media.slides.length, newResearch: workspace.photoResearch?.state });
              if (studioProduction && name === 'documentary' && deadline - performance.now() > 24_000) {
                const beforeMusic = workspace;
                const still = workspace.assets.find(asset => asset.visualType === 'film-still' && verifiedVisual(asset) && plannableVisual(asset));
                try {
                  if (still && !workspace.story.media.slides.length) await call(route, 'PATCH', { revision: workspace.story.revision,
                    media: { frame: workspace.story.media.frame, slides: [{ id: still.id, x: 50, y: 50, fit: 'contain' }] } });
                  const refreshed = await call<Workspace>(route + '/music/suggestions', 'POST', { direction: '' }, 30_000);
                  log({ stage: version + '_music', case: name, still: still?.title, visible: Boolean(still && visibleVisual(still)),
                    preserved: JSON.stringify(refreshed.story.creative.music) === JSON.stringify(saved.creative.music),
                    refreshed: refreshed.story.creative.tracks.map(track => ({ artist: track.artist, title: track.title, direction: track.direction,
                      year: track.year, catalogue: track.source, url: track.url, rationale: track.rationale })) });
                } catch (error) {
                  log({ stage: version + '_music', case: name, code: error instanceof Error && 'code' in error ? error.code : 'music_check_failed' });
                } finally {
                  workspace = await call<Workspace>(route);
                  if (JSON.stringify(workspace.story.media) !== JSON.stringify(beforeMusic.story.media)) {
                    workspace = await call<Workspace>(route, 'PATCH', { revision: workspace.story.revision, media: beforeMusic.story.media });
                  }
                }
              }
            } else if (targeted || name === 'fidalga' || name === 'documentary') {
              await call<Workspace>(route + '/photos', 'POST', { direction: publisher ? supplied[0] : '', background: true });
              await settle();
              if (targeted && workspace.assets.some(asset => asset.hasImage && asset.eligibility.status === 'ready') && deadline - performance.now() > 25_000) {
                await call<Workspace>(route + '/prepare', 'POST', { revision: workspace.story.revision });
                await settle();
              }
            } else {
              await call<Workspace>(route + '/prepare', 'POST', { revision: workspace.story.revision });
              await settle();
            }
            if (board) {
              const label = saved ? name : name + '-' + (index + 1);
              const result = await checkBoardSelection(call, route, workspace, label, saved, directory, log, studioProduction && !saved);
              complete += Number(result.complete);
              if (saved && !studioProduction) return result.persisted ? 'success' as const : 'partial' as const;
              if (!studioProduction && !saved && preset.language === 'pt-BR' && result.complete && index === 0) {
                const review = await call<{ title: string; pitch: string; caption: string }>(route + '/english-review', 'POST', {}, 20_000);
                const reopened = await call<Workspace>(route);
                log({ stage: version + '_english_review', case: label, english: review.caption.slice(0, 300),
                  preserved: reopened.story.preset.language === 'pt-BR' && reopened.story.caption === workspace.story.caption });
              }
              continue;
            }
            if (documentary && saved) {
              const { story, assets, photoResearch } = workspace;
              const stills = assets.filter(asset => asset.vision && asset.relevance === 'exact' && asset.visualType === 'film-still');
              const media = suggestedSequence(stills, story.media.frame, story.idea, 'working');
              log({ stage: 'documentary_studio_photos', record: createHash('sha256').update(saved.id).digest('hex').slice(0, 12),
                funnel: photoResearch?.feedback?.stages, queries: photoResearch?.feedback?.queries,
                stills: stills.map(asset => ({ title: asset.title, source: asset.source, creator: asset.creator,
                  size: asset.originalSize || { width: asset.width, height: asset.height }, quality: asset.visualScore,
                  preview: asset.hasPreview, eligibility: asset.eligibility.status, reason: asset.eligibility.reason })),
                sequence: sequenceNotes(media, stills), nonFilmInspections: assets.filter(asset => asset.vision && asset.visualType !== 'film-still').length });
              if (!media.slides.length) return 'partial' as const;
              const edited = await call<Workspace>(route, 'PATCH', { revision: story.revision, media });
              const choice = saved.creative.music;
              store.updateCreative(brandId, edited.story.id, creative => ({ ...creative, music: choice }));
              const result = await call<Workspace>(route + '/music/suggestions', 'POST', { direction: '' }, 75_000);
              const trackList = result.story.creative.tracks;
              const choicePreserved = JSON.stringify(result.story.creative.music) === JSON.stringify(choice);
              const carouselScored = result.story.creative.musicForCarousel === musicCarouselKey(media);
              log({ stage: 'documentary_studio_music', choicePreserved, carouselScored,
                tracks: trackList.map(({ artist, title, direction, url, year, source, rationale }) => ({ artist, title, direction, url, year, source, rationale })) });
              return trackList.length === 5 && choicePreserved && carouselScored ? 'success' as const : 'partial' as const;
            }
            const { story, assets, photoResearch } = workspace;
            const choice = story.media.slides.filter(slide => !textSlide(slide)).flatMap(slide => assets.find(asset => asset.id === slide.id) || []);
            const renders: Array<{ name: string; bytes: number }> = [];
            for (const [slot, slide] of story.media.slides.entries()) {
              if (textSlide(slide) || choice.find(asset => asset.id === slide.id)?.eligibility.status !== 'ready') continue;
              const bytes = await call<Buffer>(route + '/render-slide', 'POST', { frame: story.media.frame, slide }, 20_000, 'buffer');
              const file = version + '-' + name + '-' + (index + 1) + '-' + (slot + 1) + '.jpg';
              await writeFile(join(directory, file), bytes, { mode: 0o600 });
              renders.push({ name: file, bytes: bytes.length });
            }
            const credits = prepareCaption(story.caption, choice.map((asset, slot) => slideCredit(asset.eligibility.credit,
              Boolean(story.media.slides[slot]?.composition), asset.fileState === 'native', story.media.slides[slot]?.fit === 'contain')), story.preset.language);
            const track = story.creative.music.kind === 'track' ? story.creative.music.track : null;
            const packaged = Boolean(renders.length && renders.length === choice.length && story.caption.trim() &&
              story.creative.captionBasis === 'photos' && [...credits].length <= 2200 && track);
            complete += Number(packaged);
            log({ stage: version + '_package', case: name, title: story.idea.title, before,
              researches: photoResearch?.state, funnel: photoResearch?.feedback?.stages, indexes: photoResearch?.feedback?.indexes, unique: assets.length,
              relevant: assets.filter(asset => (asset.vision || asset.hasImage) &&
                (asset.relevance === 'exact' || asset.verifiedContext || asset.relevance === 'contextual' && asset.visualRelation?.role === 'reference')).length,
              eligible: assets.filter(asset => asset.eligibility.status === 'ready').length,
              sources: [...new Set(assets.filter(asset => asset.relevance === 'exact').map(asset => asset.sourceName))],
              examples: assets.filter(asset => asset.relevance === 'exact' || targeted && asset.vision && asset.relevance === 'contextual').slice(0, 10)
                .map(asset => ({ title: asset.title, source: asset.source, creator: asset.creator, creditRole: asset.creditRole,
                  kind: asset.visualType, relevance: asset.relevance, relation: asset.visualRelation?.role, width: asset.width, height: asset.height,
                  rights: asset.eligibility.status, license: asset.rights.license, original: asset.originalSize, quality: asset.visualScore,
                  observation: targeted ? asset.visualDetail : undefined, preview: Boolean(asset.hasPreview) })),
              sequence: sequenceNotes(story.media, assets), rendered: renders, caption: renders.length ? credits : undefined,
              track: track && track.artist + ' · ' + track.title, complete: packaged,
              preparation: story.creative.preparation?.steps });
          }
          return complete ? 'success' as const : 'partial' as const;
        } finally {
          await new Promise<void>(resolve => server.close(() => resolve()));
          for (let i = 0; !isIdle() && i < 220; i++) await delay(500);
          cleanup = isIdle();
          if (cleanup) store.db.close();
        }
      }, { maxRequests: baseline ? 19 : studioProduction ? saved ? 13 : 33 : publisherOnly ? 5 : board ? saved ? 8 : 20 : documentary ? 5 : publisher ? 4 : targeted ? 10 : saved ? 12 : fresh ? 23 : 28,
        maxUsd: baseline ? .27 : studioProduction ? () => commissioning ? .26 : .35
          : publisherOnly ? .03 : board ? saved ? .06 : .19 : documentary ? .05 : publisher ? .04 : saved ? .14 : fresh ? .34 : .44,
        providerLimits: { deadline, searchRequests: baseline ? 11 : studioProduction ? saved ? 2 : 12 : publisherOnly ? 0 : board ? saved ? 1 : 8 : documentary ? 0 : saved ? 2 : fresh ? 10 : 15 }, outcome: value => value,
        onComplete: cost => {
          verificationUsd += cost.knownUsd;
          budgetBlocked ||= cost.errorCode === 'api_spend_limit';
          log({ ...cost, stage: version + '_cost', case: name, searchesReserved, memory: monitor.end() });
        } });
    } catch (error) { log({ stage: version + '_failure', case: name, code: error instanceof Error && 'code' in error ? error.code : 'verification_failed' }); }
    finally { if (cleanup) await rm(work, { recursive: true, force: true }); }
  }
  try {
    if (baseline) {
      await logImageSearchCapacity(config, original, log);
      if (!shutdown?.aborted) await verify('brasil', brazilPublication, original.preset(brazilPublication, 'brazil'));
      return;
    }
    const publications = [['global', globalPublication, 'forgotten-pop-culture'], ['brasil', brazilPublication, 'brazil']] as const;
    if (studioProduction) {
      const settings = config.imageSearch;
      if (settings) log({ stage: 'fresh_image_search_allowance', provider: settings.provider, ...imageSearchAllowance(original, settings) });
      // Two independent envelopes. Leave room for finishing and for estimated billing variance.
      const { daily, monthly, inFlightUsd } = ledger.dashboard();
      const allowed = !inFlightUsd && [daily, monthly].every(period =>
        period.limitUsd === null || period.limitUsd - period.guardedUsd >= .75);
      log({ stage: 'fresh_budget', daily, monthly, inFlightUsd, perPublication: .35, discoveryCap: .26, allowed });
      if (!allowed) return;
      for (const [name, brand, preset] of publications) {
        if (shutdown?.aborted) break;
        await verify(name, brand, original.preset(brand, preset));
      }
      return;
    }
    if (board) {
      const founder = [brazilPublication, globalPublication].flatMap(publication => original.list(publication)).filter(story => story.status === 'approved');
      const cases = publisherOnly ? studioCases.slice(0, 1) : studioCases.slice(0, 5);
      for (const item of cases) {
        if (shutdown?.aborted) break;
        const candidates = founder.filter(story => item.match.test(normalized([story.idea.title, story.idea.subject, ...story.idea.aliases].join(' '))));
        const saved = candidates.find(story => original.photoResearch(story.id)?.feedback?.stages?.records === item.records) ?? candidates[0];
        if (!saved) { log({ stage: 'studio_board_missing', case: item.name }); continue; }
        await verify(item.name, saved.brandId, saved.preset, saved);
        if (item.name === 'porto-alegre' && !shutdown?.aborted) {
          const article = [...saved.idea.sources.map(source => source.url), ...saved.idea.visuals.leads.map(lead => lead.url),
            ...original.assetMetadataList(saved.id).map(asset => asset.source)].find(url => /brasildefato\.com\.br\/.*porto-alegre/.test(url));
          if (article) await inspectPublisherPolicy(new LiveEditorial(config), article, log);
        }
      }
      if (publisherOnly) return;
    }
    if (documentary) {
      const saved = documentaryStory(original);
      if (saved && !shutdown?.aborted) await verify('documentary', saved.brandId, saved.preset, saved);
      else log({ stage: 'documentary_failure', code: 'story_unavailable' });
      return;
    }
    if (targeted) {
      for (const item of (publisher ? visualRegressionCases.slice(0, 1) : visualRegressionCases)) {
        if (shutdown?.aborted) break;
        const saved = visualRegressionStory(original, item.identity);
        if (saved) await verify(item.name, saved.brandId, saved.preset, saved, item.pages);
        else log({ stage: 'v35_failure', case: item.name, code: 'story_unavailable' });
      }
      return;
    }
    if (version === 'v33' && !shutdown?.aborted) {
      const saved = documentaryStory(original);
      if (saved) await verify('documentary', saved.brandId, saved.preset, saved);
      else log({ stage: 'v33_failure', case: 'documentary', code: 'story_unavailable' });
    }
    for (const item of version === 'v32' ? founderCases : []) {
      if (shutdown?.aborted) break;
      const saved = founderStory(original, item.subject);
      if (!saved) continue;
      // The prior image-copyright diagnosis is read-only. Avoid spending again on the Lenna control.
      if (item.name === 'lenna') {
        const assets = original.assetList(saved.id);
        log({ stage: 'v32_research_only', case: item.name, subject: saved.idea.subject,
          exact: assets.filter(asset => asset.relevance === 'exact').length,
          ready: assets.filter(asset => asset.eligibility.status === 'ready').length });
        continue;
      }
      await verify(item.name, saved.brandId, saved.preset, saved, item.sources);
    }
    for (const [name, brand, preset] of publications) {
      if (shutdown?.aborted) break;
      if (!fresh || name === 'brasil') await verify(name, brand, original.preset(brand, preset));
    }
  } finally {
    log({ stage: version + '_memory', ...monitor.report() });
    monitor.stop();
  }
}
