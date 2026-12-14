import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Store } from '../server/db.ts';
import { configuration } from '../server/config.ts';
import { dedicatedImageSearch, imageSearchAllowance, parseImageResults, reserveImageSearch } from '../server/providers/image-search.ts';
import { rankImageResults } from '../server/providers/sources.ts';

const page = 'https://culture.example.org/film/come-to-brasil';
const file = 'https://media.example.org/production/film-still.jpg';

test('a Brave key stays inactive until separate permission for the intended AI use is configured', () => {
  const brave = { MI_IMAGE_SEARCH_PROVIDER: 'brave', BRAVE_SEARCH_API_KEY: 'test-only' };
  assert.equal(configuration(brave).imageSearch, undefined);
  assert.equal(configuration({ ...brave, MI_BRAVE_AI_CONTRACT: '1' }).imageSearch?.provider, 'brave');
  assert.equal(configuration({ MI_IMAGE_SEARCH_PROVIDER: 'serpapi', SERPAPI_API_KEY: 'test-only' }).imageSearch?.provider, 'serpapi');
});

test('documented Brave and SerpApi fields supply public source leads and an original-file hint', () => {
  const brave = parseImageResults('brave', { results: [
    { url: page, title: 'Come to Brasil', thumbnail: { src: 'https://imgs.search.brave.com/temporary.jpg' }, properties: { url: file, width: 1600, height: 1000 } },
    { url: 'https://127.0.0.1/blocked', properties: { url: file } },
    { url: 'https://gettyimages.com/stock', properties: { url: file } },
  ] });
  const serp = parseImageResults('serpapi', { images_results: [
    { link: page, title: 'Come to Brasil', original: file, original_width: 1600, original_height: 1000, thumbnail: 'https://search.example.org/cached.jpg' },
    { link: page, title: 'A reachable primary page', original: 'x-raw-image://PDF-image', thumbnail: 'https://search.example.org/cached.jpg' },
  ] });
  assert.equal(brave.length, 1);
  assert.deepEqual(serp[0], brave[0]);
  assert.equal(serp[1].file, '');
  assert.ok(!('rights' in brave[0]));
});

test('the same exact work ranks across indexes without opening unrelated pictures from the city', () => {
  const results = parseImageResults('openverse', { results: [
    { foreign_landing_url: 'https://www.flickr.com/photos/author/12345', title: 'Cloud forest of Rio de Janeiro', url: file },
    { foreign_landing_url: page, title: 'Still from Come to Brazil', url: file, width: 1600, height: 1000 },
    { foreign_landing_url: page + '?utm_source=index', title: 'Come to Brasil', url: file },
  ] });
  const ranked = rankImageResults(results, 'Come to Brasil', '', true);
  assert.equal(ranked.shortlist.length, 1);
  assert.equal(ranked.shortlist[0].landing, page);
});

test('dedicated search reserves before dispatch, bounds overlap and pauses after a provider quota error', async t => {
  let calls = 0;
  let reservations = 0;
  let respond!: (response: Response) => void;
  const waiting = new Promise<Response>(resolve => { respond = resolve; });
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    calls++;
    const url = new URL(input);
    assert.equal(url.origin, 'https://serpapi.com');
    assert.equal(url.searchParams.get('gl'), 'br');
    assert.equal(url.searchParams.get('api_key'), 'test-only');
    assert.equal(init.redirect, 'error');
    return waiting;
  });
  const provider = dedicatedImageSearch({ provider: 'serpapi', key: 'test-only', daily: 2, monthly: 20 }, () => { reservations++; });
  const query = { query: '"Come to Brasil" documentário', language: 'pt-BR' };
  const first = provider.search(query);
  await assert.rejects(provider.search(query), error => (error as { code: string }).code === 'image_search_busy');
  respond(Response.json({ error: 'test-only' }, { status: 429 }));
  await assert.rejects(first, error => (error as { code: string }).code === 'image_search_rate' && !String(error).includes('test-only'));
  await assert.rejects(provider.search(query), error => (error as { code: string }).code === 'image_search_paused');
  assert.equal(calls, 1);
  assert.equal(reservations, 1);
});

test('workspace image search quotas are atomic and use Eastern billing days', t => {
  const store = new Store(':memory:', true, [{ id: 'mildincident', name: 'Fixture' }]);
  t.after(() => store.db.close());
  const config = { provider: 'brave' as const, key: 'test-only', daily: 1, monthly: 2 };
  reserveImageSearch(store, config, Date.parse('2026-12-09T03:00:00Z'));
  assert.equal(imageSearchAllowance(store, config, Date.parse('2026-12-09T04:59:00Z')).blocked, 'daily');
  assert.throws(() => reserveImageSearch(store, config, Date.parse('2026-12-09T04:59:00Z')), /workspace limit/);
  reserveImageSearch(store, config, Date.parse('2026-12-09T05:01:00Z'));
  assert.equal(imageSearchAllowance(store, config, Date.parse('2026-12-10T05:01:00Z')).blocked, 'rolling');
  assert.throws(() => reserveImageSearch(store, config, Date.parse('2026-12-10T05:01:00Z')), /workspace limit/);
  assert.throws(() => reserveImageSearch(store, config, Date.parse('2027-01-01T05:01:00Z')), /workspace limit/);
  reserveImageSearch(store, config, Date.parse('2027-01-11T05:01:00Z'));
});

test('image indexes skip commerce listings and preserve a maker’s editorial page', () => {
  const result = parseImageResults('serpapi', { images_results: [
    { link: 'https://shop.example.org/produtos/facet-tumbler', title: 'Facet tumbler' },
    { link: 'https://shop.example.org/facet-tumbler', title: 'Facet tumbler – Comprar online' },
    { link: 'https://maker.example.org/journal/facet-tumbler', title: 'Facet tumbler in local café culture' },
  ] });
  assert.deepEqual(result.map(row => row.page), ['https://maker.example.org/journal/facet-tumbler']);
});

test('the Brazilian supplemental search reports its deadline and does not retry a reserved search', async t => {
  let reserved = 0;
  let queries = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    queries++;
    throw new DOMException('Request timed out', 'TimeoutError');
  });
  const provider = dedicatedImageSearch({ provider: 'serpapi', key: 'test-only', daily: 2, monthly: 20 }, () => { reserved++; });
  await assert.rejects(provider.search({ query: 'galeria', language: 'pt-BR' }), error =>
    (error as { code: string }).code === 'image_search_timeout');
  assert.equal(reserved, 1);
  assert.equal(queries, 1);
});
