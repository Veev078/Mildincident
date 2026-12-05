import { execFileSync, spawnSync } from 'node:child_process';

// Opt in from an authenticated Git and Render deployment. The trailer must
// name the exact service. Ordinary builds, previews and other services skip it.
function verifyRenderRelease() {
  const { RENDER, RENDER_GIT_COMMIT, RENDER_GIT_BRANCH, RENDER_SERVICE_NAME, IS_PULL_REQUEST } = process.env;
  if (RENDER !== 'true' || IS_PULL_REQUEST === 'true' || RENDER_GIT_BRANCH !== 'v2/clean-room' ||
      !RENDER_SERVICE_NAME || !RENDER_GIT_COMMIT || !/^[0-9a-f]{40}$/i.test(RENDER_GIT_COMMIT)) return;
  let message: string;
  try {
    message = execFileSync('git', ['show', '-s', '--format=%B', RENDER_GIT_COMMIT],
      { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    console.warn(JSON.stringify({ operation: 'editorial_release_check', status: 'skipped', code: 'commit_metadata_unavailable' }));
    return;
  }
  if (!message.split(/\r?\n/).includes('Editorial-Smoke: ' + RENDER_SERVICE_NAME)) return;

  console.info(JSON.stringify({ operation: 'editorial_release_check', commit: RENDER_GIT_COMMIT, status: 'running' }));
  const result = spawnSync(process.execPath, ['--use-env-proxy', 'server/check-editorial.ts', '--live', 'all'],
    { stdio: 'inherit', timeout: 720_000 });
  if (result.status !== 0) {
    console.error(JSON.stringify({ operation: 'editorial_release_check', status: 'failed', timedOut: (result.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT' }));
    process.exitCode = 1;
  } else {
    console.info(JSON.stringify({ operation: 'editorial_release_check', status: 'passed' }));
  }
}
verifyRenderRelease();
