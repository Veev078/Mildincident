import { mkdirSync, openSync, closeSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const visualChecks = [
  ['Fresh-Baseline', 'fresh-baseline'],
  ['Studio-Production', 'studio-production'],
  ['Studio-Publisher', 'studio-publisher'],
  ['Studio-Board', 'studio-board'],
  ['Documentary', 'documentary'],
  ['Working-Drafts', 'working-drafts'],
  ['Visual-Regression', 'visual-regression'],
  ['Visual-Fresh', 'visual-fresh'],
  ['Visual-Origin-Audit', 'visual-origin-audit'],
  ['V34-Workflow', 'v34-workflow'],
  ['V34-Paired', 'v34-paired'],
  ['V33-Source-Audit', 'v33-source-audit'],
  ['V33-Workflow', 'v33-workflow'],
  ['V33-Research', 'v33-research'],
  ['V32-Workflow', 'v32-workflow'],
  ['V32-Sources', 'v32-sources'],
  ['Organic-Global', 'organic-global'],
  ['Organic', 'organic'],
  ['V31', 'v31'],
  ['Credits', 'credited'],
  ['Publications', 'publications'],
  ['Brazil', 'brazil'],
  ['Originals', 'originals'],
  ['Photography', 'both'],
] as const;

const artifact = '.local/render-runtime.json';

export function renderRelease(env: NodeJS.ProcessEnv) {
  const { RENDER, RENDER_GIT_COMMIT: commit, RENDER_GIT_BRANCH: branch, RENDER_SERVICE_NAME: service, IS_PULL_REQUEST } = env;
  if (RENDER !== 'true' || IS_PULL_REQUEST === 'true' || branch !== 'v2/clean-room' ||
      !service || !/^[a-z0-9-]+$/.test(service) || !commit || !/^[0-9a-f]{40}$/i.test(commit)) return null;
  return { commit, service };
}

export function armRuntimeRelease(release: NonNullable<ReturnType<typeof renderRelease>>, message: string, path = artifact) {
  const trailers = message.split(/\r?\n/);
  const visual = visualChecks.find(([name]) => trailers.includes('Editorial-' + name + ': ' + release.service))?.[1];
  const usage = trailers.includes('Editorial-Usage: ' + release.service);
  if (!visual && !usage && !trailers.includes('Editorial-Runtime: ' + release.service)) return false;
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, JSON.stringify(visual ? { ...release, visual } : usage ? { ...release, usage: true } : release), { mode: 0o600 });
  return true;
}

export function runtimeRelease(env: NodeJS.ProcessEnv, path = artifact): (NonNullable<ReturnType<typeof renderRelease>> & { usage?: true; visual?: typeof visualChecks[number][1] }) | null {
  const release = renderRelease(env);
  if (!release || env.MI_RENDER_STAGING !== '1') return null;
  try {
    const contents = readFileSync(path, 'utf8');
    for (const [, visual] of visualChecks) {
      const visualRelease = { ...release, visual };
      if (contents === JSON.stringify(visualRelease)) return visualRelease;
    }
    const usageRelease = { ...release, usage: true as const };
    if (contents === JSON.stringify(usageRelease)) return usageRelease;
    return contents === JSON.stringify(release) ? { ...release } : null;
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
