import { AsyncResource } from 'node:async_hooks';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, request, type RequestListener } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { preparationActive, type ResearchFeedback, type Story, type Workspace } from '../shared/domain.ts';
import type { ReferenceDraft, ReferenceEntry, SourceDraft } from '../shared/intake.ts';
import { createApp } from './app.ts';
import type { Configuration } from './config.ts';
import { imageMetrics } from './image-budget.ts';
import { measureOpenAI } from './providers/openai.ts';
import { prepareCaption } from './rights.ts';

const MiB = 1024 * 1024;
const photoTimeout = 180_000;
const checkedPresets = [
  { presetId: 'brazil', language: 'pt-BR' },
  { presetId: 'forgotten-pop-culture', language: 'en' },
  { presetId: 'art-design', language: 'en' },
] as const;
const brand = '/api/brands/runtime-check';
const storyPath = (story: Story) => brand + '/stories/' + story.id;
type Log = (event: Record<string, unknown>) => void;
type Gallery = Workspace & { feedback: ResearchFeedback };

class CheckError extends Error {
  readonly code: string;
  readonly status?: number;

  constructor(code: string, status?: number) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

function cgroupValue(name: string) {
  try {
    const text = readFileSync('/sys/fs/cgroup/memory.' + name, 'utf8').trim();
    return /^\d+$/.test(text) ? Number(text) : null;
  } catch {
    return null;
  }
}

type MemoryPoint = { rss: number; external: number; heap: number; arrayBuffers: number; cgroup: number | null };
function memoryPoint(): MemoryPoint {
  const { rss, external, heapUsed, arrayBuffers } = process.memoryUsage();
  return { rss, external, heap: heapUsed, arrayBuffers, cgroup: cgroupValue('current') };
}
const memoryMiB = (value: number) => Math.round(value / MiB * 10) / 10;
function memoryDisplay(point: MemoryPoint) {
  return { rssMiB: memoryMiB(point.rss), externalMiB: memoryMiB(point.external), heapMiB: memoryMiB(point.heap),
    arrayBuffersMiB: memoryMiB(point.arrayBuffers), cgroupMiB: point.cgroup === null ? null : memoryMiB(point.cgroup) };
}
function peak(a: MemoryPoint, b: MemoryPoint): MemoryPoint {
  return { rss: Math.max(a.rss, b.rss), external: Math.max(a.external, b.external), heap: Math.max(a.heap, b.heap),
    arrayBuffers: Math.max(a.arrayBuffers, b.arrayBuffers),
    cgroup: a.cgroup === null || b.cgroup === null ? a.cgroup ?? b.cgroup : Math.max(a.cgroup, b.cgroup) };
}

function monitorMemory() {
  const baseline = memoryPoint();
  const limit = cgroupValue('max');
  let high = baseline;
  let stageHigh = baseline;
  const sample = () => {
    const point = memoryPoint();
    high = peak(high, point);
    stageHigh = peak(stageHigh, point);
    return point;
  };
  const timer = setInterval(sample, 150).unref();
  return {
    begin() {
      const current = sample();
      stageHigh = current;
      if (current.rss >= 395 * MiB || (limit && limit <= 1024 * MiB && (current.cgroup ?? 0) >= limit * 0.80)) {
        throw new CheckError('memory_headroom');
      }
      return memoryDisplay(current);
    },
    end() { return { end: memoryDisplay(sample()), peak: memoryDisplay(stageHigh) }; },
    report() {
      sample();
      const cgroupPeak = cgroupValue('peak');
      return { baseline: memoryDisplay(baseline), peak: memoryDisplay(high),
        kernelProcessPeakRssMiB: memoryMiB(process.resourceUsage().maxRSS * 1024),
        kernelCgroupPeakMiB: cgroupPeak === null ? null : memoryMiB(cgroupPeak),
        cgroupLimitMiB: limit === null ? null : memoryMiB(limit) };
    },
    stop() { clearInterval(timer); },
  };
}

function privateClient(socketPath: string, shutdown?: AbortSignal) {
  let cookie = '';
  function call<T>(path: string, method = 'GET', body?: unknown, timeout = 15_000, binary = false) {
    return new Promise<T>((resolve, reject) => {
      const deadline = AbortSignal.timeout(timeout);
      const req = request({ socketPath, path, method, signal: shutdown ? AbortSignal.any([deadline, shutdown]) : deadline, agent: false,
        headers: { cookie, 'x-mi-action': '1', 'content-type': 'application/json' } }, res => {
        const chunks: Buffer[] = [];
        let bytes = 0;
        let image = false;
        res.on('error', reject);
        res.on('data', (chunk: Buffer) => {
          if (bytes === 0 && binary) image = chunk.length >= 2 && chunk[0] === 0xff && chunk[1] === 0xd8;
          bytes += chunk.length;
          if (bytes > 3 * MiB) req.destroy(new CheckError('response_size'));
          else if (!binary) chunks.push(chunk);
        });
        res.on('end', () => {
          try {
            const status = res.statusCode ?? 500;
            if (status < 200 || status >= 300) {
              const raw = !binary && bytes ? JSON.parse(Buffer.concat(chunks, bytes).toString()).error : undefined;
              const code = typeof raw === 'string' && /^[a-z_]{1,70}$/.test(raw) ? raw : 'http_error';
              reject(new CheckError(code, status));
              return;
            }
            const session = res.headers['set-cookie']?.[0];
            if (session) cookie = session.split(';')[0];
            if (binary && path !== '/healthz' && !image) throw new CheckError('preview_format');
            resolve((binary ? bytes : bytes ? JSON.parse(Buffer.concat(chunks, bytes).toString()) : null) as T);
          } catch (error) {
            reject(error instanceof CheckError ? error : new CheckError('response_parse'));
          }
        });
      });
      req.on('error', error => reject(new CheckError(error.name === 'AbortError' ? 'request_timeout' : 'socket_failure')));
      req.end(body === undefined ? undefined : JSON.stringify(body));
    });
  }
  return call;
}

function safeSource(value?: string) {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password) return (url.origin + url.pathname).slice(0, 240);
  } catch { /* A provider link may have gone away. */ }
  return undefined;
}

function summarizePhotos(workspace: Gallery) {
  const visuallyAvailable = workspace.assets.filter(asset => asset.hasPreview || asset.hasImage);
  return {
    records: workspace.assets.length,
    exact: workspace.assets.filter(asset => asset.relevance === 'exact').length,
    exactWithImage: visuallyAvailable.filter(asset => asset.relevance === 'exact').length,
    ready: workspace.assets.filter(asset => asset.eligibility.status === 'ready').length,
    withImage: visuallyAvailable.length,
    referenceOnly: visuallyAvailable.filter(asset => asset.eligibility.status === 'research').length,
    uncertain: workspace.assets.filter(asset => asset.relevance === 'uncertain').length,
    unavailable: workspace.assets.filter(asset => asset.fileState === 'unavailable').length,
    metadataOnly: workspace.assets.length - visuallyAvailable.length,
    sources: [...new Set(workspace.assets.map(asset => safeSource(asset.source)?.split('/')[2]).filter(Boolean))].slice(0, 10),
    reusableSources: workspace.assets.filter(asset => asset.eligibility.status === 'ready').slice(0, 3).map(asset => ({
      source: safeSource(asset.source), license: safeSource(asset.rights.license),
      width: asset.width, height: asset.height,
    })),
    inspected: workspace.feedback.stages, duplicates: workspace.feedback.duplicates,
  };
}

export async function runRuntimeCheck(config: Configuration, log: Log, shutdown?: AbortSignal) {
  const work = await mkdtemp(join(tmpdir(), 'mi-runtime-'));
  const socketPath = join(work, 'studio.sock');
  const password = randomBytes(25).toString('hex');
  const scratch: Configuration = {
    ...config, databasePath: join(work, 'studio.sqlite'), password, sessionKey: randomBytes(40).toString('hex'),
    brands: [{ id: 'runtime-check', name: 'Runtime verification' }], allowBuffer: false, bufferToken: undefined, targets: new Map(),
  };
  const monitor = monitorMemory();
  let deferredCleanup = false;
  try {
    return await measureOpenAI(72, async usage => {
      const { app, store, isIdle } = createApp(scratch);
      const handler: RequestListener = (req, res) => app(req, res);
      const server = createServer(AsyncResource.bind(handler));
      const call = privateClient(socketPath, shutdown);
      const started = performance.now();
      const throughout = (stage: string, status: string, extra: Record<string, unknown> = {}) =>
        log({ stage, status, ...extra });
      let failures = 0;
      async function step<T>(stage: string, run: () => Promise<T>, summarize?: (result: T) => Record<string, unknown>) {
        const start = performance.now();
        try {
          if (shutdown?.aborted) throw new CheckError('service_shutdown');
          if (start - started >= 15 * 60_000) throw new CheckError('verification_time_budget');
          const before = monitor.begin();
          throughout(stage, 'running', { memory: before });
          const result = await run();
          throughout(stage, 'completed', { ms: Math.round(performance.now() - start), memory: monitor.end(), ...summarize?.(result) });
          return result;
        } catch (error) {
          failures++;
          const code = error instanceof CheckError ? error.code : 'unexpected';
          throughout(stage, ['memory_headroom', 'verification_time_budget', 'service_shutdown'].includes(code) ? 'skipped' : 'failed', {
            code, httpStatus: error instanceof CheckError ? error.status : undefined,
            ms: Math.round(performance.now() - start), memory: monitor.end(),
          });
          return null;
        }
      }
      const readStory = (story: Story) => call<Workspace>(storyPath(story));
      const open = async (story: Story) => {
        const route = storyPath(story) + '/decision';
        const input = { revision: story.revision, decision: 'approved' };
        const approved = await call<Workspace>(route, 'POST', input);
        const retry = await call<Workspace>(route, 'POST', input);
        const restored = await readStory(story);
        if (approved.story.status !== 'approved' || restored.story.status !== 'approved' ||
            retry.story.id !== story.id || retry.story.revision !== restored.story.revision) throw new CheckError('workspace_reconciliation');
        return restored.story;
      };
      const search = async (story: Story, direction = ''): Promise<Gallery> => {
        let current = await call<Workspace>(storyPath(story) + '/photos', 'POST', { direction, background: true });
        const deadline = performance.now() + photoTimeout;
        for (;;) {
          const progress = current.photoResearch;
          if (progress?.state === 'complete' && progress.feedback) return { ...current, feedback: progress.feedback };
          if (progress?.state !== 'running') throw new CheckError('photo_research_interrupted');
          if (performance.now() >= deadline) throw new CheckError('photo_research_timeout');
          await delay(config.fixture ? 35 : 1500);
          current = await readStory(story);
        }
      };
      const fetchPreview = async (workspace: Workspace, selected = false) => {
        const id = selected ? workspace.story.media.slides[0]?.id : workspace.assets.find(asset => asset.hasPreview)?.id;
        if (!id) return 0;
        return call<number>(storyPath(workspace.story) + '/assets/' + id + (selected ? '/preview' : '/thumbnail'), 'GET', undefined, 25_000, true);
      };
      async function finishPreparation(path: string, deadline: number) {
        do {
          const current = await call<Workspace>(path);
          if (!preparationActive(current.story.creative.preparation)) return current;
          await delay(config.fixture ? 35 : 1500);
        } while (performance.now() < deadline);
        throw new CheckError('preparation_timeout');
      }
      try {
        await once(server.listen(socketPath), 'listening');
        server.unref();
        await call('/healthz', 'GET', undefined, 2_000, true);
        await call('/api/session', 'POST', { password });
        const drafts = await call<{ providers: { draft: boolean } }>('/api/bootstrap');
        if (drafts.providers.draft) throw new CheckError('draft_is_enabled');
        const opened: Story[] = [];
        let openedCount = 0;
        let discoveredCount = 0;
        let batches = 0;
        for (const brief of checkedPresets) {
          const ideas = await step('discover_' + brief.presetId, () =>
            call<Story[]>(brand + '/discover', 'POST', { ...brief, direction: '' }, photoTimeout),
            ideas => ({ ideaCount: ideas.length, language: brief.language, ideas: ideas.map(({ idea }) => ({
              title: idea.title, pitch: idea.commission?.pitch?.slice(0, 250), pillar: idea.commission?.sketch?.pillar,
              era: idea.commission?.sketch?.era, visual: idea.visuals.check, cover: idea.visuals.hasPreview || false,
              source: safeSource(idea.commission?.sketch?.hingeSources[0] || idea.sources[0]?.url),
            })) }));
          if (!ideas?.length) continue;
          batches++;
          discoveredCount += ideas.length;
          const next = await step('open_' + brief.presetId, async () => {
            const inStudio = [];
            for (const story of ideas.slice(0, 2)) inStudio.push(await open(story));
            const archive = await call<Story[]>(brand + '/stories');
            if (!ideas.every(story => archive.some(saved => saved.id === story.id))) throw new CheckError('missing_archived_idea');
            const withCover = archive.find(story => story.presetId === brief.presetId && story.idea.visuals.hasPreview);
            const coverBytes = withCover ? await call<number>(storyPath(withCover) + '/cover', 'GET', undefined, 10_000, true) : 0;
            return { inStudio, archiveCount: archive.length, coverBytes };
          }, result => ({ opened: result.inStudio.length, archiveCount: result.archiveCount, coverBytes: result.coverBytes }));
          if (next?.inStudio[0]) {
            openedCount += next.inStudio.length;
            opened.push(next.inStudio[0]);
          }
        }
        const source = 'https://www.itsnicethat.com/features/ra-bear-adam-griffiths-mobile-mania-graphic-design-publication-210721';
        const evidence = 'The creator interview identifies Mobile Mania as Adam Griffiths’s archive and publication of more than 150 early phone graphics.';
        const context = { presetId: 'forgotten-pop-culture', language: 'en' };
        const researched = await step('source_quick_draft', () => call<SourceDraft>(brand + '/sourced-story/draft', 'POST',
          { ...context, input: source, excerpt: evidence, direction: 'Focus on actual graphics or views of the book.' }, 90_000),
          draft => ({ basis: draft.basis, sourced: Boolean(draft.source), visualLead: Boolean(draft.photoSource) }));
        const reference = await step('reference_quick_draft', () => call<ReferenceDraft>(brand + '/creative-reference/draft', 'POST', {
          presetId: 'brazil', input: 'The cover made me look twice because a detail was isolated before the next slide pulled back. I have no performance data.',
          direction: 'Translate the visual choice into a cover experiment for Brazil.',
        }, 90_000), draft => ({ basis: draft.basis, confidence: draft.confidence, hasObservation: Boolean(draft.observation),
          hasHypothesis: Boolean(draft.hypothesis), hasExperiment: Boolean(draft.experiment), hasMetrics: Boolean(draft.metrics) }));
        if (reference) {
          await step('reference_scoped_review', async () => {
            if (reference.metrics || !reference.observation || !reference.experiment) throw new CheckError('reference_grounding');
            const path = brand + '/creative-reference/entries';
            const saved = await call<ReferenceEntry>(path, 'POST', { ...reference, presetId: 'brazil', active: false });
            if (saved.active) throw new CheckError('reference_premature_activation');
            await call<ReferenceEntry>(path + '/' + saved.id, 'PATCH', { revision: saved.revision, active: true });
            const reread = await call<ReferenceEntry[]>(path);
            if (!reread.some(entry => entry.id === saved.id && entry.presetId === 'brazil' && entry.active)) {
              throw new CheckError('reference_scope');
            }
            return { active: true, scope: 'preset' };
          }, result => result);
        }
        const reproduction = await step('source_mobile_wallpapers', async () => {
          const idea = await call<Story>(brand + '/sourced-story', 'POST', {
            ...context, direction: '', title: 'Before Instagram, there were tiny phone wallpapers',
            subject: 'Mobile Mania by Adam Griffiths', kind: 'collection', date: '2000s graphics, collected in 2021', place: 'Manchester, United Kingdom',
            angle: researched?.angle || 'Follow the tiny graphics made for early mobile screens into the Mobile Mania publication. Use views of actual wallpapers or the book.',
            sourceTitle: 'Adam Griffiths on collecting early phone wallpapers', source, evidence,
            photoSource: 'https://unitom.co.uk/collections/all/products/mobile-mania',
          }, 20_000);
          return open(idea);
        }, () => ({ opened: 1 }));
        const galleries: Gallery[] = [];
        if (reproduction) {
          const gallery = await step('photos_mobile_wallpapers', () => search(reproduction), summarizePhotos);
          if (gallery) galleries.push(gallery);
        }
        if (opened[0]) {
          const gallery = await step('photos_sequential', () => search(opened[0]), summarizePhotos);
          if (gallery) galleries.push(gallery);
        }
        const concurrent = opened.slice(1).concat(opened[0] ? [opened[0]] : []).slice(0, 2);
        if (concurrent.length === 2) {
          const galleriesBefore = galleries.find(gallery => gallery.assets.some(asset => asset.hasPreview));
          const report = await step('photos_concurrent', async () => {
            const requests: Array<Promise<Gallery | { previewBytes: number }>> = concurrent.map(story => search(story));
            if (galleriesBefore) requests.push(fetchPreview(galleriesBefore).then(bytes => ({ previewBytes: bytes })));
            return Promise.allSettled(requests);
          }, results => ({ requests: results.map(result => result.status === 'fulfilled'
            ? 'previewBytes' in result.value ? result.value : summarizePhotos(result.value)
            : { error: result.reason instanceof CheckError ? result.reason.code : 'unexpected' }) }));
          for (const result of report || []) {
            if (result.status === 'fulfilled' && !('previewBytes' in result.value)) galleries.push(result.value);
            if (result.status === 'rejected') failures++;
          }
        }
        let candidate = galleries.slice().sort((a, b) => summarizePhotos(b).ready - summarizePhotos(a).ready)[0]?.story ?? opened[0];
        let preparationControl = false;
        if (!config.fixture && !galleries.some(gallery => gallery.assets.some(asset => asset.eligibility.status === 'ready'))) {
          const control = await step('known_rights_control', async () => {
            const source = 'https://www.metmuseum.org/art/collection/search/334065';
            const subject = 'At the Moulin Rouge: La Goulue and Her Sister';
            const idea = await call<Story>(brand + '/sourced-story', 'POST', {
              presetId: 'art-design', language: 'en', direction: '', title: 'The Moulin Rouge faces Lautrec drew like kabuki',
              subject, kind: 'artwork', date: '1892', place: 'Paris, France',
              angle: 'Use the expressions in the lithograph to show how Lautrec drew on the theatrical faces in Toshusai Sharaku’s prints.',
              sourceTitle: 'The Met collection record', source, photoSource: source,
              evidence: 'The Met identifies the two women, dates the lithograph to 1892 and links the grimaces and makeup to portraits of kabuki actors by Toshusai Sharaku.',
            }, 20_000);
            const story = await open(idea);
            const result = await call<Workspace>(storyPath(story) + '/manual-photo', 'POST', {
              source, title: subject, creator: 'Henri de Toulouse-Lautrec', note: 'The Met Open Access item record identifies the image.',
              date: '1892', exact: true,
            }, 45_000);
            return { story: result.story, ready: result.assets.filter(asset => asset.eligibility.status === 'ready').length };
          }, result => ({ title: result.story.idea.title, ready: result.ready, source: safeSource(result.story.idea.sources[0]?.url) }));
          if (control?.ready) {
            candidate = control.story;
            preparationControl = true;
          }
        }
        let prepared: { previewBytes: number; captionEdited: boolean; draftReady: boolean } | null = null;
        if (candidate) {
          prepared = await step('prepare_post', async () => {
            const path = storyPath(candidate);
            const current = await readStory(candidate);
            await call<Workspace>(path + '/prepare', 'POST', { revision: current.story.revision });
            const workspace = await finishPreparation(path, performance.now() + (config.fixture ? 12_000 : 240_000));
            const { story } = workspace;
            const caption = story.caption;
            const previewBytes = await fetchPreview(workspace, true);
            const text = caption.trimEnd();
            const edit = text ? (text.endsWith('.') ? text.slice(0, -1) + '…' : text + '.') : '';
            const saved = edit ? await call<Workspace>(path, 'PATCH', { revision: story.revision, caption: edit }) : null;
            const reread = saved ? await readStory(story) : null;
            const photos = story.media.slides.flatMap(slide => workspace.assets.find(asset => asset.id === slide.id) || []);
            const credits = prepareCaption(caption, photos.map(asset => asset.eligibility.credit), story.preset.language);
            return {
              preparation: story.creative.preparation?.steps && Object.fromEntries(
                Object.entries(story.creative.preparation.steps).map(([key, value]) => [key, value.status])),
              musicResult: story.creative.preparation?.steps.music.message,
              headline: story.idea.title, caption: caption.slice(0, 520), captionBasis: story.creative.captionBasis, preparationControl,
              captionEdited: Boolean(edit && reread?.story.caption === edit), previewBytes, selected: photos.length,
              track: story.creative.music.kind === 'track' ? story.creative.music.track.artist + ' — ' + story.creative.music.track.title : undefined,
              draftReady: Boolean(previewBytes && caption.trim() && Array.from(credits).length <= 2200 &&
                photos.length === story.media.slides.length && photos.every(asset => asset.eligibility.status === 'ready')),
            };
          }, result => result);
        }
        const another = opened.find(story => story.id !== candidate?.id);
        if (another) {
          await step('caption_' + another.presetId, () =>
            call<{ text: string; method: string; basis: string }>(storyPath(another) + '/caption', 'POST', { mode: 'draft', length: 'adaptive' }, 90_000),
            suggestion => ({ language: another.preset.language, headline: another.idea.title, caption: suggestion.text.slice(0, 520),
              method: suggestion.method, basis: suggestion.basis }));
        }
        const passed = batches >= 2 && openedCount >= 2 && galleries.length >= 2 && prepared?.captionEdited && !failures;
        const partial = discoveredCount > 0 || galleries.length > 0 || Boolean(prepared);
        const result = { status: passed ? 'completed' : partial ? 'partial' : 'failed', fixture: config.fixture,
          batches, discoveredCount, openedCount, photoRuns: galleries.length, readyPhotoRecords: galleries.reduce((sum, gallery) => sum + summarizePhotos(gallery).ready, 0),
          draftReady: prepared?.draftReady ?? false, preparationControl, failures, usage, images: imageMetrics(),
          ms: Math.round(performance.now() - started), memory: monitor.report() };
        log({ stage: 'summary', ...result });
        return result;
      } finally {
        server.closeAllConnections();
        if (server.listening) await new Promise<void>(resolve => server.close(() => resolve()));
        // A timed-out/disconnected request can still be saving partial progress.
        if (isIdle()) store.db.close();
        else {
          deferredCleanup = true;
          const timer = setInterval(() => {
            if (!isIdle()) return;
            clearInterval(timer);
            store.db.close();
            void rm(work, { recursive: true, force: true }).catch(() => log({ stage: 'cleanup', status: 'failed' }));
          }, 1000).unref();
        }
      }
    });
  } finally {
    monitor.stop();
    if (!deferredCleanup) await rm(work, { recursive: true, force: true });
  }
}
