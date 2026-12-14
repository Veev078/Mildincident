import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { runRuntimeCheck } from '../server/check-runtime.ts';
import { configuration } from '../server/config.ts';
import { armRuntimeRelease, claimRuntimeRelease, renderRelease, runtimeRelease } from '../server/runtime-release.ts';

const env = {
  RENDER: 'true', RENDER_GIT_COMMIT: 'a'.repeat(40), RENDER_GIT_BRANCH: 'v2/clean-room',
  RENDER_SERVICE_NAME: 'mildincident-studio', MI_RENDER_STAGING: '1',
};

test('one authorized staging commit arms the runtime check once across restarts', async t => {
  const mount = await mkdtemp(join(tmpdir(), 'mi-release-test-'));
  t.after(() => rm(mount, { recursive: true, force: true }));
  const artifact = join(mount, 'opt-in.json');
  const release = renderRelease(env)!;
  assert.equal(renderRelease({ ...env, IS_PULL_REQUEST: 'true' }), null);
  assert.equal(renderRelease({ ...env, RENDER_GIT_BRANCH: 'main' }), null);
  assert.equal(armRuntimeRelease(release, 'Editorial-Runtime: other-service', artifact), false);
  assert.equal(runtimeRelease(env, artifact), null);
  assert.equal(armRuntimeRelease(release, 'Verify release\n\nEditorial-Runtime: mildincident-studio\n', artifact), true);
  assert.equal(runtimeRelease({ ...env, MI_RENDER_STAGING: '0' }, artifact), null);
  assert.equal(runtimeRelease({ ...env, RENDER_GIT_COMMIT: 'b'.repeat(40) }, artifact), null);
  assert.equal(runtimeRelease({ ...env, RENDER_SERVICE_NAME: 'another-service' }, artifact), null);
  assert.deepEqual(runtimeRelease(env, artifact), release);
  assert.equal(armRuntimeRelease(release, 'Editorial-Usage: mildincident-studio', artifact), true);
  assert.deepEqual(runtimeRelease(env, artifact), { ...release, usage: true });
  assert.equal(armRuntimeRelease(release, 'Editorial-Brazil: mildincident-studio', artifact), true);
  assert.deepEqual(runtimeRelease(env, artifact), { ...release, visual: 'brazil' });
  assert.equal(armRuntimeRelease(release, 'Editorial-Publications: mildincident-studio', artifact), true);
  assert.deepEqual(runtimeRelease(env, artifact), { ...release, visual: 'publications' });
  assert.equal(armRuntimeRelease(release, 'Editorial-Credits: mildincident-studio', artifact), true);
  assert.deepEqual(runtimeRelease(env, artifact), { ...release, visual: 'credited' });
  assert.equal(armRuntimeRelease(release, 'Editorial-Visual-Regression: mildincident-studio', artifact), true);
  assert.deepEqual(runtimeRelease(env, artifact), { ...release, visual: 'visual-regression' });
  assert.equal(armRuntimeRelease(release, 'Editorial-Working-Drafts: mildincident-studio', artifact), true);
  assert.deepEqual(runtimeRelease(env, artifact), { ...release, visual: 'working-drafts' });
  assert.equal(armRuntimeRelease(release, 'Editorial-Documentary: mildincident-studio', artifact), true);
  assert.deepEqual(runtimeRelease(env, artifact), { ...release, visual: 'documentary' });
  assert.equal(armRuntimeRelease(release, 'Editorial-Studio-Publisher: mildincident-studio', artifact), true);
  assert.deepEqual(runtimeRelease(env, artifact), { ...release, visual: 'studio-publisher' });
  assert.equal(armRuntimeRelease(release, 'Editorial-Studio-Production: mildincident-studio', artifact), true);
  assert.deepEqual(runtimeRelease(env, artifact), { ...release, visual: 'studio-production' });
  assert.equal(armRuntimeRelease(release, 'Editorial-Fresh-Baseline: mildincident-studio', artifact), true);
  assert.deepEqual(runtimeRelease(env, artifact), { ...release, visual: 'fresh-baseline' });
  assert.equal(claimRuntimeRelease(mount, '../another-file'), false);
  assert.equal(claimRuntimeRelease(mount, release.commit), true);
  assert.equal(claimRuntimeRelease(mount, release.commit), false);
});

test('runtime check uses ordinary authenticated routes and leaves the configured workspace untouched', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'mi-runtime-fixture-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const databasePath = join(dir, 'existing.sqlite');
  const existing = 'This deliberately is not an application database';
  await writeFile(databasePath, existing);
  const config = configuration({ MI_FIXTURE_MODE: '1', MI_DB_PATH: databasePath,
    MI_STUDIO_PASSWORD: 'original-test-password', MI_SESSION_KEY: 'existing-test-key-never-passed-to-smoke-session' });
  const events: Array<Record<string, unknown>> = [];
  const result = await runRuntimeCheck(config, event => { events.push(event); });
  assert.equal(result.fixture, true);
  assert.equal(result.batches, 6);
  assert.equal(result.openedCount, 12);
  assert.equal(result.photoRuns, 6, JSON.stringify(events.filter(event => String(event.stage).startsWith('photos_') && event.status !== 'running')));
  assert.equal(result.draftReady, true);
  assert.equal(result.completePackages, 3);
  assert.equal(result.learningObserved, true);
  assert.equal(result.comparisonComplete, true);
  assert.equal(result.status, 'completed', JSON.stringify(events.filter(event => event.status === 'failed')));
  assert.equal(result.usage.requests, 0);
  assert.equal(result.cost.estimatedUsd, 0);
  assert.equal(await readFile(databasePath, 'utf8'), existing);
  assert.deepEqual(result.discovery.map(entry => entry.brief), ['brazil_en', 'brazil_pt', 'forgotten', 'art_design', 'strange_history', 'narrow_cinemas']);
  assert.ok(events.some(event => event.stage === 'photos_concurrent' && event.status === 'completed' &&
    Array.isArray(event.briefs) && event.briefs.length === 2));
  assert.equal(events.some(event => event.stage === 'reference_scoped_review' && event.scope === 'preset'), true);
  assert.equal(events.some(event => event.stage === 'prepare_post' && event.captionEdited === true), true);
  assert.equal(events.some(event => event.stage === 'buffer_binding_read'), false);
  assert.equal(events.some(event => Object.values(event).includes(config.password)), false);
});
