import { mkdirSync, openSync, closeSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const artifact = '.local/render-runtime.json';

export function renderRelease(env: NodeJS.ProcessEnv) {
  const { RENDER, RENDER_GIT_COMMIT: commit, RENDER_GIT_BRANCH: branch, RENDER_SERVICE_NAME: service, IS_PULL_REQUEST } = env;
  if (RENDER !== 'true' || IS_PULL_REQUEST === 'true' || branch !== 'v2/clean-room' ||
      !service || !/^[a-z0-9-]+$/.test(service) || !commit || !/^[0-9a-f]{40}$/i.test(commit)) return null;
  return { commit, service };
}

export function armRuntimeRelease(release: NonNullable<ReturnType<typeof renderRelease>>, message: string, path = artifact) {
  if (!message.split(/\r?\n/).includes('Editorial-Runtime: ' + release.service)) return false;
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, JSON.stringify(release), { mode: 0o600 });
  return true;
}

export function runtimeRelease(env: NodeJS.ProcessEnv, path = artifact) {
  const release = renderRelease(env);
  if (!release || env.MI_RENDER_STAGING !== '1') return null;
  try {
    return readFileSync(path, 'utf8') === JSON.stringify(release) ? release : null;
  } catch {
    return null;
  }
}

export function claimRuntimeRelease(mount: string, commit: string) {
  if (!/^[0-9a-f]{40}$/i.test(commit)) return false;
  try {
    closeSync(openSync(join(mount, '.mildincident-runtime-' + commit), 'wx', 0o600));
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw error;
  }
}
