import { AsyncResource } from 'node:async_hooks';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, request, type RequestListener } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { preparationActive, type Preset, type PresetInput, type ResearchFeedback, type Story, type StoryFormat, type Workspace } from '../shared/domain.ts';
import type { ReferenceDraft, ReferenceEntry, SourceDraft } from '../shared/intake.ts';
import type { TasteRevision, TasteSignals } from '../shared/taste.ts';
import { createApp } from './app.ts';
import type { Configuration } from './config.ts';
import { cgroupMemory, imageMetrics } from './image-budget.ts';
import { measureOpenAI, OpenAIEditorial } from './providers/openai.ts';
import { BufferDrafts } from './providers/buffer.ts';
import { AppError } from './errors.ts';
import { prepareCaption } from './rights.ts';
import { estimatedOpenAICost, type OpenAIUsage } from './openai-usage.ts';
import type { UsageLedger } from './usage-ledger.ts';
import type { DiscoveryReport } from './providers/editorial.ts';
import { LiveEditorial } from './providers/editorial.ts';
import { imageWork, inspectImage } from './images.ts';
import { PHOTO_BYTES_MAX } from './providers/http.ts';

const MiB = 1024 * 1024;
const photoTimeout = 180_000;
const discoveryTimeout = 235_000;
const verificationBudget = { requests: 70, searchRequests: 42, inputTokens: 680_000, outputTokens: 76_000, durationMs: 15 * 60_000 };
const checkedPresets = [
  { name: 'brazil_en', presetId: 'brazil', language: 'en' },
  { name: 'brazil_pt', presetId: 'brazil', language: 'pt-BR' },
  { name: 'forgotten', presetId: 'forgotten-pop-culture', language: 'en' },
  { name: 'art_design', presetId: 'art-design', language: 'en' },
  { name: 'strange_history', presetId: 'strange-history', language: 'en' },
] as const;
const verificationPreset: PresetInput = {
  name: 'Neighborhood cinemas', niche: 'Small independent cinemas in Mexico City and the physical choices that shape the experience of going there',
  audience: 'Readers who care about local film culture and remember the ritual of going out to the movies',
  topics: ['ticketing, signs and printed programs', 'cinema projection and sound', 'neighborhood audiences'],
  exclusions: ['Hollywood trivia', 'studio release roundups', 'generic architecture tours'], geography: 'Mexico City', era: '2000 to the present',
  tone: 'Concrete and curious. Open on an object or a choice a person can picture.',
  storytelling: 'Find the actual choice someone made to change an experience in one specific cinema.',
  visual: 'Find the makers, venue photographers and local documentation. Search for a frame of the actual object or screening.',
  music: 'Local or regional recordings whose texture belongs with the imagery.', musicEra: '', language: 'en', researchLanguages: ['es', 'en'],
};
const verificationBrand = 'runtime-check';
const controlBrand = 'runtime-control';
const brandPath = (id: string) => '/api/brands/' + id;
const brand = brandPath(verificationBrand);
const storyPath = (story: Story) => brandPath(story.brandId) + '/stories/' + story.id;
type Log = (event: Record<string, unknown>) => void;
type Brief = { name: string; presetId: string; language: Preset['language']; direction?: string; format?: StoryFormat };
type Gallery = Workspace & { feedback: ResearchFeedback; brief: string };

function sampleReport() {
  const stream = 'BT /F1 12 Tf 10 180 Td (In two sample posts a visible detail became legible once the second frame showed its use. Reach and saves were unavailable.) Tj ET';
  const entries = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 700 210] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`];
  let file = '%PDF-1.7\n';
  const offsets = ['0000000000 65535 f '];
  for (const [index, value] of entries.entries()) {
    offsets.push(String(file.length).padStart(10, '0') + ' 00000 n ');
    file += `${index + 1} 0 obj\n${value}\nendobj\n`;
  }
  return Buffer.from(file + `xref\n0 ${offsets.length}\n${offsets.join('\n')}\ntrailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${file.length}\n%%EOF\n`);
}

class CheckError extends Error {
  readonly code: string;
  readonly status?: number;

  constructor(code: string, status?: number) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

type MemoryPoint = { rss: number; external: number; heap: number; arrayBuffers: number; cgroup: number | null };
function memoryPoint(): MemoryPoint {
  const { rss, external, heapUsed, arrayBuffers } = process.memoryUsage();
  return { rss, external, heap: heapUsed, arrayBuffers, cgroup: cgroupMemory('current') };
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

export function monitorMemory() {
  const baseline = memoryPoint();
  const limit = cgroupMemory('max');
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
      const cgroupPeak = cgroupMemory('peak');
      return { baseline: memoryDisplay(baseline), peak: memoryDisplay(high),
        kernelProcessPeakRssMiB: memoryMiB(process.resourceUsage().maxRSS * 1024),
        kernelCgroupPeakMiB: cgroupPeak === null ? null : memoryMiB(cgroupPeak),
        cgroupLimitMiB: limit === null ? null : memoryMiB(limit) };
    },
    stop() { clearInterval(timer); },
  };
}

export function privateClient(socketPath: string, expiresAt: number, shutdown?: AbortSignal) {
  let cookie = '';
  function call<T>(path: string, method = 'GET', body?: unknown, timeout = 15_000, binary: boolean | 'buffer' = false) {
    return new Promise<T>((resolve, reject) => {
      const remaining = Math.ceil(expiresAt - performance.now());
      if (remaining <= 0) {
        reject(new CheckError('verification_time_budget'));
        return;
      }
      const timeoutSignal = AbortSignal.timeout(Math.min(timeout, remaining));
      const req = request({ socketPath, path, method, signal: shutdown ? AbortSignal.any([timeoutSignal, shutdown]) : timeoutSignal, agent: false,
        headers: { cookie, 'x-mi-action': '1', 'content-type': Buffer.isBuffer(body) ? 'application/pdf' : 'application/json' } }, res => {
        const chunks: Buffer[] = [];
        let bytes = 0;
        let image = false;
        res.on('error', reject);
        res.on('data', (chunk: Buffer) => {
          if (bytes === 0 && binary) image = chunk.length >= 2 && chunk[0] === 0xff && chunk[1] === 0xd8;
          bytes += chunk.length;
          if (bytes > 3 * MiB) req.destroy(new CheckError('response_size'));
          else if (!binary || binary === 'buffer') chunks.push(chunk);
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
            resolve((binary === 'buffer' ? Buffer.concat(chunks, bytes) : binary ? bytes : bytes ? JSON.parse(Buffer.concat(chunks, bytes).toString()) : null) as T);
          } catch (error) {
            reject(error instanceof CheckError ? error : new CheckError('response_parse'));
          }
        });
      });
      req.on('error', error => reject(new CheckError(error.name === 'AbortError' ? 'request_timeout' : 'socket_failure')));
      req.end(body === undefined || Buffer.isBuffer(body) ? body : JSON.stringify(body));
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
  const verified = workspace.assets.filter(asset => asset.vision && ['verified', 'small'].includes(asset.fileState || ''));
  return {
    brief: workspace.brief, headline: workspace.story.idea.title,
    records: workspace.assets.length,
    exact: workspace.assets.filter(asset => asset.relevance === 'exact').length,
    exactWithImage: verified.filter(asset => asset.relevance === 'exact').length,
    contextualWithImage: verified.filter(asset => asset.relevance === 'contextual').length,
    ready: workspace.assets.filter(asset => asset.hasImage && asset.eligibility.status === 'ready').length,
    withImage: visuallyAvailable.length,
    referenceOnly: visuallyAvailable.filter(asset => asset.eligibility.status === 'research').length,
    verifiedRightsBlocked: verified.filter(asset => asset.fileState === 'verified' && asset.eligibility.status !== 'ready').length,
    uncertain: workspace.assets.filter(asset => asset.relevance === 'uncertain').length,
    rejected: workspace.assets.filter(asset => asset.relevance === 'rejected').length,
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

function summarizeIdeas(ideas: Story[]) {
  const rows = ideas.map(({ idea }) => ({
    title: idea.title, pitch: idea.commission?.pitch?.slice(0, 260), format: idea.commission?.format,
    pillar: idea.commission?.sketch?.pillar, era: idea.commission?.sketch?.era, visual: idea.visuals.check,
    cover: idea.visuals.hasPreview || false, visualLeads: [...new Set(idea.visuals.leads.map(lead => safeSource(lead.url)))].filter(Boolean).length,
    source: safeSource(idea.commission?.sketch?.hingeSources[0] || idea.sources[0]?.url),
  }));
  return { ideaCount: ideas.length, pillars: new Set(rows.map(row => row.pillar).filter(Boolean)).size,
    eras: new Set(rows.map(row => row.era).filter(Boolean)).size,
    sourceHosts: new Set(rows.map(row => row.source?.split('/')[2]).filter(Boolean)).size,
    objectOrVisualLed: rows.filter(row => row.format === 'object' || row.format === 'visual-mystery').length,
    ideas: rows };
}

export async function runRuntimeCheck(config: Configuration, log: Log, shutdown?: AbortSignal, ledger?: UsageLedger) {
  const work = await mkdtemp(join(tmpdir(), 'mi-runtime-'));
  const socketPath = join(work, 'studio.sock');
  const password = randomBytes(25).toString('hex');
  const scratch: Configuration = {
    ...config, databasePath: join(work, 'studio.sqlite'), password, sessionKey: randomBytes(40).toString('hex'),
    brands: [{ id: verificationBrand, name: 'Runtime verification' }, { id: controlBrand, name: 'Runtime control' }],
    allowBuffer: false, bufferToken: undefined, targets: new Map(),
  };
  const monitor = monitorMemory();
  let deferredCleanup = false;
  const started = performance.now();
  const deadline = started + verificationBudget.durationMs;
  try {
    const check = async (usage: OpenAIUsage) => {
      const discoveryObservations = new Map<string, { report?: DiscoveryReport; universalGuidance?: string; historySize: number }>();
      const observationKey = (brandId: string, presetId: string, language: Preset['language']) => [brandId, presetId, language].join('/');
      const { app, store, isIdle } = createApp(scratch, { observeDiscovery: (brandId, request, report) => {
        discoveryObservations.set(observationKey(brandId, request.preset.id, request.preset.language), {
          report, universalGuidance: request.taste?.directions.find(entry => entry.scope === 'universal')?.guidance.commissioning,
          historySize: request.history?.length || 0,
        });
      } });
      const handler: RequestListener = (req, res) => app(req, res);
      const server = createServer(AsyncResource.bind(handler));
      const call = privateClient(socketPath, deadline, shutdown);
      const throughout = (stage: string, status: string, extra: Record<string, unknown> = {}) =>
        log({ stage, status, ...extra });
      let failures = 0;
      async function step<T>(stage: string, run: () => Promise<T>, summarize?: (result: T) => Record<string, unknown>) {
        const start = performance.now();
        const requestsBefore = usage.requests;
        const searchesBefore = usage.searchRequests;
        const modelUsage = () => ({
          requests: usage.requests - requestsBefore, searchRequests: usage.searchRequests - searchesBefore,
        });
        try {
          if (shutdown?.aborted) throw new CheckError('service_shutdown');
          if (start >= deadline) throw new CheckError('verification_time_budget');
          const before = monitor.begin();
          throughout(stage, 'running', { memory: before });
          const result = await run();
          throughout(stage, 'completed', { ms: Math.round(performance.now() - start), memory: monitor.end(), modelUsage: modelUsage(), ...summarize?.(result) });
          return result;
        } catch (error) {
          failures++;
          const code = error instanceof CheckError || error instanceof AppError ? error.code : 'unexpected';
          throughout(stage, ['memory_headroom', 'verification_time_budget', 'service_shutdown', 'openai_smoke_budget'].includes(code) ? 'skipped' : 'failed', {
            code, httpStatus: error instanceof CheckError ? error.status : undefined,
            ms: Math.round(performance.now() - start), memory: monitor.end(), modelUsage: modelUsage(),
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
      const search = async (story: Story, brief: string): Promise<Gallery> => {
        let current = await call<Workspace>(storyPath(story) + '/photos', 'POST', { direction: '', background: true });
        const photoDeadline = Math.min(deadline, performance.now() + photoTimeout);
        for (;;) {
          const progress = current.photoResearch;
          if (progress?.state === 'complete' && progress.feedback) return { ...current, feedback: progress.feedback, brief };
          if (progress?.state !== 'running') throw new CheckError('photo_research_interrupted');
          if (performance.now() >= photoDeadline) throw new CheckError('photo_research_timeout');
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
        if (!config.fixture) await step('buffer_binding_read', async () => {
          const results = [];
          const provider = new BufferDrafts(config.bufferToken);
          for (const target of [...config.targets.values()].slice(0, 5)) {
            if (!config.bufferToken) break;
            try { await provider.check(target); results.push('verified'); }
            catch (error) { results.push(error instanceof AppError ? error.code : 'request_failed'); }
          }
          return { enabled: config.allowBuffer, hasToken: Boolean(config.bufferToken), bindings: config.targets.size, results };
        }, result => result);
        const diagnostic = new OpenAIEditorial(config.openaiKey, config.reasoningModel, config.visionModel);
        const modelAvailable = config.fixture || Boolean(await step('openai_plain', async () => {
          await diagnostic.checkAccess();
          return true;
        }));
        const searchAvailable = config.fixture || (modelAvailable && Boolean(await step('openai_search', async () => {
          await diagnostic.checkAccess(true);
          return true;
        })));
        if (!modelAvailable) await step('original_file_transport', () => imageWork.run('research', async () => {
          // Connectivity control only. The item is never used in discovery or counted as a prepared post.
          const original = new LiveEditorial(config).sources;
          const source = 'https://www.rijksmuseum.nl/en/collection/object/Design-for-a-Cake-Server--40714125105e6bf4e04b02c98071e380';
          const [record] = await original.originals(source, 'Design for a Cake Server');
          if (!record?.imageUrl) throw new CheckError('origin_missing');
          const file = await original.http.get(record.imageUrl, PHOTO_BYTES_MAX, 'image/jpeg,image/png,image/webp');
          const result = await inspectImage(file.bytes, record, true);
          return { source, width: result.width, height: result.height, license: safeSource(record.rights.license),
            item: record.title, bytesReturned: file.bytes.length, transportControl: true };
        }), result => result);
        const discoveries: Array<{
          brief: Brief; group: 'control' | 'guided'; ideas: Story[]; report?: DiscoveryReport; guidanceApplied: boolean;
        }> = [];
        let activeGuidance = '';
        let activeRevision = 0;
        async function discover(brief: Brief, group: 'control' | 'guided') {
          const brandId = group === 'control' ? controlBrand : verificationBrand;
          const { name: _name, ...input } = brief;
          const ideas = await step('discover_' + group + '_' + brief.name, () => call<Story[]>(brandPath(brandId) + '/discover', 'POST', {
            ...input, direction: input.direction || '',
          }, discoveryTimeout),
          result => ({ language: brief.language, ...summarizeIdeas(result) }));
          const observed = discoveryObservations.get(observationKey(brandId, brief.presetId, brief.language));
          const guidanceApplied = Boolean(activeGuidance && observed?.universalGuidance === activeGuidance);
          throughout('discovery_metrics', ideas?.length ? 'completed' : ideas ? 'empty' : 'failed', {
            brief: brief.name, group, language: brief.language, shortlisted: ideas?.length || 0,
            shortlistTargetMet: Boolean(observed?.report?.broad && ideas && ideas.length >= 4 && ideas.length <= 6),
            historySize: observed?.historySize, profileRevision: guidanceApplied ? activeRevision : 0,
            guidanceApplied, report: observed?.report,
          });
          discoveries.push({ brief, group, ideas: ideas || [], report: observed?.report, guidanceApplied });
          return ideas || [];
        }

        if (modelAvailable) await step('taste_learning', async () => {
          const taste = '/taste?scope=universal&presetId=brazil';
          const previous = await call<{ profile: TasteRevision; signals: TasteSignals }>(brand + taste);
          const controls = await call<{ profile: TasteRevision; signals: TasteSignals }>(brandPath(controlBrand) + taste);
          const entries = brand + '/creative-reference/entries';
          for (const [index, hypothesis] of [
            'Open on a recognizable object or action. Let an unexpected, documented physical detail carry the creative reveal.',
            'Look for a frame that makes the same detail legible, then use a wider context only if it adds something specific.',
          ].entries()) {
            await call<ReferenceEntry>(entries, 'POST', {
              source: 'Release check observation ' + index, audience: 'Contemporary culture readers', observation: hypothesis,
              hypothesis, experiment: 'Compare opening frame and factual payoff on unrelated stories.',
              confidence: 'low', observedOn: null, metrics: '', basis: 'editor note', active: true, presetId: null,
            });
          }
          const draft = await call<Omit<TasteRevision, 'savedAt'>>(brand + '/taste/draft?scope=universal&presetId=brazil', 'POST', sampleReport(), 45_000);
          const latest = await call<TasteRevision>(brand + taste, 'PUT', { ...draft, active: true });
          const reloaded = await call<{ profile: TasteRevision; signals: TasteSignals }>(brand + taste);
          const opposite = await call<{ profile: TasteRevision; signals: TasteSignals }>(brandPath(controlBrand) + taste);
          if (!reloaded.profile.active || reloaded.profile.revision !== latest.revision || latest.references.length !== 2 ||
              reloaded.profile.reports?.length !== 1 || reloaded.profile.reports[0].pages !== 1 ||
              reloaded.signals.likes !== 0 || !latest.directions.commissioning || controls.profile.revision !== opposite.profile.revision) {
            throw new CheckError('taste_not_applied');
          }
          activeGuidance = latest.directions.commissioning;
          activeRevision = latest.revision;
          return { before: previous.profile.revision, revision: activeRevision, references: latest.references.length,
            pdfReports: reloaded.profile.reports.length, controlUnchanged: true };
        }, result => result);

        const reference = modelAvailable ? await step('reference_quick_draft', () => call<ReferenceDraft>(brand + '/creative-reference/draft', 'POST', {
          presetId: 'brazil', input: 'The cover made me look twice because a detail was isolated before the next slide pulled back. I have no performance data.',
          direction: 'Translate the visual choice into a cover experiment for Brazil.',
        }, 90_000), draft => ({ basis: draft.basis, confidence: draft.confidence, hasObservation: Boolean(draft.observation),
          hasHypothesis: Boolean(draft.hypothesis), hasExperiment: Boolean(draft.experiment), hasMetrics: Boolean(draft.metrics) })) : null;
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

        const custom = config.fixture ? await step('custom_preset', () => call<Preset>(brand + '/presets', 'POST', verificationPreset),
          preset => ({ name: preset.name, topics: preset.topics.length, language: preset.language })) : null;
        const briefs: Brief[] = !modelAvailable ? [] : config.fixture ? [...checkedPresets] :
          [checkedPresets[1], checkedPresets[2], checkedPresets[3], checkedPresets[4]];
        if (custom) briefs.push({
          name: 'narrow_cinemas', presetId: custom.id, language: config.fixture ? 'pt-BR' : 'en',
          ...(config.fixture ? { format: 'object' } : {}),
          direction: 'Find a specific documented design decision, object or practice from one local audience or venue, with a verifiable creator image path.',
        });
        const opened: Array<{ story: Story; brief: string }> = [];
        let discoveredCount = 0;
        let batches = 0;
        for (const brief of briefs) {
          if (!config.fixture && usage.requests >= 43) break;
          const ideas = await discover(brief, 'guided');
          if (!ideas.length) continue;
          batches++;
          discoveredCount += ideas.length;
          const entries = await step('open_' + brief.name, async () => {
            // Discover has already ranked the ideas. Keep its order within equal visual statuses.
            const strongest = [...ideas].sort((a, b) => Number(b.idea.visuals.check === 'ready') - Number(a.idea.visuals.check === 'ready'));
            const inStudio = [];
            for (const story of strongest.slice(0, 2)) inStudio.push(await open(story));
            const archive = await call<Story[]>(brand + '/stories');
            if (!ideas.every(story => archive.some(saved => saved.id === story.id))) throw new CheckError('missing_archived_idea');
            const withCover = ideas.find(story => story.idea.visuals.hasPreview);
            const coverBytes = withCover ? await call<number>(storyPath(withCover) + '/cover', 'GET', undefined, 10_000, true) : 0;
            return { inStudio, coverBytes };
          }, result => ({ opened: result.inStudio.length, coverBytes: result.coverBytes }));
          for (const story of entries?.inStudio || []) opened.push({ story, brief: brief.name });
        }

        const galleries: Gallery[] = [];
        const firstByBrief = new Map<string, Story>();
        for (const { story, brief } of opened) if (!firstByBrief.has(brief)) firstByBrief.set(brief, story);
        const firstStories = [...firstByBrief];
        // Confirm sequential behavior before running a bounded concurrent photo workload.
        const first = firstStories.shift();
        if (first) {
          const gallery = await step('photos_sequential', () => search(first[1], first[0]), summarizePhotos);
          if (gallery) galleries.push(gallery);
        }
        for (let index = 0; index < firstStories.length; index += 2) {
          const entries = firstStories.slice(index, index + 2);
          const preview = galleries.find(gallery => gallery.assets.some(asset => asset.hasPreview));
          const results = await step('photos_concurrent', async () => {
            const pending: Array<Promise<Gallery | { previewBytes: number }>> = entries.map(([brief, story]) => search(story, brief));
            if (preview && index === 0) pending.push(fetchPreview(preview).then(bytes => ({ previewBytes: bytes })));
            return Promise.allSettled(pending);
          }, results => ({ briefs: entries.map(([brief]) => brief), requests: results.map(result => result.status === 'fulfilled'
            ? 'previewBytes' in result.value ? result.value : summarizePhotos(result.value)
            : { error: result.reason instanceof CheckError ? result.reason.code : 'unexpected' }) }));
          for (const result of results || []) {
            if (result.status === 'fulfilled' && !('previewBytes' in result.value)) galleries.push(result.value);
            if (result.status === 'rejected') failures++;
          }
        }

        const readyTerritories = () => new Set(galleries.filter(gallery => summarizePhotos(gallery).ready > 0).map(gallery => gallery.story.presetId));
        // Try a few additional genuinely discovered candidates where the first search missed, without introducing a fallback subject.
        const alternates = opened.filter(({ story }) => ![...firstByBrief.values()].some(candidate => candidate.id === story.id));
        alternates.sort((a, b) => Number(b.story.idea.visuals.check === 'ready') - Number(a.story.idea.visuals.check === 'ready'));
        for (const { story, brief } of alternates.slice(0, config.fixture ? 3 : 1)) {
          if (readyTerritories().size >= 3 || usage.requests + 14 >= verificationBudget.requests ||
              performance.now() + 60_000 >= deadline) break;
          if (readyTerritories().has(story.presetId)) continue;
          const gallery = await step('photos_alternate_' + brief, () => search(story, brief), summarizePhotos);
          if (gallery) galleries.push(gallery);
        }

        const readyGalleries: Gallery[] = [];
        const venues = new Set<string>();
        for (const gallery of galleries) {
          if (summarizePhotos(gallery).ready === 0 || venues.has(gallery.story.presetId)) continue;
          readyGalleries.push(gallery);
          venues.add(gallery.story.presetId);
        }
        const prepared: Array<{ brief: string; draftReady: boolean; completePackage: boolean; captionEdited: boolean;
          pillar?: string; era?: string }> = [];
        for (const gallery of readyGalleries.slice(0, 3)) {
          const outcome = await step('prepare_post', async () => {
            const path = storyPath(gallery.story);
            const current = await readStory(gallery.story);
            await call<Workspace>(path + '/prepare', 'POST', { revision: current.story.revision });
            const workspace = await finishPreparation(path, Math.min(deadline, performance.now() + (config.fixture ? 12_000 : 120_000)));
            const { story } = workspace;
            const caption = story.caption;
            const previewBytes = await fetchPreview(workspace, true);
            const text = caption.trimEnd();
            const edit = text ? (text.endsWith('.') ? text.slice(0, -1) + '…' : text + '.') : '';
            const saved = edit ? await call<Workspace>(path, 'PATCH', { revision: story.revision, caption: edit }) : null;
            const reread = saved ? await readStory(story) : null;
            const photos = story.media.slides.flatMap(slide => workspace.assets.find(asset => asset.id === slide.id) || []);
            const captionEdited = Boolean(edit && reread?.story.caption === edit);
            const credits = prepareCaption(caption, photos.map(asset => asset.eligibility.credit), story.preset.language);
            const draftReady = Boolean(previewBytes && caption.trim() && captionEdited && story.creative.captionBasis === 'photos' &&
              Array.from(credits).length <= 2200 && photos.length && photos.length === story.media.slides.length &&
              photos.every(asset => asset.hasImage && asset.eligibility.status === 'ready') && !workspace.receipt);
            const track = story.creative.music.kind === 'track' ? story.creative.music.track : null;
            return {
              brief: gallery.brief, preparation: story.creative.preparation?.steps && Object.fromEntries(
                Object.entries(story.creative.preparation.steps).map(([key, value]) => [key, value.status])),
              musicResult: story.creative.preparation?.steps.music.message,
              headline: story.idea.title, pillar: story.idea.commission?.sketch?.pillar, era: story.idea.commission?.sketch?.era,
              caption: caption.slice(0, 520), captionBasis: story.creative.captionBasis,
              captionEdited, previewBytes, selected: photos.length,
              selectedSources: photos.map(asset => ({ item: asset.itemSubject || asset.title, date: asset.date,
                source: safeSource(asset.source), license: safeSource(asset.rights.license), credit: asset.eligibility.credit })),
              track: track ? track.artist + ' — ' + track.title : undefined, trackSource: track?.source,
              draftReady, completePackage: Boolean(draftReady && track && (config.fixture || track.source === 'musicbrainz' || track.source === 'apple')),
            };
          }, result => result);
          if (outcome) prepared.push(outcome);
        }

        const captionChecks = opened.filter(({ brief }) => brief === 'brazil_en' || brief === 'brazil_pt');
        for (const language of ['en', 'pt-BR'] as const) {
          const candidate = captionChecks.find(({ story }) => story.preset.language === language);
          if (!candidate) continue;
          await step('caption_brazil_' + language, () =>
            call<{ text: string; method: string; basis: string }>(storyPath(candidate.story) + '/caption', 'POST', { mode: 'draft', length: 'adaptive' }, 90_000),
            suggestion => ({ language, headline: candidate.story.idea.title, caption: suggestion.text.slice(0, 520),
              method: suggestion.method, basis: suggestion.basis }));
        }
        const dynamicSource = opened.find(entry => entry.story.idea.sources.length)?.story;
        if (dynamicSource) {
          const evidence = dynamicSource.idea.sources[0];
          await step('source_quick_draft', () => call<SourceDraft>(brand + '/sourced-story/draft', 'POST', {
            presetId: dynamicSource.presetId, language: dynamicSource.preset.language,
            input: config.fixture ? dynamicSource.idea.subject : evidence.url,
            excerpt: evidence.evidence.slice(0, 500), direction: 'Retain the documented detail and identify the exact source image when available.',
          }, 90_000), draft => ({ basis: draft.basis, sourced: Boolean(draft.source), visualLead: Boolean(draft.photoSource) }));
        }

        // Output comparisons are stochastic and secondary to checking the six main briefs and their organic packages.
        const paired = [checkedPresets[config.fixture ? 0 : 1], checkedPresets[2]];
        for (const brief of paired) {
          if (!config.fixture) break;
          await discover(brief, 'control');
        }
        const learningPairs = paired.map(brief => {
          const control = discoveries.find(entry => entry.brief.name === brief.name && entry.group === 'control');
          const guided = discoveries.find(entry => entry.brief.name === brief.name && entry.group === 'guided');
          const sample = (entry: typeof control) => {
            if (!entry) return null;
            const summary = summarizeIdeas(entry.ideas);
            return { shortlist: summary.ideaCount, rawLeads: entry.report?.rawLeads,
              objectOrVisualLed: summary.objectOrVisualLed, titles: summary.ideas.map(idea => idea.title) };
          };
          return { brief: brief.name, guidanceApplied: Boolean(guided?.guidanceApplied),
            control: sample(control), guided: sample(guided) };
        });
        const learningObserved = learningPairs.every(pair => pair.guidanceApplied && pair.guided?.shortlist);
        const comparisonComplete = learningPairs.every(pair => pair.control?.shortlist && pair.guided?.shortlist);
        throughout('taste_comparison', comparisonComplete ? 'completed' : 'partial', { pairs: learningPairs, learningObserved });
        const briefResults = discoveries.filter(entry => entry.group === 'guided');
        const broadResults = briefResults.filter(entry => entry.report?.broad);
        const readyPackages = prepared.filter(item => item.draftReady).length;
        const complete = prepared.filter(item => item.completePackage);
        const packagePillars = new Set(complete.flatMap(item => item.pillar || [])).size;
        const contemporaryPackages = complete.filter(item => item.era === 'contemporary' || item.era === 'emerging').length;
        const packageBreadthMet = config.fixture || (packagePillars >= 2 && contemporaryPackages > 0);
        const requiredBriefs = config.fixture ? 6 : 4;
        const passed = batches === requiredBriefs && galleries.length >= requiredBriefs && learningObserved && complete.length >= 2 && packageBreadthMet && !failures;
        const partial = discoveredCount > 0 || galleries.length > 0 || Boolean(prepared.length);
        const galleriesMeasured = galleries.flatMap(gallery => gallery.feedback.stages || []);
        const photoTotal = (field: keyof NonNullable<ResearchFeedback['stages']>) =>
          galleriesMeasured.reduce((total, stage) => total + (stage[field] || 0), 0);
        const result = { status: passed ? 'completed' : partial ? 'partial' : 'failed', fixture: config.fixture,
          batches, discoveredCount, openedCount: opened.length, photoRuns: galleries.length, modelAvailable, searchAvailable,
          readyPhotoRecords: galleries.reduce((sum, gallery) => sum + summarizePhotos(gallery).ready, 0),
          draftReady: readyPackages > 0, readyPackages, completePackages: complete.length,
          packagePillars, contemporaryPackages, learningObserved, comparisonComplete,
          broadBatches: broadResults.length, broadShortlistTargetsMet: broadResults.filter(entry => entry.ideas.length >= 4 && entry.ideas.length <= 6).length,
          photoFunnel: galleriesMeasured.length ? { measuredRuns: galleriesMeasured.length,
            originalRecords: photoTotal('records'), downloaded: photoTotal('downloaded'), inspected: photoTotal('visionChecks'),
            exact: photoTotal('exact'), contextual: photoTotal('contextual'), undersized: photoTotal('undersized'),
            reuseBlocked: photoTotal('reuseBlocked'), catalogueMatches: photoTotal('catalogueMatches'),
            imageFailures: photoTotal('imageFailures'), pageFailures: photoTotal('pageFailures') } : null,
          discovery: briefResults.map(entry => ({ brief: entry.brief.name, shortlisted: entry.ideas.length, report: entry.report })),
          failures, usage, cost: estimatedOpenAICost(usage), budget: verificationBudget, images: imageMetrics(),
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
    };
    const providerLimits = { deadline, searchRequests: verificationBudget.searchRequests,
      inputTokens: verificationBudget.inputTokens, outputTokens: verificationBudget.outputTokens };
    return await (ledger ? ledger.run({ operation: 'verification' }, check, { maxRequests: verificationBudget.requests,
      providerLimits, outcome: result => result.status === 'completed' ? 'success' : result.status === 'partial' ? 'partial' : 'failed' })
      : measureOpenAI(verificationBudget.requests, check, providerLimits));
  } finally {
    monitor.stop();
    if (!deferredCleanup) await rm(work, { recursive: true, force: true });
  }
}
