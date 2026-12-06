import assert from 'node:assert/strict';
import { test } from 'node:test';
import { presets } from '../server/config.ts';
import { fixtureIdeas, fixturePhoto } from '../server/providers/fixtures.ts';
import { PublicHttp } from '../server/providers/http.ts';
import { flickrOriginal, sceneContext, visualSearchPlan, identify, OriginalSources, orderPhotoCandidates, parseOriginalPage, photoQueries } from '../server/providers/sources.ts';
import { canPreview, imageRights, ownedUploadRights } from '../server/rights.ts';

const [idea] = fixtureIdeas(presets[0], '', []);
const creator = 'Nina Ferreira';
const source = 'https://studio.example.org/works/tela-da-noite';
const deed = 'https://creativecommons.org/licenses/by/4.0/deed.pt-br';
const script = (value: unknown) => '<script type="application/ld+json">' + JSON.stringify(value) + '</script>';

test('original responsive image markup retrieves a bounded file and binds its own credit and terms', () => {
  const photos = parseOriginalPage(
    '<header class="site-header"><img src="/brand.svg" alt="Nina Studio"></header>' +
    '<link rel="license" href="https://creativecommons.org/publicdomain/zero/1.0/">' +
    '<figure itemscope itemtype="https://schema.org/ImageObject"><picture>' +
    '<source media="(max-width: 400px)" srcset="/different-photo.webp 1200w">' +
    '<img src="/loading.gif" alt="Tela da Noite" data-original="/four-thousand.jpg" ' +
    'data-srcset="/big.jpg 3200w, /large.jpg 1600w, /small.jpg 700w"></picture>' +
    '<figcaption><span itemprop="creator">Nina Ferreira</span><a itemprop="license" href="' + deed + '">CC BY 4.0</a></figcaption></figure>' +
    '<figure><img src="/first.jpg" alt="First image"><img src="/second.jpg" alt="Second image">' +
    '<figcaption><a rel="license" href="' + deed + '">CC BY 4.0</a></figcaption></figure>', source);
  assert.deepEqual(photos.map(photo => photo.imageUrl), ['large.jpg', 'first.jpg', 'second.jpg'].map(file => new URL('/' + file, source).href));
  const [candidate, ...others] = photos;
  assert.equal(candidate.creator, creator);
  assert.equal(candidate.rights.license, deed);
  assert.equal(imageRights({ ...candidate, relevance: 'exact' }, true).status, 'ready');
  assert.ok(others.every(record => record.rights.kind === 'lead'));
});

test('Rijksmuseum obtains the object’s full image and uses only the item copyright field', async t => {
  const museum = 'https://www.rijksmuseum.nl/en/collection/object/An-object--00000000000000000000000000000000';
  const rights = 'https://creativecommons.org/publicdomain/mark/1.0/';
  const id = (number: string) => 'https://id.rijksmuseum.nl/' + number;
  const records = new Map<string, unknown>([
    ['100', { id: id('100'), shows: [{ id: id('200'), type: 'VisualItem' }], produced_by: {
      carried_out_by: [{ _label: 'The maker' }], timespan: { _label: '1905' },
    } }],
    ['200', { id: id('200'), digitally_shown_by: [{ id: id('300'), type: 'DigitalObject' }] }],
    ['300', { id: id('300'), access_point: [{ id: 'https://iiif.micr.io/AbcDE/full/max/0/default.jpg' }] }],
  ]);
  const http = new PublicHttp([], 'fixture@example.org');
  const sources = new OriginalSources(http);
  let hasGrant = true;
  t.mock.method(http, 'get', async () => ({ url: museum, contentType: 'text/html', bytes: Buffer.from(
    '<main><h1>Hand-painted toy wagon</h1><p>A hand-painted toy wagon with removable wheels.</p>' +
    '<h2>Acquisition and rights</h2>' + (hasGrant ? `<a href="${rights}">Public domain</a>` : '') +
    '<h2>Persistent URL</h2><a href="' + id('100') + '">Item identifier</a></main>' +
    `<footer><a href="${rights}">Website terms</a></footer>`,
  ) }));
  t.mock.method(http, 'json', async (url: URL) => {
    assert.equal(url.hostname, 'data.rijksmuseum.nl');
    assert.equal(url.searchParams.get('_profile'), 'la-framed');
    return records.get(url.pathname.slice(1));
  });
  const [asset] = await sources.originals(museum, 'Hand-painted toy wagon');
  assert.equal(asset.imageUrl, 'https://iiif.micr.io/AbcDE/full/!1600,1600/0/default.jpg');
  assert.equal(asset.creator, 'The maker');
  assert.equal(imageRights({ ...asset, relevance: 'exact', vision: true }, true).status, 'ready');
  hasGrant = false;
  const [withoutGrant] = await sources.originals(museum, 'Hand-painted toy wagon');
  assert.equal(imageRights({ ...withoutGrant, relevance: 'exact', vision: true }, true).status, 'research');
});

test('a small authentic digital artifact preserves its source and preview eligibility without implying publication size or reuse', () => {
  const artifact = { ...idea, kind: 'object' as const, subject: 'Tela da Noite', title: 'An early mobile wallpaper passed between friends',
    aliases: ['Tela da Noite'], date: '2002', place: 'Brasil', context: [], visuals: { ...idea.visuals, note: 'A mobile wallpaper' } };
  const record = {
    '@type': 'ImageObject', contentUrl: '/native-84x48.gif', name: artifact.subject, creator,
    description: 'Papel de parede para celular · arquivo nativo 84 × 48 pixels',
    usageInfo: 'You may display this image as a thumbnail for private research.',
  };
  const [original] = parseOriginalPage(script(record), source);
  const match = identify(artifact, original);
  assert.equal(match.relevance, 'exact');
  assert.equal(original.medium, 'digital-artifact');
  assert.equal(original.imageUrl, 'https://studio.example.org/native-84x48.gif');
  const classified = { ...original, relevance: match.relevance, fileState: 'small' as const };
  assert.equal(canPreview(classified), false);
  assert.equal(canPreview({ ...classified, vision: true }), true);
  assert.equal(imageRights({ ...classified, vision: true }, false).status, 'research');
  assert.match(imageRights({ ...classified, vision: true, rights: { ...classified.rights, kind: 'image-object',
    license: deed, statement: 'Exact image license' } }, true).reason, /native size/);
  assert.equal(canPreview({ ...classified, vision: true, rights: { ...classified.rights, flags: ['Conflicting terms'] } }), false);
  const queries = photoQueries(artifact, '', undefined, { ...presets[0], researchLanguages: ['pt-BR'] });
  assert.ok(queries.some(query => query.includes('Tela da Noite') && query.includes('arquivo original captura de tela')));
});

test('a named collection and separately credited maker identify a frame without conferring reuse', () => {
  const collection = { ...idea, aliases: [], context: [], kind: 'collection' as const,
    subject: 'Tela da Noite by Nina Ferreira', date: '2003', place: 'Recife' };
  const [original] = parseOriginalPage(script({
    '@type': 'ImageObject', contentUrl: '/native.png', name: 'Tela da Noite wallpaper', creator,
  }), source);
  assert.equal(identify(collection, original).relevance, 'exact');
  assert.equal(identify(collection, { ...original, creator: 'Other artist' }).relevance, 'uncertain');
  assert.equal(identify(collection, { ...original, date: '2018' }).relevance, 'rejected');
  assert.equal(imageRights({ ...original, relevance: 'exact' }, true).status, 'research');
});

test('automatic documented creator grants are scoped to the frame, language and applicable use', () => {
  const record = {
    '@type': 'ImageObject', contentUrl: '/exact.jpg', name: 'Tela da Noite', author: { name: creator },
    usageInfo: 'Nina Ferreira autoriza a edição e distribuição desta imagem para uso comercial no Instagram.',
  };
  const photo = (value: unknown) => ({ ...parseOriginalPage(script(value), source)[0], relevance: 'exact' as const, vision: true });
  const allowed = photo(record);
  assert.equal(allowed.rights.kind, 'permission');
  assert.equal(imageRights(allowed, true).status, 'ready');
  assert.match(imageRights(allowed, true).credit, /Nina Ferreira/);
  assert.equal(imageRights(photo({ ...record, usageInfo: record.usageInfo.replace('autoriza', 'não autoriza') }), true).status, 'research');
  assert.equal(imageRights(photo({ ...record, usageInfo: record.usageInfo.replace('edição e ', '') }), true).status, 'research');
  assert.equal(imageRights(photo({ ...record, usageInfo: record.usageInfo.replace(creator, 'Mario Ribeiro') }), true).status, 'research');
  assert.equal(imageRights(photo([record, { ...record, author: undefined, usageInfo: undefined,
    copyrightNotice: 'Todos os direitos reservados' }]), true).status, 'attention');
});

test('ownership is specific to an exact uploaded file with a real creator credit', () => {
  const local = 'urn:mildincident:editor-upload';
  const supplied = { ...fixturePhoto(idea, 0), imageUrl: null, source: local, rights: ownedUploadRights(local), creator };
  assert.equal(imageRights(supplied, false).status, 'research');
  assert.equal(imageRights({ ...supplied, creator: '' }, true).status, 'attention');
  assert.equal(imageRights({ ...supplied, relevance: 'uncertain' }, true).status, 'research');
  assert.equal(imageRights(supplied, true).status, 'ready');
  assert.equal(imageRights(supplied, true).credit, supplied.title + ' · Nina Ferreira · Cropped and resized');
});

test('bounded creator search uses named title fields and retains only independently verifiable origin URLs', async t => {
  const http = new PublicHttp(['api.openverse.org'], 'test');
  const originals = new OriginalSources(http);
  t.mock.method(http, 'json', async (url: URL) => {
    assert.equal(url.searchParams.get('creator'), creator);
    assert.equal(url.searchParams.get('title'), 'Tela da Noite');
    assert.equal(url.searchParams.has('q'), false);
    return { results: [
      { foreign_landing_url: source, license_url: deed, url: 'https://listings.example.org/catalogue-thumb.jpg' },
      { foreign_landing_url: 'https://commons.wikimedia.org/wiki/File:Wallpaper.jpg' },
      { foreign_landing_url: null },
    ] };
  });
  assert.deepEqual(await originals.searchIndex('Tela da Noite', 'Tela da Noite', creator), [source]);
});

test('research rankings keep exact documented frames first and vary equally strong originating sources', () => {
  const photo = (name: string, origin: string) => {
    const fixture = fixturePhoto(idea, 0);
    return { ...fixture, sourceName: origin, title: name, rights: { ...fixture.rights, kind: 'lead' as const } };
  };
  const entries = [
    photo('first archive frame', 'archive.example.org'),
    photo('second archive frame', 'archive.example.org'),
    photo('photographer portfolio frame', 'studio.example.org'),
    { ...fixturePhoto(idea, 0), title: 'exact documented license' },
  ].map(photo => ({ photo, subject: idea }));
  assert.deepEqual(orderPhotoCandidates(entries).map(({ photo }) => photo.title), [
    'exact documented license', 'first archive frame', 'photographer portfolio frame', 'second archive frame',
  ]);
});

test('a contextual scene needs matching place, activity, vision and item rights', () => {
  const story = { ...idea, subject: 'Futebol de várzea', title: 'A day around the football pitch',
    kind: 'place' as const, place: 'São Paulo, Brasil', aliases: [] };
  const frame = { ...fixturePhoto(story, 0), title: 'Jogo de futebol no campo A', description: 'Partida de futebol amador em São Paulo',
    relevance: 'contextual' as const };
  assert.match(visualSearchPlan(story, true).query, /várzea.*São Paulo/);
  assert.equal(sceneContext(story, frame), 'São Paulo');
  assert.equal(sceneContext(story, { ...frame, description: 'Partida em Lisboa' }), undefined);
  assert.equal(sceneContext(story, { ...frame, description: frame.description + ' · reunião administrativa' }), undefined);
  assert.equal(sceneContext({ ...story, kind: 'event' }, frame), undefined);
  assert.equal(imageRights({ ...frame, verifiedContext: 'São Paulo', vision: false }, true).status, 'research');
  const ready = imageRights({ ...frame, verifiedContext: 'São Paulo', vision: true }, true);
  assert.equal(ready.status, 'ready');
  assert.match(ready.credit, /Context · São Paulo/);
});

test('Flickr item reuse binds the visible licence to the original numbered file', () => {
  const source = 'https://www.flickr.com/photos/photographer/12345/';
  const markup = '<meta property="og:title" content="Jogo em São Paulo"><meta name="author" content="Original photographer">' +
    '<meta property="og:image" content="https://live.staticflickr.com/11/12345_abcd_b.jpg"><a rel="license" href="https://creativecommons.org/licenses/by/2.0/">CC BY</a>';
  const frame = flickrOriginal(markup, source)!;
  assert.equal(frame.creator, 'Original photographer');
  assert.equal(imageRights({ ...frame, relevance: 'exact', vision: true }, true).status, 'ready');
  assert.equal(flickrOriginal(markup.replace('12345_abcd', '7890_abcd'), source), null);
});

test('a secondary Commons record uses server-returned file identity, dimensions and license', async () => {
  const instance = new OriginalSources({
    async json(url: URL) {
      assert.equal(url.hostname, 'commons.wikimedia.org');
      assert.equal(url.searchParams.get('titles'), 'File:Named cultural object.jpg');
      assert.equal(url.searchParams.get('iiurlwidth'), '1600');
      const field = (value: string) => ({ value });
      return { query: { pages: [{ title: 'File:Named cultural object.jpg', imageinfo: [{
        thumburl: 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ac/Named_cultural_object.jpg/1600px-Named_cultural_object.jpg',
        extmetadata: { ObjectName: field('Named cultural object'), Artist: field('Original maker'), LicenseUrl: field(deed) },
      }] }] } };
    },
  } as PublicHttp);
  const [asset] = await instance.originals('https://commons.wikimedia.org/wiki/File:Named_cultural_object.jpg', 'Named cultural object');
  assert.equal(asset.creator, 'Original maker');
  assert.equal(imageRights({ ...asset, relevance: 'exact' }, true).status, 'ready');
});
