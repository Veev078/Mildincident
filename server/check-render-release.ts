import { execFileSync, spawnSync } from 'node:child_process';
import { armRuntimeRelease, renderRelease } from './runtime-release.ts';

// Opt in from an authenticated Git and Render deployment. The trailer must
// name the exact service. Ordinary builds, previews and other services skip it.
function verifyRenderRelease() {
  const release = renderRelease(process.env);
  if (!release) return;
  let message: string;
  try {
    message = execFileSync('git', ['show', '-s', '--format=%B', release.commit],
      { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    console.warn(JSON.stringify({ operation: 'editorial_release_check', status: 'skipped', code: 'commit_metadata_unavailable' }));
    return;
  }
  if (armRuntimeRelease(release, message)) {
    console.info(JSON.stringify({ operation: 'editorial_runtime', stage: 'release', status: 'armed', commit: release.commit }));
  }
  if (!message.split(/\r?\n/).includes('Editorial-Smoke: ' + release.service)) return;

  console.info(JSON.stringify({ operation: 'editorial_release_check', commit: release.commit, status: 'running' }));
  const result = spawnSync(process.execPath, ['--use-env-proxy', 'server/check-editorial.ts', '--live', 'all'],
    { stdio: 'inherit', timeout: 960_000 });
  if (result.status !== 0) {
    console.error(JSON.stringify({ operation: 'editorial_release_check', status: 'failed', timedOut: (result.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT' }));
    process.exitCode = 1;
  } else {
    console.info(JSON.stringify({ operation: 'editorial_release_check', status: 'passed' }));
  }
}
verifyRenderRelease();
