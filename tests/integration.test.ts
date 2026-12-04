import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import sharp from 'sharp';
import { createApp } from '../server/app.ts';
import { configuration } from '../server/config.ts';
import { Store } from '../server/db.ts';
import { FixtureDrafts } from '../server/providers/fixtures.ts';
import type { BufferMedia } from '../server/providers/buffer.ts';
import type { Target } from '../server/config.ts';
import type { Story, Workspace } from '../shared/domain.ts';

class DraftSpy extends FixtureDrafts {
  creates = 0;
  observed: string[] = [];
  uploaded: Buffer[] = [];
  ambiguous = false;
  override async upload(target: Target, bytes: Buffer, name: string) {
    this.uploaded[Number(name.match(/\d+/)?.[0]) - 1] = bytes;
    return super.upload(target, bytes, name);
  }
  override async create(target: Target, text: string, media: BufferMedia[]) {
    this.creates++;
    const id = await super.create(target, text, media);
    if (this.ambiguous) throw new Error('Connection reset after create');
    return id;
  }
  override async read(id: string) {
    this.observed.push(id);
    return super.read(id);
  }
}

const brand = '/brands/mildincident';
test('migration refuses an existing unrelated SQLite database', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'mi-migration-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'unrelated.sqlite');
  const db = new DatabaseSync(path);
  db.exec('CREATE TABLE unrelated (id TEXT PRIMARY KEY);');
  db.close();
  assert.throws(() => new Store(path, false, []), /fresh MILDINCIDENT V2 database/);
  const reopened = new DatabaseSync(path);
  assert.deepEqual(reopened.prepare('SELECT name FROM sqlite_schema WHERE type = ?').all('table').map(row => row.name), ['unrelated']);
  reopened.close();
});

async function setup(t: TestContext, fixture = true) {
  const dir = await mkdtemp(join(tmpdir(), 'mildincident-test-'));
  const databasePath = join(dir, 'v2.sqlite');
  const env = {
    MI_FIXTURE_MODE: fixture ? '1' : '0', MI_STUDIO_PASSWORD: 'fixture-password-only',
    MI_SESSION_KEY: 'test-key-is-long-and-only-for-local-tests', MI_DB_PATH: databasePath, MI_SECURE_COOKIES: '0',
    MI_BRANDS_JSON: '[{"id":"mildincident","name":"MILDINCIDENT"},{"id":"separate","name":"Other brand"}]',
  };
  const config = configuration(env);
  const drafts = new DraftSpy();
  const { app, store } = createApp(config, { drafts });
  const listener = app.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const address = listener.address() as { port: number };
  t.after(async () => {
    listener.closeAllConnections();
    await new Promise<void>(resolve => listener.close(() => resolve()));
    store.db.close();
    await rm(dir, { recursive: true, force: true });
  });
  let cookie = '';
  async function call(path: string, method = 'GET', body?: unknown, headers: Record<string, string> = {}) {
    const form = body instanceof FormData;
    return fetch('http://127.0.0.1:' + address.port + '/api' + path, {
      method, headers: { cookie, 'x-mi-action': '1', ...(form ? {} : { 'content-type': 'application/json' }), ...headers },
      body: body === undefined ? undefined : form ? body : JSON.stringify(body),
    });
  }
  async function login() {
    const response = await call('/session', 'POST', { password: env.MI_STUDIO_PASSWORD });
    assert.equal(response.status, 204);
    cookie = response.headers.get('set-cookie')!.split(';')[0];
  }
  async function checked<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
    const response = await call(path, method, body);
    assert.ok(response.ok, response.status + ' ' + (response.ok ? '' : await response.text()));
    return response.json() as Promise<T>;
  }
  return { call, login, checked, store, drafts, databasePath, config };
}

test('empty store, scoped discovery, persistent editing, provenance and one approved unscheduled fixture draft', async t => {
  const { checked, login, call, store, drafts, databasePath, config } = await setup(t);
  assert.equal((await call(brand + '/stories')).status, 401);
  assert.equal((await call('/session', 'POST', { password: 'whatever' }, { 'x-mi-action': '0' })).status, 403);
  await login();
  assert.deepEqual(await checked(brand + '/stories'), []);
  for (const table of ['assets', 'publication_receipts', 'preference_events']) {
    assert.equal(store.db.prepare('SELECT count(*) AS count FROM ' + table).get()?.count, 0);
  }
  const popup = await checked<Story[]>(brand + '/discover', 'POST', { presetId: 'forgotten-pop-culture', direction: 'Analog television' });
  const brazil = await checked<Story[]>('/brands/separate/discover', 'POST', { presetId: 'brazil', direction: 'Recife' });
  assert.equal(popup[0].idea.subject, 'The Light Study tapes');
  assert.equal(brazil[0].idea.subject, 'Passagem cromática');
  assert.equal((await call('/brands/separate/stories/' + popup[0].id)).status, 404);
  const [idea, decline] = popup;
  assert.equal((await checked<Workspace>(brand + '/stories/' + decline.id + '/decision', 'POST', { decision: 'declined', revision: decline.revision })).story.status, 'declined');
  assert.equal(drafts.creates, 0);
  const path = brand + '/stories/' + idea.id;
  let workspace = await checked<Workspace>(path + '/decision', 'POST', { decision: 'approved', revision: idea.revision });
  const suggestion = await checked<{ text: string }>(path + '/caption', 'POST', {});
  assert.match(suggestion.text, /two distances/);
  assert.equal((await checked<Workspace>(path)).story.caption, '');
  assert.equal((await call(path + '/draft', 'POST', { approve: false, revision: workspace.story.revision })).status, 400);
  const noResults = await checked<Workspace & { feedback: { examined: number } }>(path + '/photos', 'POST', { direction: 'No credible photos' });
  assert.deepEqual(noResults.assets, []);
  const photos = await checked<Workspace & { feedback: { duplicates: number } }>(path + '/photos', 'POST', { direction: 'Look for another angle' });
  assert.equal(photos.feedback.duplicates, 1);
  assert.equal(photos.assets.filter(asset => asset.eligibility.status === 'ready').length, 2);
  const [first, second] = photos.assets.filter(asset => asset.eligibility.status === 'ready');
  const blocked = photos.assets.find(asset => asset.hasImage && asset.eligibility.status === 'research')!;
  const rejected = photos.assets.find(asset => asset.relevance === 'rejected')!;
  assert.equal((await call(path + '/assets/' + rejected.id + '/original')).status, 404);
  const slides = [{ id: second.id, x: 65, y: 40 }, { id: first.id, x: 32, y: 50 }];
  const manualCaption = 'The custom editorial caption.\n\nA saved revision.';
  workspace = await checked<Workspace>(path, 'PATCH', { revision: workspace.story.revision, caption: manualCaption,
    media: { frame: 'square', slides: [slides[0], { id: blocked.id, x: 50, y: 50 }] } });
  const ineligible = await call(path + '/draft', 'POST', { approve: true, revision: workspace.story.revision });
  assert.equal(ineligible.status, 422);
  assert.match((await ineligible.json()).message, /does not provide verified reuse terms/);
  assert.equal(drafts.creates, 0);
  const version = workspace.story.revision;
  workspace = await checked<Workspace>(path, 'PATCH', { revision: version, media: { frame: 'square', slides } });
  assert.equal((await call(path, 'PATCH', { revision: version, caption: 'stale update' })).status, 409);
  const preview = Buffer.from(await (await call(path + '/assets/' + second.id + '/preview?frame=square&x=65&y=40')).arrayBuffer());
  assert.equal((await sharp(preview).metadata()).width, 1080);

  const reopened = new Store(databasePath, true, config.brands);
  assert.equal(reopened.get('mildincident', idea.id).caption, manualCaption);
  assert.deepEqual(reopened.get('mildincident', idea.id).media.slides, slides);
  reopened.db.close();
  assert.throws(() => new Store(databasePath, false, config.brands), /separate database/);

  const approval = { approve: true, revision: workspace.story.revision };
  const approvals = await Promise.all([call(path + '/draft', 'POST', approval), call(path + '/draft', 'POST', approval)]);
  assert.deepEqual(approvals.map(response => response.status).sort(), [200, 409]);
  workspace = await checked<Workspace>(path);
  assert.equal(workspace.receipt?.state, 'verified');
  assert.equal(workspace.receipt?.fixture, true);
  assert.equal(drafts.creates, 1);
  assert.deepEqual(drafts.observed, [workspace.receipt?.postId]);
  assert.deepEqual(drafts.uploaded[0], preview);
  const draft = drafts.posts.get(workspace.receipt!.postId!)!;
  assert.equal(draft.channelId, 'fixture-instagram');
  assert.equal(draft.status, 'draft');
  assert.equal(draft.dueAt, null);
  assert.ok(draft.text.startsWith(manualCaption));
  assert.match(draft.text, /CC BY 4.0.*Cropped and resized/);
  assert.deepEqual(draft.assets.map(asset => asset.image?.altText), [second.title, first.title]);
  assert.equal((await call(path + '/draft', 'POST', approval)).status, 409);
  assert.equal(drafts.creates, 1);
});

test('lost create response is reconciled by a specific ID without any second mutation', async t => {
  const { checked, login, call, drafts } = await setup(t);
  drafts.ambiguous = true;
  await login();
  const [idea] = await checked<Story[]>(brand + '/discover', 'POST', { presetId: 'art-design', direction: '' });
  const path = brand + '/stories/' + idea.id;
  let workspace = await checked<Workspace>(path + '/decision', 'POST', { decision: 'approved', revision: idea.revision });
  const photos = await checked<Workspace>(path + '/photos', 'POST', { direction: '' });
  workspace = await checked<Workspace>(path, 'PATCH', { revision: workspace.story.revision, caption: 'Approved fixture', media: { frame: 'portrait', slides: [{ id: photos.assets[0].id, x: 50, y: 50 }] } });
  const approval = { approve: true, revision: workspace.story.revision };
  assert.equal((await checked<Workspace>(path + '/draft', 'POST', approval)).receipt?.state, 'unknown');
  assert.equal((await call(path + '/draft', 'POST', approval)).status, 409);
  assert.equal((await call(path + '/verify-draft', 'POST', {})).status, 422);
  const [id] = drafts.posts.keys();
  workspace = await checked<Workspace>(path + '/verify-draft', 'POST', { id });
  assert.equal(workspace.receipt?.state, 'verified');
  assert.equal(workspace.receipt?.postId, id);
  assert.equal(drafts.creates, 1);
});

test('an editorial database starts empty and missing research returns an actionable configuration error', async t => {
  const { login, call, checked } = await setup(t, false);
  await login();
  assert.deepEqual(await checked(brand + '/stories'), []);
  const response = await call(brand + '/discover', 'POST', { presetId: 'brazil', direction: '' });
  assert.equal(response.status, 503);
  assert.match((await response.json()).message, /OPENAI_API_KEY/);
  assert.deepEqual(await checked(brand + '/stories'), []);
  const story = await checked<Story>(brand + '/sourced-story', 'POST', {
    presetId: 'art-design', direction: '', title: 'Example catalogue entry', subject: 'An editor-supplied record',
    kind: 'artwork', date: '1901', place: 'Example City', angle: 'Use the composition to describe the setting.',
    sourceTitle: 'Editor source', source: 'https://collection.example.org/artwork', evidence: 'Editor-supplied catalogue notes.',
  });
  const selected = await checked<Workspace>(brand + '/stories/' + story.id + '/decision', 'POST', { decision: 'approved', revision: story.revision });
  assert.equal(selected.story.status, 'approved');
  assert.equal((await checked<{ method: string }>(brand + '/stories/' + story.id + '/caption', 'POST', {})).method, 'Source-based starting point');
});
