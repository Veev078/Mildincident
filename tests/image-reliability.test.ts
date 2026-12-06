import assert from 'node:assert/strict';
import { test } from 'node:test';
import sharp from 'sharp';
import { hasImageHeadroom, ImageBudget } from '../server/image-budget.ts';
import { inspectImage, thumbnail } from '../server/images.ts';
import { presets } from '../server/config.ts';
import { fixtureIdeas, fixturePhoto } from '../server/providers/fixtures.ts';
import { PublicHttp } from '../server/providers/http.ts';

const idea = fixtureIdeas(presets[0], '', [])[0];

test('container accounting admits a safely sized workload and still reserves room before the limit', () => {
  const MiB = 1024 * 1024;
  assert.equal(hasImageHeadroom(320.1 * MiB, 512 * MiB, 290.2 * MiB), true);
  assert.equal(hasImageHeadroom(304 * MiB, 512 * MiB, 332 * MiB), false);
  assert.equal(hasImageHeadroom(181 * MiB, 256 * MiB, 100 * MiB), false);
  assert.equal(hasImageHeadroom(321 * MiB, 512 * MiB, null), false);
});

test('image admission bounds active and queued work and releases capacity after errors', async () => {
  const budget = new ImageBudget(2, 1, 1_000);
  const first = Promise.withResolvers<void>();
  const second = Promise.withResolvers<void>();
  const live = budget.run('research', () => first.promise);
  const cover = budget.run('cover', () => second.promise);
  const preview = budget.run('preview', async () => 'finished');
  await assert.rejects(budget.run('research', async () => 'not admitted'), { code: 'media_busy' });
  assert.equal(budget.metrics().peakActive, 2);
  assert.equal(budget.metrics().waiting, 1);
  first.reject(new Error('remote failed'));
  await assert.rejects(live, /remote failed/);
  assert.equal(await preview, 'finished');
  second.resolve();
  await cover;
});

test('image admission breaks a stalled queue without calling timed-out work', async () => {
  const budget = new ImageBudget(1, 1, 15);
  const release = Promise.withResolvers<void>();
  const active = budget.run('research', () => release.promise);
  let started = false;
  await assert.rejects(budget.run('research', async () => { started = true; }), { code: 'media_busy' });
  assert.equal(started, false);
  assert.equal(budget.metrics().waiting, 0);
  release.resolve();
  await active;
});

test('a tiny compressed file claiming excessive pixels is rejected before decode and thumb size stays bounded', async () => {
  const raw = await sharp({ create: { width: 1600, height: 800, channels: 3, background: '#8f653c' } }).jpeg().toBuffer();
  const oversized = Buffer.from(raw);
  const header = oversized.indexOf(Buffer.from([0xff, 0xc0]));
  assert.ok(header > 0);
  oversized.writeUInt16BE(5000, header + 5);
  oversized.writeUInt16BE(7000, header + 7);
  await assert.rejects(inspectImage(oversized, fixturePhoto(idea, 0)), { code: 'image_pixels' });
  const photo = await inspectImage(raw, fixturePhoto(idea, 0));
  const preview = await thumbnail(photo.bytes!);
  const size = await sharp(preview).metadata();
  assert.equal(size.width, 384);
  assert.equal(size.height, 192);
});

test('source-body byte limits reject both oversized declarations and streaming overflow', async t => {
  const http = new PublicHttp(['assets.mildincident.dev'], 'MILDINCIDENT test');
  Object.defineProperty(http, 'proxy', { value: true });
  const url = 'https://assets.mildincident.dev/image';
  const bytes = new Uint8Array([1, 2, 3, 4]);
  t.mock.method(globalThis, 'fetch', async (_url: URL) => new Response(bytes, { headers: { 'content-length': '16' } }));
  await assert.rejects(http.get(url, 8, 'image/jpeg'), { code: 'image_size' });
  t.mock.restoreAll();
  t.mock.method(globalThis, 'fetch', async (_url: URL) => new Response(new ReadableStream({
    start(controller) { controller.enqueue(bytes); controller.enqueue(bytes); controller.close(); },
  })));
  await assert.rejects(http.get(url, 5, 'image/jpeg'), { code: 'image_size' });
});
