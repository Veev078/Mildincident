import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { DatabaseSync } from 'node:sqlite';
import sharp from 'sharp';
import { createApp } from '../server/app.ts';
import { configuration, presets, previousPresets } from '../server/config.ts';
import { Store } from '../server/db.ts';
import { FixtureDrafts, FixtureEditorial, fixtureIdeas, fixturePhoto } from '../server/providers/fixtures.ts';
import { inspectImage, thumbnail } from '../server/images.ts';
import { AppError } from '../server/errors.ts';
import { imageRights, prepareCaption } from '../server/rights.ts';
import type { PhotoRunOptions } from '../server/providers/types.ts';
import type { BufferMedia } from '../server/providers/buffer.ts';
import type { Target } from '../server/config.ts';
import { preparationActive, type CaptionOptions, type PhotoEvidence, type Preset, type Story, type Workspace } from '../shared/domain.ts';
import { musicCarouselKey, suggestedSequence } from '../shared/production.ts';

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

async function setup(t: TestContext, fixture = true, editorial?: FixtureEditorial) {
  const dir = await mkdtemp(join(tmpdir(), 'mildincident-test-'));
  const databasePath = join(dir, 'v2.sqlite');
  const env = {
    MI_FIXTURE_MODE: fixture ? '1' : '0', MI_STUDIO_PASSWORD: 'fixture-password-only',
    MI_SESSION_KEY: 'test-key-is-long-and-only-for-local-tests', MI_DB_PATH: databasePath, MI_SECURE_COOKIES: '0',
    MI_BRANDS_JSON: '[{"id":"mildincident","name":"MILDINCIDENT"},{"id":"separate","name":"Other brand"}]',
  };
  const config = configuration(env);
  const drafts = new DraftSpy();
  const { app, store } = createApp(config, { drafts, editorial });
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

test('Studio approval replays a saved decision without reapplying it or accepting stale changes', async t => {
  const { call, login, checked, store } = await setup(t);
  await login();
  const [idea] = await checked<Story[]>(brand + '/discover', 'POST', { presetId: 'forgotten-pop-culture', direction: 'Analog television' });
  const path = brand + '/stories/' + idea.id;
  const approve = { decision: 'approved', revision: idea.revision };
  const changed = await checked<Workspace>(path, 'PATCH', { revision: idea.revision, title: 'Edited before choosing' });
  assert.equal((await call(path + '/decision', 'POST', approve)).status, 409);
  assert.equal((await checked<Workspace>(path)).story.status, 'candidate');

  const selection = { ...approve, revision: changed.story.revision };
  const [first, replay] = await Promise.all([
    checked<Workspace>(path + '/decision', 'POST', selection),
    checked<Workspace>(path + '/decision', 'POST', selection),
  ]);
  assert.equal(first.story.status, 'approved');
  assert.equal(first.story.revision, replay.story.revision);
  const edited = await checked<Workspace>(path, 'PATCH', { revision: first.story.revision, caption: 'Keep this saved caption.' });
  const reopened = await checked<Workspace>(path + '/decision', 'POST', selection);
  assert.deepEqual(reopened.story, edited.story);
  assert.equal((await call(path + '/decision', 'POST', { decision: 'declined', revision: edited.story.revision })).status, 409);
  assert.equal(store.db.prepare("SELECT count(*) AS total FROM preference_events WHERE story_id=? AND event='approve'").get(idea.id)?.total, 1);
  assert.equal((await call('/brands/separate/stories/' + idea.id + '/decision', 'POST', selection)).status, 404);
});

test('background photo research saves results incrementally and recovers an interrupted workspace without duplicates', async t => {
  const release = Promise.withResolvers<void>();
  const saved = Promise.withResolvers<void>();
  const image = await sharp({ create: { width: 800, height: 750, channels: 3, background: '#6b573c' } }).png().toBuffer();
  class InterruptibleEditorial extends FixtureEditorial {
    override async photos(story: Story, direction: string, example?: PhotoEvidence, options?: PhotoRunOptions) {
      if (direction !== 'interrupt') return super.photos(story, direction, example);
      options?.onProgress?.(0, 2);
      options?.onAsset?.(await inspectImage(image, fixturePhoto(story.idea, 0)));
      options?.onProgress?.(1, 2);
      saved.resolve();
      await release.promise;
      throw new AppError(503, 'source_unavailable', 'Original lookup interrupted.');
    }
  }
  const { call, login, checked, store } = await setup(t, true, new InterruptibleEditorial());
  t.after(() => release.resolve());
  await login();
  const [idea] = await checked<Story[]>(brand + '/discover', 'POST', { presetId: 'art-design', direction: '' });
  const path = brand + '/stories/' + idea.id;
  await checked(path + '/decision', 'POST', { decision: 'approved', revision: idea.revision });
  const start = await call(path + '/photos', 'POST', { direction: 'interrupt', background: true });
  assert.equal(start.status, 202);
  assert.equal((await start.json()).photoResearch.state, 'running');
  await saved.promise;
  const partial = await checked<Workspace>(path);
  assert.equal(partial.photoResearch?.completed, 1);
  assert.equal(partial.assets.length, 1);
  assert.equal(partial.assets[0].eligibility.status, 'ready');
  assert.equal((await call(path + '/photos', 'POST', { direction: 'interrupt', background: true })).status, 202);
  release.resolve();
  let interrupted = await checked<Workspace>(path);
  for (let attempt = 0; attempt < 30 && interrupted.photoResearch?.state === 'running'; attempt++) {
    await setTimeout(10);
    interrupted = await checked<Workspace>(path);
  }
  assert.equal(interrupted.photoResearch?.state, 'interrupted');
  assert.equal(interrupted.assets[0].id, partial.assets[0].id);
  store.savePhotoResearch(idea.id, { state: 'running', completed: 1, total: 2, message: 'An operation from before restart' });
  const reopened = await checked<Workspace>(path);
  assert.equal(reopened.photoResearch?.state, 'interrupted');
  assert.equal(reopened.assets.length, 1);
});

test('a working carousel persists permitted thumbnails and verified source placeholders while export stays blocked', async t => {
  const { call, checked, login, store, drafts } = await setup(t);
  await login();
  const [candidate] = await checked<Story[]>(brand + '/discover', 'POST', { presetId: 'art-design', direction: '' });
  const path = brand + '/stories/' + candidate.id;
  const opened = await checked<Workspace>(path + '/decision', 'POST', { decision: 'approved', revision: candidate.revision });
  const original = await sharp({ create: { width: 1200, height: 850, channels: 3, background: '#ac702f' } }).jpeg().toBuffer();
  const lead = { ...fixturePhoto(candidate.idea, 0), vision: true, fileState: 'verified' as const };
  lead.rights = { ...lead.rights, license: 'https://creativecommons.org/licenses/by-sa/4.0/' };
  const inspected = await inspectImage(original, lead);
  const preview = await thumbnail(original);
  const photo = store.addAsset(candidate.id, { ...inspected, bytes: null, preview })!;
  const source = { ...fixturePhoto(candidate.idea, 1), vision: true, relevance: 'contextual' as const, fileState: 'verified' as const };
  source.rights = { ...source.rights, kind: 'lead', statement: '', license: '' };
  const placeholder = store.addAsset(candidate.id, { ...inspected, evidence: source, bytes: null })!;
  const rejected = store.addAsset(candidate.id, { ...inspected, bytes: null, evidence: {
    ...source, imageUrl: source.imageUrl + '?other=1', relevance: 'rejected', visualScore: 10,
  } })!;
  const options = (await checked<Workspace>(path)).assets;
  assert.equal(suggestedSequence(options, 'portrait', candidate.idea).slides.length, 0);
  const recommended = suggestedSequence(options, 'portrait', candidate.idea, 'working');
  assert.deepEqual(recommended.slides.map(slide => slide.id), [photo.id]);
  const working = { ...recommended, slides: [...recommended.slides, { id: placeholder.id, x: 50, y: 50, fit: 'contain' as const }] };
  const edited = await checked<Workspace>(path, 'PATCH', { revision: opened.story.revision, media: working, caption: 'My draft caption.' });
  assert.deepEqual((await checked<Workspace>(path)).story.media, working);
  const mediaPath = (id: string, size: string) => path + '/assets/' + id + '/' + size;
  const thumbnailResponse = await call(mediaPath(photo.id, 'thumbnail'));
  assert.equal(thumbnailResponse.status, 200);
  assert.equal((await sharp(Buffer.from(await thumbnailResponse.arrayBuffer())).metadata()).width, 384);
  for (const size of ['original', 'preview']) assert.equal((await call(mediaPath(photo.id, size))).status, 404);
  assert.equal((await call(mediaPath(placeholder.id, 'thumbnail'))).status, 404);
  assert.equal((await call(path + '/render-slide', 'POST', { frame: 'portrait', slide: working.slides[0] })).status, 422);
  assert.equal((await call(path + '/draft', 'POST', { approve: true, revision: edited.story.revision })).status, 422);
  assert.equal((await call(path, 'PATCH', { revision: edited.story.revision,
    media: { frame: 'portrait', slides: [{ id: rejected.id, x: 50, y: 50 }] } })).status, 400);
  assert.equal(drafts.creates, 0);
  assert.equal(drafts.uploaded.length, 0);
});

test('explicit preparation retry searches after a completed zero-yield run and keeps caption, music and layout', async t => {
  let attempts = 0;
  const bytes = await sharp({ create: { width: 900, height: 750, channels: 3, background: '#286048' } }).jpeg().toBuffer();
  class RetryEditorial extends FixtureEditorial {
    override async photos(story: Story) {
      const assets = ++attempts === 1 ? [] : [await inspectImage(bytes, { ...fixturePhoto(story.idea, 0), fileState: 'verified', vision: true })];
      return { assets, feedback: { queries: [], examined: 1, duplicates: 0, unavailable: [] } };
    }
  }
  const provider = new RetryEditorial();
  const writing = t.mock.method(provider, 'write');
  const music = t.mock.method(provider, 'soundtrack');
  const { checked, login } = await setup(t, true, provider);
  await login();
  const [, candidate] = await checked<Story[]>(brand + '/discover', 'POST', { presetId: 'art-design', direction: '' });
  const path = brand + '/stories/' + candidate.id;
  await checked<Workspace>(path + '/decision', 'POST', { decision: 'approved', revision: candidate.revision });
  const empty = await checked<Workspace>(path + '/photos', 'POST', { direction: '' });
  assert.equal(empty.photoResearch?.state, 'complete');
  assert.equal(empty.photoResearch?.engine, 8);
  const edited = await checked<Workspace>(path, 'PATCH', { revision: empty.story.revision, caption: 'Keep this draft text.' });
  const selected = await checked<Workspace>(path + '/music', 'PUT', { revision: edited.story.revision, kind: 'none' });
  let current = await checked<Workspace>(path + '/prepare', 'POST', { revision: selected.story.revision, retryPhotos: true });
  for (let i = 0; i < 80 && preparationActive(current.story.creative.preparation); i++) {
    await setTimeout(50);
    current = await checked<Workspace>(path);
  }
  assert.equal(attempts, 2);
  assert.equal(current.story.creative.preparation?.steps.photos.status, 'ready');
  assert.equal(current.story.caption, 'Keep this draft text.');
  assert.deepEqual(current.story.creative.music, selected.story.creative.music);
  const editedFrame = { ...current.story.media, slides: current.story.media.slides.map(slide => ({ ...slide, x: 38 })) };
  current = await checked<Workspace>(path, 'PATCH', { revision: current.story.revision, media: editedFrame });
  current = await checked<Workspace>(path + '/prepare', 'POST', { revision: current.story.revision, retryPhotos: true });
  for (let i = 0; i < 80 && preparationActive(current.story.creative.preparation); i++) {
    await setTimeout(50);
    current = await checked<Workspace>(path);
  }
  assert.equal(attempts, 3);
  assert.deepEqual(current.story.media, editedFrame);
  assert.equal(writing.mock.calls.length, 0);
  assert.equal(music.mock.calls.length, 0);
});

test('preparing with a permitted research preview saves a working carousel without enabling export', async t => {
  const original = await sharp({ create: { width: 1200, height: 850, channels: 3, background: '#9e593c' } }).jpeg().toBuffer();
  const preview = await thumbnail(original);
  class ResearchEditorial extends FixtureEditorial {
    override async photos(story: Story) {
      const lead = { ...fixturePhoto(story.idea, 0), vision: true, fileState: 'verified' as const };
      lead.rights = { ...lead.rights, license: 'https://creativecommons.org/licenses/by-nd/4.0/' };
      const inspected = await inspectImage(original, lead);
      return { assets: [{ ...inspected, bytes: null, preview }], feedback: { queries: [], examined: 1, duplicates: 0, unavailable: [] } };
    }
  }
  const { checked, call, login } = await setup(t, true, new ResearchEditorial());
  await login();
  const [candidate] = await checked<Story[]>(brand + '/discover', 'POST', { presetId: 'art-design', direction: '' });
  const path = brand + '/stories/' + candidate.id;
  const approved = await checked<Workspace>(path + '/decision', 'POST', { decision: 'approved', revision: candidate.revision });
  let current = await checked<Workspace>(path + '/prepare', 'POST', { revision: approved.story.revision, retryPhotos: true });
  for (let i = 0; i < 80 && preparationActive(current.story.creative.preparation); i++) {
    await setTimeout(50);
    current = await checked<Workspace>(path);
  }
  assert.match(current.story.creative.preparation?.steps.photos.message || '', /working carousel is saved/);
  const [slide] = current.story.media.slides;
  assert.equal(slide.fit, 'contain');
  assert.equal((await call(path + '/assets/' + slide.id + '/thumbnail')).status, 200);
  assert.equal((await call(path + '/render-slide', 'POST', { frame: 'portrait', slide })).status, 422);
  assert.equal((await call(path + '/draft', 'POST', { approve: true, revision: current.story.revision })).status, 422);
});

test('creator-owned local uploads are ready with credit and private thumbnails without an original URL', async t => {
  const { call, login, checked } = await setup(t);
  await login();
  const [idea] = await checked<Story[]>(brand + '/discover', 'POST', { presetId: 'art-design', direction: '' });
  const path = brand + '/stories/' + idea.id;
  await checked(path + '/decision', 'POST', { decision: 'approved', revision: idea.revision });
  const bytes = await sharp({ create: { width: 800, height: 700, channels: 3, background: '#402e19' } }).png().toBuffer();
  const form = new FormData();
  form.set('file', new Blob([new Uint8Array(bytes)], { type: 'image/png' }), 'original.png');
  form.set('metadata', JSON.stringify({ title: 'Local original', creator: 'Test Creator', note: '', date: '', exact: true, owned: true }));
  const workspace = await checked<Workspace>(path + '/manual-photo', 'POST', form);
  const [asset] = workspace.assets;
  assert.equal(asset.eligibility.status, 'ready');
  assert.match(asset.eligibility.credit, /Test Creator/);
  assert.equal(asset.imageUrl, null);
  const preview = await call(path + `/assets/${asset.id}/thumbnail`);
  assert.equal(preview.status, 200);
  assert.equal((await sharp(Buffer.from(await preview.arrayBuffer())).metadata()).width, 384);
});

test('Archive reuses an existing verified Studio thumbnail and scopes it to the story brand', async t => {
  const { call, login, checked, store } = await setup(t);
  await login();
  const [withCover, idea] = await checked<Story[]>(brand + '/discover', 'POST', { presetId: 'art-design', direction: '' });
  assert.ok(withCover.idea.visuals.hasPreview);
  assert.equal((await call(brand + '/stories/' + withCover.id + '/cover')).status, 200);
  const path = brand + '/stories/' + idea.id;
  assert.equal((await call(path + '/cover')).status, 404);
  await checked<Workspace>(path + '/decision', 'POST', { decision: 'approved', revision: idea.revision });
  const workspace = await checked<Workspace>(path + '/photos', 'POST', { direction: '' });
  const photo = workspace.assets.find(asset => asset.eligibility.status === 'ready')!;
  const stored = store.db.prepare('SELECT preview FROM assets WHERE id=?').get(photo.id)?.preview;
  assert.ok(stored instanceof Uint8Array);
  assert.ok(workspace.story.idea.visuals.hasPreview);
  const listed = (await checked<Story[]>(brand + '/stories')).find(story => story.id === idea.id);
  assert.ok(listed?.idea.visuals.hasPreview);
  assert.equal(listed?.idea.visuals.preview, undefined);
  const response = await call(path + '/cover');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') || '', /^image\/jpeg/);
  const preview = await sharp(Buffer.from(await response.arrayBuffer())).metadata();
  assert.ok(preview.width < photo.width);
  assert.equal((await call('/brands/separate/stories/' + idea.id + '/cover')).status, 404);
  store.db.prepare("UPDATE assets SET evidence=json_set(evidence, '$.rights.flags', json_array('License withdrawn')) WHERE story_id=?").run(idea.id);
  assert.equal((await checked<Workspace>(path)).story.idea.visuals.hasPreview, undefined);
  assert.equal((await call(path + '/cover')).status, 404);
});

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

test('Sprint 1 workspace migrates in place with the original brief and caption intact', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'mi-editorial-migration-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'sprint-1.sqlite');
  const db = new DatabaseSync(path);
  db.exec(await readFile(new URL('../server/migrations/001-initial.sql', import.meta.url), 'utf8'));
  db.exec("PRAGMA application_id = 1296651826; PRAGMA user_version = 1; INSERT INTO workspace_meta VALUES ('mode','editorial'); INSERT INTO brands VALUES ('mildincident','MILDINCIDENT');");
  const preset = (await import('../server/config.ts')).presets[1];
  const idea = fixtureIdeas(preset, '', [])[0];
  db.prepare('INSERT INTO stories (id,brand_id,preset_id,direction,identity,status,idea,caption,media,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
    .run('previous-story', 'mildincident', 'brazil', 'Recife archives', 'original', 'approved', JSON.stringify(idea),
      'An existing editorial caption.', JSON.stringify({ frame: 'portrait', slides: [] }), '2026-11-01', '2026-11-01');
  db.close();
  const store = new Store(path, false, [{ id: 'mildincident', name: 'MILDINCIDENT' }]);
  t.after(() => store.db.close());
  const current = store.get('mildincident', 'previous-story');
  assert.equal(current.caption, 'An existing editorial caption.');
  assert.equal(current.preset.tone, 'culturally curious, specific, stylish');
  assert.deepEqual(current.creative.music, { kind: 'open' });
  assert.equal(store.presets('mildincident').length, 4);
});

test('presets create, duplicate, scope and snapshot independently of writing and research languages', async t => {
  const { checked, login, call } = await setup(t);
  await login();
  const presetsPath = brand + '/presets';
  const presets = await checked<Preset[]>(presetsPath);
  assert.deepEqual(presets.map(preset => preset.name), ['Forgotten Pop Culture', 'Brazil', 'Strange History', 'Art & Design']);
  const brazil = presets[1];
  const { id: _id, revision, ...profile } = brazil;
  const created = await checked<Preset>(presetsPath, 'POST', { ...profile, name: 'Recife scene notes' });
  const duplicate = await checked<Preset>(presetsPath + '/' + brazil.id + '/duplicate', 'POST', { name: 'Brazilian visual culture' });
  assert.notEqual(created.id, duplicate.id);
  assert.deepEqual(duplicate.researchLanguages, ['pt-BR']);
  assert.equal((await call('/brands/separate/presets/' + created.id + '/duplicate', 'POST', {})).status, 404);
  const [english] = await checked<Story[]>(brand + '/discover', 'POST', { presetId: brazil.id, direction: 'Recife archives', language: 'en' });
  const [portuguese] = await checked<Story[]>(brand + '/discover', 'POST', { presetId: duplicate.id, direction: 'cinemas de rua', language: 'pt-BR' });
  assert.notEqual(english.idea.subject, portuguese.idea.subject);
  assert.match(english.idea.sources[0].title, /Catálogo/);
  assert.match(portuguese.idea.angle, /fictício/);
  assert.equal(portuguese.preset.language, 'pt-BR');
  assert.deepEqual(portuguese.preset.researchLanguages, ['pt-BR']);
  assert.equal((await checked<Preset[]>(presetsPath)).find(item => item.id === duplicate.id)?.language, 'en');
  await checked<Preset>(presetsPath + '/brazil', 'PUT', { revision, profile: { ...profile, tone: 'Newer voice' } });
  assert.equal((await call(presetsPath + '/brazil', 'PUT', { revision, profile })).status, 409);
  const storyPath = brand + '/stories/' + english.id;
  const saved = await checked<Workspace>(storyPath, 'PATCH', { revision: english.revision, savedForLater: true });
  assert.equal(saved.story.creative.savedForLater, true);
  assert.equal(saved.story.preset.tone, profile.tone);
  assert.equal(saved.story.direction, 'Recife archives');
  const skipped = await checked<Workspace>(storyPath + '/decision', 'POST', { revision: saved.story.revision, decision: 'declined', reason: 'Too close to another issue' });
  assert.equal(skipped.story.creative.skipReason, 'Too close to another issue');
  assert.equal(skipped.story.creative.savedForLater, false);
});

class InterruptedSoundtrack extends FixtureEditorial {
  fail = true;
  readonly writing = Promise.withResolvers<void>();
  readonly finish = Promise.withResolvers<void>();
  override async write(story: Story, preset: Preset, options: CaptionOptions) {
    this.writing.resolve();
    await this.finish.promise;
    return super.write(story, preset, options);
  }
  override async soundtrack(...args: Parameters<FixtureEditorial['soundtrack']>) {
    if (this.fail) throw new Error('Temporary catalogue failure');
    return super.soundtrack(...args);
  }
}

test('preparation retains finished work and concurrent edits, and music can be retried without a second approval', async t => {
  const provider = new InterruptedSoundtrack();
  const { checked, login, call, drafts, store } = await setup(t, true, provider);
  await login();
  const [idea] = await checked<Story[]>(brand + '/discover', 'POST', { presetId: 'brazil', direction: 'Cinema de bairro', language: 'pt-BR' });
  const path = brand + '/stories/' + idea.id;
  const approved = await checked<Workspace>(path + '/decision', 'POST', { revision: idea.revision, decision: 'approved' });
  const initial = await checked<Workspace>(path + '/prepare', 'POST', { revision: approved.story.revision });
  assert.ok(preparationActive(initial.story.creative.preparation));
  await provider.writing.promise;
  const ready = await checked<Workspace>(path);
  assert.equal(ready.story.media.slides.length, 2);
  const manual = 'A geografia muda quando a câmera chega perto.';
  const edited = await checked<Workspace>(path, 'PATCH', { revision: ready.story.revision, caption: manual });
  assert.equal((await call(path + '/draft', 'POST', { approve: true, revision: edited.story.revision })).status, 409);
  provider.finish.resolve();
  let result = await checked<Workspace>(path);
  for (let attempt = 0; preparationActive(result.story.creative.preparation) && attempt < 50; attempt++) {
    await setTimeout(25);
    result = await checked<Workspace>(path);
  }
  assert.equal(result.story.creative.preparation?.steps.photos.status, 'ready');
  assert.equal(result.story.creative.preparation?.steps.caption.status, 'kept');
  assert.equal(result.story.creative.preparation?.steps.music.status, 'failed');
  assert.equal(result.story.caption, manual);
  assert.equal(drafts.creates, 0);
  provider.fail = false;

  result = await checked<Workspace>(path + '/music/suggestions', 'POST', { direction: 'Percussão sutil' });
  assert.equal(result.story.creative.tracks.length, 5);
  assert.equal(result.story.creative.musicForCarousel, musicCarouselKey(result.story.media));
  const track = result.story.creative.tracks[0];
  result = await checked<Workspace>(path + '/music', 'PUT', { kind: 'suggestion', id: track.id, note: 'Começar pelo trecho instrumental.', revision: result.story.revision });
  result = await checked<Workspace>(path, 'PATCH', { revision: result.story.revision,
    media: { ...result.story.media, slides: [...result.story.media.slides].reverse() } });
  assert.notEqual(result.story.creative.musicForCarousel, musicCarouselKey(result.story.media));
  result = await checked<Workspace>(path + '/music/suggestions', 'POST', { direction: 'Texturas menos densas' });
  assert.equal(result.story.creative.musicForCarousel, musicCarouselKey(result.story.media));
  assert.equal(result.story.creative.music.kind, 'track');
  if (result.story.creative.music.kind === 'track') {
    assert.equal(result.story.creative.music.track.title, track.title);
    assert.equal(result.story.creative.music.note, 'Começar pelo trecho instrumental.');
  }
  result = await checked<Workspace>(path + '/draft', 'POST', { approve: true, revision: result.story.revision });
  assert.equal(result.receipt?.state, 'verified');
  assert.equal(drafts.creates, 1);
  assert.equal(store.attempt(idea.id)?.snapshot.music?.kind, 'track');
  assert.equal(drafts.posts.get(result.receipt!.postId!)?.text.includes(track.title), false);
});

test('an explicit no-music choice and manual track replacement have truthful durable states', async t => {
  const { checked, login, call } = await setup(t);
  await login();
  const [idea] = await checked<Story[]>(brand + '/discover', 'POST', { presetId: 'art-design', direction: 'Installation archive' });
  const path = brand + '/stories/' + idea.id;
  let result = await checked<Workspace>(path + '/decision', 'POST', { revision: idea.revision, decision: 'approved' });
  result = await checked<Workspace>(path + '/music', 'PUT', { kind: 'manual', title: 'An editor entry', artist: 'Example Artist',
    url: 'https://music.example.org/track', note: 'Search the instrumental version', revision: result.story.revision });
  assert.equal(result.story.creative.music.kind, 'track');
  if (result.story.creative.music.kind === 'track') assert.equal(result.story.creative.music.track.source, 'editor');
  assert.equal((await call(path + '/music/verify', 'POST', { revision: result.story.revision })).status, 422);
  result = await checked<Workspace>(path + '/music', 'PUT', { kind: 'none', revision: result.story.revision });
  assert.deepEqual((await checked<Workspace>(path)).story.creative.music, { kind: 'none' });
});


test('optional music in progress never holds an otherwise eligible photo draft', async t => {
  const started = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  class SlowMusic extends FixtureEditorial {
    override async soundtrack(...args: Parameters<FixtureEditorial['soundtrack']>) {
      started.resolve();
      await finish.promise;
      return super.soundtrack(...args);
    }
  }
  const { checked, login, drafts } = await setup(t, true, new SlowMusic());
  await login();
  const [idea] = await checked<Story[]>(brand + '/discover', 'POST', { presetId: 'art-design', direction: '' });
  const path = brand + '/stories/' + idea.id;
  const workspace = await checked<Workspace>(path + '/decision', 'POST', { revision: idea.revision, decision: 'approved' });
  await checked<Workspace>(path + '/prepare', 'POST', { revision: workspace.story.revision });
  await started.promise;
  const ready = await checked<Workspace>(path);
  assert.equal(ready.story.creative.preparation?.steps.music.status, 'running');
  try {
    const sent = await checked<Workspace>(path + '/draft', 'POST', { approve: true, revision: ready.story.revision });
    assert.equal(sent.receipt?.state, 'verified');
    assert.equal(sent.story.creative.preparation?.steps.music.status, 'kept');
    assert.equal(sent.story.creative.music.kind, 'open');
  } finally {
    finish.resolve();
  }
  await setTimeout(25);
  const saved = await checked<Workspace>(path);
  assert.equal(saved.story.creative.music.kind, 'open');
  assert.equal(drafts.creates, 1);
});

test('private creative guidance is opt-in, versioned and scoped, and preview bytes survive story edits', async t => {
  const { call, login, checked, store } = await setup(t);
  const reference = {
    source: 'New study notes', observedOn: '2026-12-04', audience: 'Independent culture readers',
    observation: 'The first image centers one recognizable printed object.', metrics: '',
    hypothesis: 'A close detail may make the first frame more readable.', confidence: 'low',
    experiment: 'Compare a detail cover with a wider cover on similar posts.', active: false, revision: 0,
  };
  const endpoint = brand + '/creative-reference';
  assert.equal((await call(endpoint)).status, 401);
  await login();
  assert.equal(await checked(endpoint), null);
  const saved = await checked<typeof reference>(endpoint, 'PUT', reference);
  assert.equal(saved.revision, 1);
  assert.equal(store.creativeGuidance('mildincident'), undefined);
  const active = await checked<typeof reference>(endpoint, 'PUT', { ...saved, active: true });
  assert.equal(active.revision, 2);
  assert.equal((await call(endpoint, 'PUT', reference)).status, 409);
  assert.deepEqual(store.creativeGuidance('mildincident'), {
    audience: reference.audience, hypothesis: reference.hypothesis,
    experiment: reference.experiment, confidence: 'low', revision: 2,
  });
  assert.equal(await checked('/brands/separate/creative-reference'), null);

  const [story, second] = await checked<Story[]>(brand + '/discover', 'POST', {
    presetId: 'brazil', direction: 'Cartazes de rua', language: 'pt-BR', format: 'roundup',
  });
  assert.equal(story.idea.commission?.items.length, 3);
  assert.equal(story.idea.batch, second.idea.batch);
  assert.deepEqual([story.idea.batchRank, second.idea.batchRank], [0, 1]);
  assert.equal(story.idea.visuals.hasPreview, true);
  assert.equal(story.idea.visuals.preview, undefined);
  const storyPath = brand + '/stories/' + story.id;
  const cover = await call(storyPath + '/cover');
  assert.match(cover.headers.get('content-type') || '', /^image\/jpeg/);
  const pixels = await sharp(Buffer.from(await cover.arrayBuffer())).metadata();
  assert.equal(pixels.width, 320);
  assert.equal((await call('/brands/separate/stories/' + story.id + '/cover')).status, 404);
  const edited = await checked<Workspace>(storyPath, 'PATCH', { revision: story.revision, angle: 'Um cartaz conta a história da rua.' });
  assert.equal(edited.story.idea.commission?.pitch, 'Um cartaz conta a história da rua.');
  await checked(storyPath + '/decision', 'POST', { revision: edited.story.revision, decision: 'approved' });
  assert.equal((await call(storyPath + '/cover')).status, 200);
  assert.equal((await checked<Story[]>(brand + '/stories')).filter(idea => idea.status === 'candidate').length, 2);
});

test('the selection-first migration upgrades untouched defaults and preserves edits and saved story briefs', async t => {
  const temp = await mkdtemp(join(tmpdir(), 'mi-preset-upgrade-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const path = join(temp, 'upgrade.sqlite');
  const brands = [{ id: 'mildincident', name: 'MILDINCIDENT' }, { id: 'separate', name: 'Another brand' }];
  const original = new Store(path, false, brands);
  const oldBrazil = previousPresets.find(preset => preset.id === 'brazil')!;
  const oldArt = previousPresets.find(preset => preset.id === 'art-design')!;
  const { id: _id, revision: _revision, ...oldProfile } = oldBrazil;
  const { id: _artId, revision: _artRevision, ...artProfile } = oldArt;
  const update = original.db.prepare('UPDATE editorial_presets SET profile=?, revision=? WHERE brand_id=? AND id=?');
  // The legacy profile can have a different key order, even when its values match exactly.
  update.run(JSON.stringify(Object.fromEntries(Object.entries(oldProfile).reverse())), 1, 'mildincident', oldBrazil.id);
  update.run(JSON.stringify(oldProfile), 2, 'separate', oldBrazil.id);
  update.run(JSON.stringify({ ...artProfile, visual: 'Use the independent photographer’s notes.' }), 1, 'mildincident', oldArt.id);
  const custom = original.savePreset('mildincident', { ...oldProfile, name: 'Repair culture' });
  const [story] = original.addIdeas('mildincident', oldBrazil, '', fixtureIdeas(oldBrazil, '', []).slice(0, 1));
  const saved = original.edit('mildincident', story.id, story.revision, { decision: 'approved' });
  original.edit('mildincident', saved.id, saved.revision, { caption: 'The editor’s saved caption.' });
  original.db.exec('DROP TABLE api_usage; DROP TABLE purged_stories; ALTER TABLE assets DROP COLUMN preview; ALTER TABLE stories DROP COLUMN trashed_at; PRAGMA user_version = 2');
  original.db.close();

  const reopened = new Store(path, false, brands);
  t.after(() => reopened.db.close());
  assert.equal(reopened.db.prepare('PRAGMA user_version').get()?.user_version, 7);
  assert.deepEqual(reopened.preset('mildincident', 'brazil'), { ...presets.find(item => item.id === 'brazil'), revision: 2 });
  assert.deepEqual(reopened.preset('separate', 'brazil'), { ...oldBrazil, revision: 2 });
  assert.equal(reopened.preset('mildincident', 'art-design').visual, 'Use the independent photographer’s notes.');
  assert.deepEqual(reopened.preset('mildincident', custom.id), custom);
  assert.deepEqual(reopened.get('mildincident', story.id).preset, oldBrazil);
  assert.equal(reopened.get('mildincident', story.id).caption, 'The editor’s saved caption.');
});

test('explicit feedback and cumulative scoped guidance change provider context without a restart', async t => {
  const editorial = new FixtureEditorial();
  const provider = t.mock.method(editorial, 'discover', editorial.discover.bind(editorial));
  const { checked, login, call, store } = await setup(t, true, editorial);
  await login();
  const [idea] = await checked<Story[]>(brand + '/discover', 'POST', { presetId: 'brazil', direction: '' });
  const path = brand + '/stories/' + idea.id;
  const workspace = await checked<Workspace>(path + '/decision', 'POST', { revision: idea.revision, decision: 'approved' });
  assert.equal(provider.mock.calls[0].arguments[0].taste?.observed.likes, 0);
  assert.equal(store.tasteContext('mildincident', 'brazil').observed.likes, 0);
  await checked<Story>(path + '/feedback', 'PUT', { reaction: 'like', note: 'One unexpected detail in the first frame.' });
  const changed = await checked<Workspace>(path, 'PATCH', { revision: workspace.story.revision, title: 'A short headline' });
  assert.equal(changed.story.feedback?.reaction, 'like');
  for (let i = 0; i < 6; i++) await checked(brand + '/creative-reference/entries', 'POST', {
    source: 'Synthetic reference ' + i, observation: 'A small detail in the first frame', hypothesis: 'Start with a recognizable object ' + i,
    experiment: 'Compare two first frames', audience: 'Culture readers', observedOn: null, basis: 'editor note',
    metrics: '', confidence: 'low', active: true, presetId: null,
  });
  const query = '?scope=universal&presetId=brazil';
  const profile = await checked<import('../shared/taste.ts').TasteRevision>(brand + '/taste/draft' + query, 'POST');
  assert.equal(profile.references.length, 6);
  assert.equal(store.tasteContext('mildincident', 'brazil').directions.length, 0);
  const active = await checked<import('../shared/taste.ts').TasteRevision>(brand + '/taste' + query, 'PUT', { ...profile, active: true });
  const context = store.tasteContext('mildincident', 'brazil');
  assert.equal(active.revision, 1);
  assert.equal(context.observed.likes, 1);
  assert.equal(context.observed.references, 6);
  assert.ok(context.observed.craft.includes('shorter headline'));
  assert.equal(store.tasteContext('separate', 'brazil').observed.likes, 0);
  assert.equal(store.tasteContext('separate', 'brazil').directions.length, 0);
  await checked<Story[]>(brand + '/discover', 'POST', { presetId: 'forgotten-pop-culture', direction: '' });
  assert.equal(provider.mock.calls[1].arguments[0].taste?.directions[0].guidance.commissioning, active.directions.commissioning);
  assert.equal(provider.mock.calls[1].arguments[0].taste?.observed.likes, 0);
  assert.equal((await call(brand + '/taste' + query, 'PUT', { ...profile, active: false })).status, 409);
  await checked<Story>(path + '/feedback', 'PUT', { reaction: 'pass', note: '' });
  assert.equal(store.tasteContext('mildincident', 'brazil').observed.passes, 1);
  assert.equal(store.tasteContext('mildincident', 'brazil').observed.likes, 0);
  await checked<Story>(path + '/feedback', 'PUT', { reaction: 'pass', note: 'No usable photos. Private note.' });
  const signals = store.tasteContext('mildincident', 'brazil').observed;
  assert.deepEqual(signals.avoid, []);
  assert.match(signals.adjustments![0], /distinctive original/);
  assert.doesNotMatch(JSON.stringify(signals), /Private note/);
  assert.deepEqual(store.tasteContext('separate', 'brazil').observed.adjustments, []);
});

test('return and reversible trash preserve edits and duplicate protection', async t => {
  const { checked, login, call, store } = await setup(t);
  await login();
  const [idea] = await checked<Story[]>(brand + '/discover', 'POST', { presetId: 'art-design', direction: '' });
  const path = brand + '/stories/' + idea.id;
  const selected = await checked<Workspace>(path + '/decision', 'POST', { revision: idea.revision, decision: 'approved' });
  const edited = await checked<Workspace>(path, 'PATCH', { revision: selected.story.revision, caption: 'My edits stay with the story.' });
  const candidate = await checked<Story>(path + '/lifecycle', 'POST', { revision: edited.story.revision, action: 'return' });
  assert.equal(candidate.status, 'candidate');
  assert.equal(candidate.caption, edited.story.caption);
  const trashed = await checked<Story>(path + '/lifecycle', 'POST', { revision: candidate.revision, action: 'trash' });
  assert.ok(trashed.trashedAt);
  assert.equal((await call(path + '/decision', 'POST', { revision: trashed.revision, decision: 'approved' })).status, 409);
  assert.deepEqual(store.addIdeas('mildincident', trashed.preset, '', [trashed.idea]), []);
  const restored = await checked<Story>(path + '/lifecycle', 'POST', { revision: trashed.revision, action: 'restore' });
  assert.equal(restored.trashedAt, undefined);
  assert.equal(restored.caption, edited.story.caption);
  assert.equal((await call('/brands/separate/stories/' + idea.id + '/lifecycle', 'POST', { revision: restored.revision, action: 'trash' })).status, 404);
});

test('permanent trash cleanup keeps verified receipts and duplicate protection while removing private local material', async t => {
  const { checked, call, login, store, drafts } = await setup(t);
  const queuePath = brand + '/trash/purge';
  assert.equal((await call(queuePath)).status, 401);
  await login();
  const [idea, another] = await checked<Story[]>(brand + '/discover', 'POST', { presetId: 'art-design', direction: '' });
  const path = brand + '/stories/' + idea.id;
  const second = brand + '/stories/' + another.id;
  const isolation = '/brands/separate/stories/' + idea.id;
  assert.equal((await call(path + '/purge', 'POST', { confirm: true, revision: idea.revision })).status, 409);
  assert.equal((await call(isolation + '/purge', 'POST', { confirm: true, revision: idea.revision })).status, 404);
  let workspace = await checked<Workspace>(path + '/decision', 'POST', { decision: 'approved', revision: idea.revision });
  workspace = await checked<Workspace>(path + '/photos', 'POST', { direction: '' });
  const selected = workspace.assets.find(asset => asset.eligibility.status === 'ready')!;
  const privateCaption = 'Unique private writing that must be gone after purge.';
  workspace = await checked<Workspace>(path, 'PATCH', { revision: workspace.story.revision, caption: privateCaption,
    media: { frame: 'square', slides: [{ id: selected.id, x: 50, y: 50 }] } });
  await checked<Story>(path + '/feedback', 'PUT', { reaction: 'pass', note: 'Private note to discard.' });
  workspace = await checked<Workspace>(path + '/draft', 'POST', { approve: true, revision: workspace.story.revision });
  assert.equal(workspace.receipt?.state, 'verified');
  const trashed = await checked<Story>(path + '/lifecycle', 'POST', { revision: workspace.story.revision, action: 'trash' });
  const before = await checked<{ token: string; count: number }>(queuePath);
  assert.equal(before.count, 1);
  const otherTrash = await checked<Story>(second + '/lifecycle', 'POST', { revision: another.revision, action: 'trash' });
  assert.equal((await call(queuePath, 'POST', { token: before.token, confirm: true })).status, 409);
  assert.equal((await call(path + '/purge', 'POST', { confirm: false, revision: trashed.revision })).status, 400);
  assert.equal((await call(path + '/purge', 'POST', { confirm: true, revision: trashed.revision - 1 })).status, 409);
  assert.deepEqual(await checked(path + '/purge', 'POST', { confirm: true, revision: trashed.revision, keepPass: true }), { ids: [idea.id] });
  assert.deepEqual(await checked(path + '/purge', 'POST', { confirm: true, revision: trashed.revision, keepPass: true }), { ids: [idea.id] });
  assert.equal((await call(path)).status, 404);
  assert.equal((await call(path + '/assets/' + selected.id + '/preview')).status, 404);
  for (const table of ['assets', 'publication_receipts', 'preference_events']) {
    assert.equal(store.db.prepare('SELECT 1 FROM ' + table + ' WHERE story_id=?').get(idea.id), undefined);
  }
  assert.equal(store.photoResearch(idea.id), undefined);
  assert.deepEqual(store.addIdeas('mildincident', idea.preset, '', [idea.idea]), []);
  assert.equal(store.tasteContext('mildincident', idea.presetId).observed.passes, 1);
  const retained = store.db.prepare('SELECT receipt,feedback FROM purged_stories WHERE story_id=?').get(idea.id);
  assert.equal(JSON.parse(String(retained?.receipt)).postId, workspace.receipt?.postId);
  assert.doesNotMatch(String(retained?.receipt), /Unique private writing/);
  assert.doesNotMatch(String(retained?.feedback), /Private note to discard/);
  assert.equal(drafts.creates, 1);
  assert.equal(drafts.posts.size, 1);

  const remainder = await checked<{ token: string; count: number }>(queuePath);
  assert.equal(remainder.count, 1);
  assert.deepEqual(await checked(queuePath, 'POST', { token: remainder.token, confirm: true }), { ids: [otherTrash.id] });
  assert.equal((await checked<{ count: number }>(queuePath)).count, 0);
});

test('a private creator grant binds the exact image and keeps the transcript out of the fixture caption', async t => {
  const { checked, call, login, store, drafts } = await setup(t);
  await login();
  const [idea] = await checked<Story[]>(brand + '/discover', 'POST', { presetId: 'art-design', direction: '' });
  const path = brand + '/stories/' + idea.id;
  const workspace = await checked<Workspace>(path + '/decision', 'POST', { decision: 'approved', revision: idea.revision });
  const photos = await checked<Workspace>(path + '/photos', 'POST', { direction: '' });
  const photo = photos.assets.find(asset => asset.relevance === 'exact' && asset.hasImage && asset.eligibility.status === 'research')!;
  assert.ok(photo.imageUrl && photo.creator);
  const permission = path + '/assets/' + photo.id + '/permission';
  const grant = { kind: 'private', channel: 'email', holder: photo.creator, receivedOn: '2026-01-01', expiresOn: null,
    attribution: 'Photo by ' + photo.creator, use: 'organic', verifiedSender: true,
    grant: `I authorize MILDINCIDENT to crop and publish ${photo.imageUrl} in an organic Instagram post. No paid promotion. Keep this approval thread private.` };
  assert.equal((await call(permission, 'POST', { ...grant, verifiedSender: false })).status, 400);
  assert.equal((await call(permission, 'POST', { ...grant, holder: 'Someone Else' })).status, 422);
  assert.equal((await call(permission, 'POST', { ...grant, use: 'organic-and-paid' })).status, 422);
  assert.equal((await call(permission, 'POST', { ...grant, expiresOn: '2001-01-01' })).status, 422);
  assert.equal((await call(permission, 'POST', { ...grant, grant: grant.grant.replace(photo.imageUrl, 'https://example.org/unrelated.jpg') })).status, 422);
  assert.equal((await call(permission, 'POST', { ...grant, grant: grant.grant.replace('I authorize', 'May') })).status, 422);
  const documented = await checked<Workspace>(permission, 'POST', grant);
  const ready = documented.assets.find(asset => asset.id === photo.id)!;
  assert.equal(ready.eligibility.status, 'ready');
  assert.equal(ready.rights.privateGrant?.use, 'organic');
  assert.equal(ready.rights.privateGrant?.assetHash, store.asset(idea.id, photo.id, false).checksum);
  assert.equal(imageRights(ready, true, 'paid').status, 'attention');
  assert.equal(imageRights({ ...ready, rights: { ...ready.rights, privateGrant: { ...ready.rights.privateGrant!, expiresOn: '2001-01-01' } } }, true).status, 'attention');
  assert.match(prepareCaption('Caption', [ready.eligibility.credit]), /Photo by/);
  assert.doesNotMatch(prepareCaption('Caption', [ready.eligibility.credit]), /approval thread|No paid promotion/);
  const edited = await checked<Workspace>(path, 'PATCH', { revision: workspace.story.revision, caption: 'An editorial use.', media: { frame: 'square', slides: [{ id: ready.id, x: 50, y: 50 }] } });
  const sent = await checked<Workspace>(path + '/draft', 'POST', { approve: true, revision: edited.story.revision });
  assert.equal(sent.receipt?.state, 'verified');
  assert.doesNotMatch(drafts.posts.get(sent.receipt?.postId || '')?.text || '', /approval thread|No paid promotion/);
});

test('mixed visual handoff uses the exact Studio render and preserves asset credits', async t => {
  const { call, login, checked, drafts } = await setup(t);
  await login();
  const [idea] = await checked<Story[]>(brand + '/discover', 'POST', { presetId: 'art-design', direction: '' });
  const path = brand + '/stories/' + idea.id;
  await checked(path + '/decision', 'POST', { decision: 'approved', revision: idea.revision });
  const found = await checked<Workspace>(path + '/photos', 'POST', { direction: '' });
  const image = found.assets.find(asset => asset.eligibility.status === 'ready')!;
  const composition = { style: 'cover' as const, headline: 'Água & luz', label: 'Design · 1984',
    alignment: 'right' as const, position: 'bottom' as const, contrast: 'paper' as const, size: 'medium' as const };
  const slides = [{ id: image.id, x: 50, y: 50, composition }, {
    id: 'context-card', x: 50, y: 50, composition: { ...composition, style: 'text' as const, headline: 'The wider setting', position: 'center' as const },
  }];
  const saved = await checked<Workspace>(path, 'PATCH', { revision: found.story.revision, media: { frame: 'portrait', slides }, caption: 'A physical detail.' });
  const previews = [];
  for (const slide of slides) {
    const response = await call(path + '/render-slide', 'POST', { frame: 'portrait', slide });
    assert.equal(response.status, 200);
    const jpeg = Buffer.from(await response.arrayBuffer());
    const metadata = await sharp(jpeg).metadata();
    assert.equal(metadata.width, 1080);
    assert.equal(metadata.height, 1350);
    previews.push(jpeg);
  }
  const photoOnly = await call(path + '/assets/' + image.id + '/preview?frame=portrait&x=50&y=50');
  assert.notDeepEqual(Buffer.from(await photoOnly.arrayBuffer()), previews[0]);
  const output = await checked<Workspace>(path + '/draft', 'POST', { approve: true, revision: saved.story.revision });
  assert.equal(output.receipt?.state, 'verified');
  assert.deepEqual(drafts.uploaded, previews);
  assert.ok(output.approvedCaption?.includes(image.creator));
  assert.equal(output.assets.filter(asset => asset.eligibility.status === 'ready').length,
    found.assets.filter(asset => asset.eligibility.status === 'ready').length);
});

test('publication creation and research adaptation keep the original identity, destination and editorial state private', async t => {
  const { login, checked, call, store, config } = await setup(t);
  await login();
  const bootstrap = await checked<import('../shared/domain.ts').Bootstrap>('/bootstrap');
  const original = bootstrap.brands.find(item => item.id === 'mildincident')!;
  const brazil = bootstrap.brands.find(item => item.id === 'mildincident-brasil')!;
  assert.equal(original.name, 'MILDINCIDENT');
  assert.equal(original.draftTarget, 'fixture-instagram');
  assert.equal(brazil.name, 'Brasil');
  assert.equal(brazil.draftTarget, null);
  assert.equal(brazil.settings?.language, 'pt-BR');
  const created = await checked<typeof brazil>('/publications', 'POST', { ...original.settings, revision: undefined, name: 'Third edition' });
  const updated = await checked<typeof brazil.settings>('/brands/' + created.id + '/publication', 'PUT', {
    revision: created.settings!.revision, profile: { ...created.settings, revision: undefined, name: 'Renamed edition' },
  });
  assert.equal(updated?.name, 'Renamed edition');
  const reopened = new Store(config.databasePath, true, config.brands);
  assert.equal(reopened.publication(created.id).name, 'Renamed edition');
  assert.ok(reopened.managedPublications().some(item => item.id === created.id));
  reopened.db.close();

  const [source] = await checked<Story[]>(brand + '/discover', 'POST', { presetId: 'forgotten-pop-culture', direction: '' });
  const path = brand + '/stories/' + source.id;
  const { story } = await checked<Workspace>(path + '/decision', 'POST', { revision: source.revision, decision: 'approved' });
  await checked(path, 'PATCH', { revision: story.revision, caption: 'A private original caption.' });
  const cover = fixturePhoto(source.idea, 0);
  store.addAsset(source.id, { evidence: cover, width: 0, height: 0, bytes: null, checksum: null, perceptualHash: null });
  const brasil = '/brands/' + brazil.id;
  assert.equal((await call(brasil + '/stories/' + source.id)).status, 404);
  const adapted = await checked<Story>(brasil + '/adapt-story', 'POST', { fromPublication: original.id, storyId: source.id, presetId: 'brazil' });
  assert.equal(adapted.preset.language, 'pt-BR');
  assert.equal(adapted.idea.sources[0].url, source.idea.sources[0].url);
  assert.equal(adapted.caption, '');
  assert.equal(adapted.status, 'candidate');
  assert.deepEqual(adapted.media.slides, []);
  assert.equal(store.assetList(adapted.id).length, 0);
  assert.match(store.get(original.id, source.id).caption, /private original/);
  assert.equal((await call(brasil + '/adapt-story', 'POST', { fromPublication: original.id, storyId: source.id, presetId: 'brazil' })).status, 409);
  assert.equal((await call(brasil + '/stories/' + adapted.id + '/draft', 'POST', { revision: adapted.revision, approve: true })).status, 409);
});

test('publication-scoped notes are private and universal guidance requires an explicit scope', async t => {
  const { login, call, checked, store } = await setup(t);
  await login();
  const { knowledgeInput } = await import('../shared/knowledge.ts');
  const note = knowledgeInput.parse({ title: 'Private alternate edition', kind: 'source', basis: 'documented evidence',
    note: 'A dated source for the fabrication shop.', provenance: 'Supplied source record', limitations: 'One city',
    confidence: 'medium', uses: ['photography'], tags: ['fabrication'] });
  const route = '/brands/separate/knowledge';
  await checked(route, 'POST', { scope: 'publication', entry: note });
  assert.equal((await call(route, 'POST', { scope: 'publication', entry: note })).status, 409);
  assert.ok(store.tasteContext('separate', 'art-design', 'photography', 'fabrication').knowledge?.some(item => item.note === note.note));
  assert.ok(!store.tasteContext('mildincident', 'art-design', 'photography', 'fabrication').knowledge?.some(item => item.note === note.note));
  assert.ok(!store.tasteContext('separate', 'art-design', 'writing', 'fabrication').knowledge?.some(item => item.note === note.note));
  await checked(route, 'POST', { scope: 'universal', entry: note });
  assert.ok(store.tasteContext('mildincident', 'art-design', 'photography', 'fabrication').knowledge?.some(item => item.note === note.note));
});

test('binds only a distinct verified existing destination and reloads the binding', async t => {
  const { login, call, checked, config, drafts } = await setup(t);
  await login();
  const checks: string[] = [];
  t.mock.method(drafts, 'check', async (target: Target) => {
    checks.push(target.channelId);
    if (target.channelId === 'invalid') throw new AppError(409, 'buffer_channel_mismatch', 'Fixture verification failed.');
  });
  const target = { organizationId: 'example-org', channelId: 'regional-instagram', handle: 'regional.example' };
  const path = '/brands/separate/publication/destination';
  assert.equal((await call(brand + '/publication/destination', 'POST', target)).status, 409);
  assert.equal((await call(path, 'POST', { ...target, channelId: 'fixture-instagram' })).status, 409);
  assert.equal((await call(path, 'POST', { ...target, channelId: 'invalid' })).status, 409);
  assert.deepEqual(await checked(path, 'POST', target), { draftTarget: target.handle });
  assert.equal((await call(path, 'POST', { ...target, channelId: 'another-channel' })).status, 409);
  assert.deepEqual(checks, ['invalid', target.channelId]);
  const reopened = new Store(config.databasePath, true, config.brands);
  try {
    assert.deepEqual(reopened.publicationTargets().get('separate'), target);
    assert.equal(reopened.publicationTargets().has('mildincident-brasil'), false);
  } finally { reopened.db.close(); }
  assert.equal(drafts.creates, 0);
});

test('a verified Discover cover persists as a selectable Studio asset and appears in scoped production metrics', async t => {
  const { login, checked, call, store } = await setup(t);
  await login();
  const preset = store.preset('mildincident', 'art-design');
  const idea = fixtureIdeas(preset, '', [])[0];
  idea.visuals = { ...idea.visuals, check: 'ready', strength: 'strong' };
  const file = await sharp({ create: { width: 1080, height: 1350, channels: 3, background: 'slateblue' } }).jpeg().toBuffer();
  const cover = await inspectImage(file, { ...fixturePhoto(idea, 0), vision: true, fileState: 'verified' }, true);
  cover.preview = await sharp(file).resize(320).jpeg().toBuffer();
  const [saved] = store.addIdeas('mildincident', preset, '', [idea], undefined, new Map([[idea, [cover]]]));
  assert.equal(saved.idea.visuals.hasPreview, true);
  assert.equal((await call(brand + '/stories/' + saved.id + '/cover')).status, 200);
  await checked(brand + '/stories/' + saved.id + '/decision', 'POST', { revision: saved.revision, decision: 'approved' });
  const workspace = await checked<Workspace>(brand + '/stories/' + saved.id);
  assert.equal(workspace.assets[0].eligibility.status, 'ready');
  assert.equal(workspace.assets[0].hasImage, true);
  const metrics = await checked<import('../shared/production-metrics.ts').ProductionMetrics>(brand + '/production-metrics');
  assert.equal(metrics.shortlisted, 1);
  assert.equal(metrics.eligible, 1);
  assert.equal(metrics.selected, 1);
  const brasil = await checked<typeof metrics>('/brands/mildincident-brasil/production-metrics');
  assert.equal(brasil.eligible, 0);
});

test('Prepare expands a seeded photo library and preserves a selected crop and manual caption', async t => {
  const { login, checked, store } = await setup(t);
  await login();
  const preset = store.preset('mildincident', 'art-design');
  const idea = fixtureIdeas(preset, '', [])[0];
  const bytes = await sharp({ create: { width: 1080, height: 1350, channels: 3, background: '#814f4c' } }).jpeg().toBuffer();
  const cover = await inspectImage(bytes, { ...fixturePhoto(idea, 0), vision: true, fileState: 'verified' }, true);
  idea.visuals = { ...idea.visuals, check: 'ready', coverSource: cover.evidence.source };
  const [saved] = store.addIdeas('mildincident', preset, '', [idea], undefined, new Map([[idea, [cover]]]));
  const path = brand + '/stories/' + saved.id;
  store.savePhotoResearch(saved.id, { state: 'complete', completed: 1, total: 1, message: 'Previous one-image run.' });
  const opened = await checked<Workspace>(path + '/decision', 'POST', { revision: saved.revision, decision: 'approved' });
  const choice = { frame: 'portrait' as const, slides: [{ id: opened.assets[0].id, x: 25, y: 75 }] };
  const edited = await checked<Workspace>(path, 'PATCH', { revision: opened.story.revision, media: choice, caption: 'My manual copy.' });
  let current = await checked<Workspace>(path + '/prepare', 'POST', { revision: edited.story.revision });
  const deadline = Date.now() + 25_000;
  while (preparationActive(current.story.creative.preparation) && Date.now() < deadline) {
    await setTimeout(100);
    current = await checked<Workspace>(path);
  }
  assert.equal(current.photoResearch?.state, 'complete');
  assert.equal(current.photoResearch?.engine, 8);
  assert.ok(current.assets.some(asset => asset.id !== choice.slides[0].id && asset.hasImage && asset.eligibility.status === 'ready'));
  assert.deepEqual(current.story.media, choice);
  assert.equal(current.story.caption, 'My manual copy.');
  assert.equal(current.story.creative.preparation?.steps.photos.status, 'kept');
});
