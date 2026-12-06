import { createApp } from './app.ts';
import { configuration } from './config.ts';
import { accessSync, constants, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { claimRuntimeRelease, runtimeRelease } from './runtime-release.ts';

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
const { app, store } = createApp(config);
const release = runtimeRelease(process.env);
let runtimeTimer: NodeJS.Timeout | undefined;
const runtimeShutdown = new AbortController();
const server = app.listen(config.port, config.host, () => {
  console.log('MILDINCIDENT ' + (config.fixture ? 'fixture workspace' : 'Studio') + ' listening on port ' + config.port);
  if (!release || config.fixture) return;
  const log = (event: Record<string, unknown>) => console.info(JSON.stringify({ operation: 'editorial_runtime', commit: release.commit, ...event }));
  if (!config.openaiKey) {
    log({ stage: 'release', status: 'skipped', code: 'openai_runtime_missing' });
    return;
  }
  runtimeTimer = setTimeout(async () => {
    try {
      if (!claimRuntimeRelease('/var/data', release.commit)) return;
      log({ stage: 'release', status: 'starting' });
      const { runRuntimeCheck } = await import('./check-runtime.ts');
      await runRuntimeCheck(config, log, runtimeShutdown.signal);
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
