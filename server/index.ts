import { createApp } from './app.ts';
import { configuration } from './config.ts';
import { accessSync, constants, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { claimRuntimeRelease, runtimeRelease } from './runtime-release.ts';
import { OpenAIEditorial } from './providers/openai.ts';
import type { OpenAIUsage } from './openai-usage.ts';
import { AppError } from './errors.ts';

process.umask(0o077);
const config = configuration();
if (process.env.MI_RENDER_STAGING === '1') {
  const mount = '/var/data';
  if (config.fixture || !config.secureCookies || config.host !== '0.0.0.0' || !resolve(config.databasePath).startsWith(mount + '/')) {
    throw new Error('Render staging requires editorial mode, secure cookies, HOST=0.0.0.0 and MI_DB_PATH below /var/data.');
  }
  if (!statSync(mount).isDirectory()) throw new Error('Attach the V2 persistent disk at /var/data before starting.');
  accessSync(mount, constants.W_OK);
}
const { app, store, usage } = createApp(config);
const release = runtimeRelease(process.env);
let runtimeTimer: NodeJS.Timeout | undefined;
const runtimeShutdown = new AbortController();
const server = app.listen(config.port, config.host, () => {
  console.log('MILDINCIDENT ' + (config.fixture ? 'fixture workspace' : 'Studio') + ' listening on port ' + config.port);
  if (!release || config.fixture) return;
  const log = (event: Record<string, unknown>) => console.info(JSON.stringify({ operation: 'editorial_runtime', commit: release.commit, ...event }));
  if (!config.openaiKey && !['originals', 'credited', 'v32-sources', 'v33-research', 'v33-workflow', 'v33-source-audit', 'v34-paired', 'visual-origin-audit', 'working-drafts'].includes(release.visual || '')) {
    log({ stage: 'release', status: 'skipped', code: 'openai_runtime_missing' });
    return;
  }
  runtimeTimer = setTimeout(async () => {
    try {
      if (!claimRuntimeRelease('/var/data', release.commit)) return;
      if (release.visual === 'studio-board' || release.visual === 'studio-publisher' || release.visual === 'studio-production' || release.visual === 'fresh-baseline') {
        if (release.visual === 'studio-production') {
          const { probeVisualLicensePolicies } = await import('./check-visual-regression.ts');
          await probeVisualLicensePolicies(config, log, runtimeShutdown.signal, true);
        }
        const { checkV32Workflow } = await import('./check-v32-workflow.ts');
        await checkV32Workflow(config, store, usage, log, runtimeShutdown.signal, release.visual);
        return;
      }
      if (release.visual === 'documentary') {
        const { checkV32Workflow } = await import('./check-v32-workflow.ts');
        await checkV32Workflow(config, store, usage, log, runtimeShutdown.signal, 'documentary');
        return;
      }
      if (release.visual === 'working-drafts') {
        const { checkWorkingDrafts } = await import('./check-working-drafts.ts');
        await checkWorkingDrafts(config, store, usage, log, runtimeShutdown.signal);
        return;
      }
      if (release.visual === 'visual-regression' || release.visual === 'visual-fresh') {
        const { checkV32Workflow } = await import('./check-v32-workflow.ts');
        if (release.visual === 'visual-fresh') {
          await checkV32Workflow(config, store, usage, log, runtimeShutdown.signal, 'v35-publisher');
          await checkV32Workflow(config, store, usage, log, runtimeShutdown.signal, 'v35-fresh');
          const { probeVisualLicensePolicies } = await import('./check-visual-regression.ts');
          await probeVisualLicensePolicies(config, log, runtimeShutdown.signal, true);
        } else {
          await checkV32Workflow(config, store, usage, log, runtimeShutdown.signal, 'v35-regression');
        }
        return;
      }
      if (release.visual === 'visual-origin-audit') {
        const { probeVisualRegression } = await import('./check-visual-regression.ts');
        await probeVisualRegression(config, store, usage, log, runtimeShutdown.signal);
        return;
      }
      if (release.visual === 'v34-workflow') {
        const { probeProviderPolicy } = await import('./check-v33.ts');
        await probeProviderPolicy(config, log, true, true);
        const { checkV32Workflow } = await import('./check-v32-workflow.ts');
        await checkV32Workflow(config, store, usage, log, runtimeShutdown.signal, 'v34');
        return;
      }
      if (release.visual === 'v34-paired') {
        const { checkVisualBenchmark } = await import('./check-visual-benchmark.ts');
        await checkVisualBenchmark(config, store, usage, log, runtimeShutdown.signal, true,
          ['documentary', 'brazilian internet', 'installation', 'fashion', 'street music', 'football culture']);
        return;
      }
      if (release.visual === 'v33-source-audit') {
        const { probeProviderPolicy } = await import('./check-v33.ts');
        const { checkVisualBenchmark } = await import('./check-visual-benchmark.ts');
        await probeProviderPolicy(config, log, true);
        await checkVisualBenchmark(config, store, usage, log, runtimeShutdown.signal, false,
          ['brazilian internet', 'installation', 'fashion', 'forgotten technology', 'brazilian everyday life']);
        return;
      }
      if (release.visual === 'v33-workflow') {
        const { probeProviderPolicy } = await import('./check-v33.ts');
        const { checkVisualBenchmark } = await import('./check-visual-benchmark.ts');
        await probeProviderPolicy(config, log);
        try { await checkVisualBenchmark(config, store, usage, log, runtimeShutdown.signal); }
        catch (error) { log({ stage: 'v33_benchmark_failed', code: error instanceof Error && 'code' in error ? error.code : 'runtime_check_failed' }); }
        if (!config.openaiKey) { log({ stage: 'v33_workflow_skipped', code: 'openai_runtime_missing' }); return; }
        const { checkV32Workflow } = await import('./check-v32-workflow.ts');
        await checkV32Workflow(config, store, usage, log, runtimeShutdown.signal, 'v33');
        return;
      }
      if (release.visual === 'v33-research') {
        const { probeVisualResearch } = await import('./check-v33.ts');
        await probeVisualResearch(config, store, usage, log);
        return;
      }
      if (release.visual === 'v32-workflow') {
        const { checkV32Workflow } = await import('./check-v32-workflow.ts');
        await checkV32Workflow(config, store, usage, log, runtimeShutdown.signal);
        return;
      }
      if (release.visual === 'v32-sources') {
        const { probeV32Sources } = await import('./check-v32.ts');
        await probeV32Sources(config, store, usage, log);
        return;
      }
      if (release.visual) {
        const { runVisualCheck } = await import('./check-visual.ts');
        if (release.visual === 'v31') {
          const budget = usage.dashboard();
          log({ stage: 'v31_budget', limits: budget.limits,
            dailyGuardedUsd: budget.daily.guardedUsd, monthlyGuardedUsd: budget.monthly.guardedUsd });
          const { checkPhotoV31 } = await import('./check-photo-v31.ts');
          try { await checkPhotoV31(config, store, usage, log); }
          catch (error) { log({ stage: 'v31_control_failed', code: error instanceof AppError ? error.code : 'runtime_check_failed' }); }
        }
        if (release.visual === 'publications' || release.visual === 'v31' || release.visual === 'organic' || release.visual === 'organic-global') {
          const publications = release.visual === 'organic-global' ? ['global'] as const : ['global', 'brasil'] as const;
          for (const publication of publications) {
            if (runtimeShutdown.signal.aborted) break;
            if (release.visual !== 'publications') {
              const budget = usage.dashboard();
              if (budget.daily.warning === 100 || budget.monthly.warning === 100) {
                log({ stage: 'organic_skipped', publication, code: 'api_spend_limit' });
                break;
              }
            }
            try { await runVisualCheck(config, store, usage, log, publication, release.visual !== 'publications'); }
            catch (error) { log({ stage: 'publication_check_failed', publication, code: error instanceof AppError ? error.code : 'runtime_check_failed' }); }
          }
        } else await runVisualCheck(config, store, usage, log, release.visual);
        return;
      }
      if (release.usage) {
        const provider = new OpenAIEditorial(config.openaiKey, config.reasoningModel, config.visionModel);
        let recorded = false;
        let measured: OpenAIUsage | undefined;
        try {
          await usage.run({ operation: 'verification' }, accounting => {
            measured = accounting;
            return provider.checkAccess();
          }, {
            maxRequests: 1, providerLimits: { deadline: performance.now() + 12_000 },
            onComplete: cost => {
              recorded = true;
              log({ ...cost, operation: 'editorial_runtime', stage: 'usage_check',
                inputTokens: measured?.inputTokens, outputTokens: measured?.outputTokens, webSearches: measured?.searchRequests });
            },
          });
        } catch (error) {
          if (!recorded) throw error;
        }
        return;
      }
      log({ stage: 'release', status: 'starting' });
      const { runRuntimeCheck } = await import('./check-runtime.ts');
      await runRuntimeCheck(config, log, runtimeShutdown.signal, usage);
    } catch {
      log({ stage: 'release', status: 'failed', code: 'runtime_check_failed' });
    }
  }, 15_000).unref();
});
server.requestTimeout = 240_000;
server.headersTimeout = 20_000;
function close() {
  clearTimeout(runtimeTimer);
  runtimeShutdown.abort();
  server.close(() => { store.db.close(); });
}
process.once('SIGTERM', close);
process.once('SIGINT', close);
