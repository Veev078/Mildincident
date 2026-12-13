import { AsyncResource } from 'node:async_hooks';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { Workspace } from '../shared/domain.ts';
import { sequenceNotes, suggestedSequence } from '../shared/production.ts';
import { brazilPublication, globalPublication } from '../shared/publications.ts';
import { createApp } from './app.ts';
import { monitorMemory, privateClient } from './check-runtime.ts';
import type { Configuration } from './config.ts';
import type { Store } from './db.ts';
import { normalized } from './providers/sources.ts';
import type { UsageLedger } from './usage-ledger.ts';

const cases = [
  { name: 'football', subject: /futebol de (botao|mesa)|button football/, records: 40 },
  { name: 'baile', subject: /baile funk|bailes funk/, records: 36 },
] as const;
const footballSource = 'https://commons.wikimedia.org/wiki/File:Button_football.jpg';
const statusCode = (error: unknown) => error instanceof Error && 'status' in error ? error.status : undefined;

// Reopen the Baile layout from saved research and bound the source-directed
// football verification. The first deployed probe already verified Copo.
export async function checkWorkingDrafts(config: Configuration, original: Store, ledger: UsageLedger,
  log: (entry: Record<string, unknown>) => void, shutdown: AbortSignal) {
  const savedStories = [brazilPublication, globalPublication].flatMap(brand => original.list(brand))
    .filter(story => story.status === 'approved' && !story.trashedAt);
  const monitor = monitorMemory();
  try {
    for (const item of cases) {
      if (shutdown.aborted) break;
      const saved = savedStories.find(story => item.subject.test(normalized([story.idea.subject, story.idea.title, ...story.idea.aliases].join(' '))) &&
        original.photoResearch(story.id)?.feedback?.stages?.records === item.records);
      if (!saved) { log({ stage: 'working_draft_missing', case: item.name }); continue; }
      const dir = await mkdtemp(join(tmpdir(), 'mi-working-draft-'));
      const deadline = performance.now() + 75_000;
      let cleanup = true;
      try {
        monitor.begin();
        await ledger.run({ operation: 'verification', brandId: saved.brandId, presetId: saved.presetId }, async () => {
          const password = randomBytes(24).toString('hex');
          const { app, store, isIdle } = createApp({ ...config, databasePath: join(dir, 'studio.sqlite'), password,
            sessionKey: randomBytes(40).toString('hex'), allowBuffer: false, bufferToken: undefined, targets: new Map(), imageSearch: undefined });
          const socket = join(dir, 'studio.sock');
          const server = createServer(AsyncResource.bind(app));
          const call = privateClient(socket, deadline, shutdown);
          try {
            const [candidate] = store.addIdeas(saved.brandId, saved.preset, saved.direction,
              [{ ...saved.idea, visuals: { ...saved.idea.visuals, preview: undefined } }]);
            const path = '/api/brands/' + saved.brandId + '/stories/' + candidate.id;
            for (const asset of original.assetMetadataList(saved.id)) {
              const { id, eligibility, bytes: _bytes, checksum, perceptualHash, hasImage, hasPreview, width, height, ...evidence } = asset;
              store.addAsset(candidate.id, { evidence, checksum, perceptualHash, width, height,
                bytes: hasImage && eligibility.status === 'ready' ? original.asset(saved.id, id).bytes : null,
                preview: hasPreview ? original.assetThumbnail(saved.id, id).bytes : null });
            }
            await once(server.listen(socket), 'listening');
            await call('/api/session', 'POST', { password });
            const bootstrap = await call<{ providers: { draft: boolean } }>('/api/bootstrap');
            if (bootstrap.providers.draft) throw new Error('Draft delivery enabled during verification');
            const before = await call<Workspace>(path + '/decision', 'POST', { revision: candidate.revision, decision: 'approved' });
            const source = item.name === 'football' ? footballSource : undefined;
            const after = source ? await call<Workspace>(path + '/photos', 'POST', { direction: source, retry: true }, 60_000) : before;
            const media = suggestedSequence(after.assets, saved.media.frame, saved.idea, item.name === 'football' ? 'ready' : 'working');
            if (!media.slides.length) {
              const expected = after.assets.find(asset => asset.source === source);
              log({ stage: 'working_draft_empty', case: item.name, source, funnel: after.photoResearch?.feedback?.stages,
                subject: saved.idea.subject, aliases: saved.idea.aliases, kind: saved.idea.kind,
                verification: expected && { match: expected.relevance, evidence: expected.matchNote, rights: expected.eligibility.reason } });
              return 'partial' as const;
            }
            await call<Workspace>(path, 'PATCH', { revision: after.story.revision, media });
            const reopened = await call<Workspace>(path);
            if (JSON.stringify(reopened.story.media) !== JSON.stringify(media)) throw new Error('Working sequence did not survive reopening');
            const slides = [];
            for (const [index, slide] of media.slides.entries()) {
              const asset = reopened.assets.find(option => option.id === slide.id)!;
              const thumbnail = asset.hasPreview ? await call<number>(path + '/assets/' + asset.id + '/thumbnail', 'GET', undefined, 15_000, true) : 0;
              const permitted = asset.hasImage && asset.eligibility.status === 'ready';
              const composed = await call<Buffer>(path + '/render-slide', 'POST', { frame: media.frame, slide }, 15_000, 'buffer')
                .catch(error => { if (!permitted && statusCode(error) === 422) return null; throw error; });
              if (!permitted && composed) throw new Error('A private slide passed the export route');
              if (item.name === 'football' && asset.source === footballSource && composed) {
                const proof = join(dirname(config.databasePath), '.mildincident-v31-photo-proof');
                await mkdir(proof, { recursive: true, mode: 0o700 });
                await writeFile(join(proof, 'working-football.jpg'), composed, { mode: 0o600 });
              }
              const url = new URL(asset.source);
              slides.push({ title: asset.title, source: url.origin + url.pathname, creator: asset.creator, role: sequenceNotes(media, reopened.assets)[index]?.role,
                original: asset.originalSize || { width: asset.width, height: asset.height }, quality: asset.visualScore, match: asset.relevance,
                status: permitted ? 'ready' : thumbnail ? 'private-preview' : 'source-placeholder', license: asset.rights.license,
                thumbnail, rendered: composed?.length ?? 0, reason: asset.eligibility.reason });
            }
            const complete = item.name === 'football' ? slides.some(slide => slide.source === footballSource && slide.rendered > 0)
              : slides.some(slide => slide.status === 'private-preview' || slide.status === 'source-placeholder');
            log({ stage: 'working_draft_studio', case: item.name, record: createHash('sha256').update(saved.id).digest('hex').slice(0, 12),
              funnel: after.photoResearch?.feedback?.stages, options: reopened.assets.length,
              permittedPreviews: reopened.assets.filter(asset => asset.hasPreview && asset.eligibility.status !== 'ready').length,
              ready: reopened.assets.filter(asset => asset.eligibility.status === 'ready').length, slides, complete });
            return complete ? 'success' as const : 'partial' as const;
          } finally {
            await new Promise<void>(resolve => server.close(() => resolve()));
            for (let i = 0; !isIdle() && i < 30; i++) await delay(100);
            cleanup = isIdle();
            if (cleanup) store.db.close();
          }
        }, { maxRequests: item.name === 'football' ? 1 : 0, maxUsd: .03, providerLimits: { deadline, searchRequests: 0 }, outcome: value => value,
          onComplete: cost => log({ stage: 'working_draft_usage', case: item.name, ...cost, memory: monitor.end() }) });
      } catch (error) {
        log({ stage: 'working_draft_failed', case: item.name, code: error instanceof Error && 'code' in error ? error.code : 'studio_verification' });
      } finally { if (cleanup) await rm(dir, { recursive: true, force: true }); }
    }
  } finally { log({ stage: 'working_draft_memory', ...monitor.report() }); monitor.stop(); }
}
