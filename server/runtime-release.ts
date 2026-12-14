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
  const trailers = message.split(/\r?\n/);
  const visual = trailers.includes('Editorial-Fresh-Baseline: ' + release.service) ? 'fresh-baseline'
    : trailers.includes('Editorial-Studio-Production: ' + release.service) ? 'studio-production'
    : trailers.includes('Editorial-Studio-Publisher: ' + release.service) ? 'studio-publisher'
    : trailers.includes('Editorial-Studio-Board: ' + release.service) ? 'studio-board'
    : trailers.includes('Editorial-Documentary: ' + release.service) ? 'documentary'
    : trailers.includes('Editorial-Working-Drafts: ' + release.service) ? 'working-drafts'
    : trailers.includes('Editorial-Visual-Regression: ' + release.service) ? 'visual-regression'
    : trailers.includes('Editorial-Visual-Fresh: ' + release.service) ? 'visual-fresh'
    : trailers.includes('Editorial-Visual-Origin-Audit: ' + release.service) ? 'visual-origin-audit'
    : trailers.includes('Editorial-V34-Workflow: ' + release.service) ? 'v34-workflow'
    : trailers.includes('Editorial-V34-Paired: ' + release.service) ? 'v34-paired'
    : trailers.includes('Editorial-V33-Source-Audit: ' + release.service) ? 'v33-source-audit'
    : trailers.includes('Editorial-V33-Workflow: ' + release.service) ? 'v33-workflow'
    : trailers.includes('Editorial-V33-Research: ' + release.service) ? 'v33-research'
    : trailers.includes('Editorial-V32-Workflow: ' + release.service) ? 'v32-workflow'
    : trailers.includes('Editorial-V32-Sources: ' + release.service) ? 'v32-sources'
    : trailers.includes('Editorial-Organic-Global: ' + release.service) ? 'organic-global'
    : trailers.includes('Editorial-Organic: ' + release.service) ? 'organic'
    : trailers.includes('Editorial-V31: ' + release.service) ? 'v31'
    : trailers.includes('Editorial-Credits: ' + release.service) ? 'credited'
    : trailers.includes('Editorial-Publications: ' + release.service) ? 'publications'
    : trailers.includes('Editorial-Brazil: ' + release.service) ? 'brazil'
    : trailers.includes('Editorial-Originals: ' + release.service) ? 'originals'
    : trailers.includes('Editorial-Photography: ' + release.service) ? 'both' : undefined;
  const usage = trailers.includes('Editorial-Usage: ' + release.service);
  if (!visual && !usage && !trailers.includes('Editorial-Runtime: ' + release.service)) return false;
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, JSON.stringify(visual ? { ...release, visual } : usage ? { ...release, usage: true } : release), { mode: 0o600 });
  return true;
}

export function runtimeRelease(env: NodeJS.ProcessEnv, path = artifact): (NonNullable<ReturnType<typeof renderRelease>> & { usage?: true; visual?: 'both' | 'originals' | 'brazil' | 'publications' | 'credited' | 'v31' | 'organic' | 'organic-global' | 'v32-sources' | 'v32-workflow' | 'v33-research' | 'v33-workflow' | 'v33-source-audit' | 'v34-paired' | 'v34-workflow' | 'visual-origin-audit' | 'visual-regression' | 'visual-fresh' | 'working-drafts' | 'documentary' | 'studio-board' | 'studio-publisher' | 'studio-production' | 'fresh-baseline' }) | null {
  const release = renderRelease(env);
  if (!release || env.MI_RENDER_STAGING !== '1') return null;
  try {
    const contents = readFileSync(path, 'utf8');
    for (const visual of ['both', 'originals', 'brazil', 'publications', 'credited', 'v31', 'organic', 'organic-global', 'v32-sources', 'v32-workflow', 'v33-research', 'v33-workflow', 'v33-source-audit', 'v34-paired', 'v34-workflow', 'visual-origin-audit', 'visual-regression', 'visual-fresh', 'working-drafts', 'documentary', 'studio-board', 'studio-publisher', 'studio-production', 'fresh-baseline'] as const) {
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
