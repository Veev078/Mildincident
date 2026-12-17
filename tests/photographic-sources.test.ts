import assert from 'node:assert/strict';
import { test } from 'node:test';
import { presets } from '../server/config.ts';
import { fixtureIdeas, fixturePhoto } from '../server/providers/fixtures.ts';
import { PublicHttp } from '../server/providers/http.ts';
import { channelItems, flickrOriginal, sceneContext, publisherFrameContext, visualSearchPlan, identify, OriginalSources, orderPhotoCandidates, parseManifest, parseOriginalPage, photoQueries, preserveArtworkRights, rankImageResults } from '../server/providers/sources.ts';
import { canPreview, imageRights, ownedUploadRights } from '../server/rights.ts';

const [idea] = fixtureIdeas(presets[0], '', []);
const creator = 'Nina Ferreira';
const source = 'https://studio.example.org/works/tela-da-noite';
const deed = 'https://creativecommons.org/licenses/by/4.0/deed.pt-br';
const script = (value: unknown) => '<script type="application/ld+json">' + JSON.stringify(value) + '</script>';

test('a bylined article establishes the context of a frame without inventing its date or permission', () => {
  const url = 'https://culture.example.org/report/match-day-flags';
  const event = { ...idea, kind: 'event' as const, subject: 'Bandeiras da Copa em Vila do Arco', place: 'Vila do Arco, Brasil',
    date: '2026-06-18', aliases: [], sources: [{ url, title: 'Bandeiras da Copa em Vila do Arco', evidence: 'A report from the neighborhood.' }] };
  const frames = parseOriginalPage('<title>Bandeiras da Copa em Vila do Arco</title>' + script({ '@type': 'NewsArticle',
    headline: 'Bandeiras da Copa em Vila do Arco', datePublished: '2026-06-18T10:00:00Z', author: { name: 'Article writer' } }) +
    '<article><p>Em Vila do Arco, moradores decoraram escadarias para o jogo.</p>' +
    '<figure><img src="stairway.jpg" alt="Escadaria pintada"><figcaption>Escadaria pintada para o jogo — Foto: Inês Vale</figcaption></figure>' +
    '<figure><img src="flags.jpg" alt="Bandeiras no bairro"><figcaption>Bandeiras no bairro</figcaption></figure>' +
    '<figure><img src="archive.jpg" alt="Bandeiras de arquivo"><figcaption>Foto de arquivo — Foto: Inês Vale</figcaption></figure>' +
    '<aside><figure><img src="elsewhere.jpg" alt="From an adjacent article"><figcaption>Foto: Inês Vale</figcaption></figure></aside></article>', url);
  assert.equal(frames.length, 3);
  const [credited, uncredited, archive] = frames;
  assert.equal(credited.creator, 'Inês Vale');
  assert.equal(credited.date, '');
  assert.equal(credited.articleFrame?.publishedOn, '2026-06-18');
  assert.match(credited.articleFrame?.caption || '', /Escadaria pintada/);
  assert.equal(publisherFrameContext(event, credited), 'Vila do Arco');
  assert.equal(publisherFrameContext(event, archive), undefined);
  assert.equal(publisherFrameContext(event, uncredited), undefined);
  assert.equal(publisherFrameContext({ ...event, place: 'Vila da Barra' }, credited), undefined);
  assert.equal(publisherFrameContext({ ...event, date: '2018-06-18' }, credited), undefined);
  assert.equal(publisherFrameContext({ ...event, kind: 'artwork', subject: 'Bandeiras, a documentary' }, credited), undefined);
  const verified = { ...credited, relevance: 'contextual' as const, vision: true, verifiedContext: 'Vila do Arco', fileState: 'verified' as const };
  assert.equal(canPreview(verified), false);
  assert.equal(imageRights(verified, true).status, 'research');
});

test('an article-body caption and a dated article path establish context without inferring a photographer or licence', () => {
  const url = 'https://cidade.example.org/2026/06/18/a-escada-do-jogo/';
  const html = '<meta property="og:type" content="article"><title>A escada enfeitada em Vila do Arco</title>' +
    '<main><div class="entry-content"><p>Moradores de Vila do Arco enfeitaram ruas para o jogo.</p>' +
    '<figure><img src="escada.jpg" alt="Escada colorida"><figcaption>Bandeiras enfeitam a escada do bairro</figcaption></figure></div></main>';
  const [frame] = parseOriginalPage(html, url);
  const event = { ...idea, kind: 'event' as const, subject: 'Bandeiras da Copa em Vila do Arco', aliases: [], place: 'Vila do Arco (Brasil)',
    date: '2026', sources: [{ title: 'Reportagem original', url, evidence: 'Moradores enfeitaram ruas para o jogo.' }] };
  assert.equal(frame.creator, '');
  assert.equal(frame.date, '');
  assert.equal(frame.articleFrame?.publishedOn, '2026-06-18');
  assert.equal(publisherFrameContext(event, frame), 'Vila do Arco');
  assert.equal(canPreview({ ...frame, relevance: 'contextual', vision: true }), false);
});

test('a credit embedded in a frame label provides context only for the independently cited report', () => {
  const url = 'https://cidade.example.org/2026/06/18/a-escada-do-jogo/';
  const title = 'Bandeiras enfeitam a passagem do bairro | Crédito: Inês Vale';
  const [frame] = parseOriginalPage('<h1>Uma escada enfeitada em Vila do Arco</h1>' + script({ '@type': 'ImageObject',
    contentUrl: '/frame.jpg', name: title, creditText: 'Inês Vale' }), url);
  const story = { ...idea, kind: 'event' as const, subject: 'Community watch parties', aliases: [], place: 'Vila do Arco’s neighborhoods', date: '2026',
    sources: [{ title: 'Original report', url, evidence: 'Residents decorated the steps.' }] };
  assert.equal(frame.articleFrame?.citedOnly, true);
  assert.equal(publisherFrameContext(story, frame), 'Vila do Arco');
  assert.equal(publisherFrameContext({ ...story, sources: [] }, frame), undefined);
  assert.equal(canPreview({ ...frame, relevance: 'contextual', vision: true }), false);
});

test('item-scoped CC BY-ND 4.0 permits a full-frame preview while Instagram export requires separate terms', () => {
  const [original] = parseOriginalPage(script({ '@type': 'ImageObject', contentUrl: '/exact.jpg', name: 'Photo of a staircase', creator,
    license: 'https://creativecommons.org/licenses/by-nd/4.0/deed.pt-br' }), source);
  const photo = { ...original, vision: true, fileState: 'verified' as const, relevance: 'exact' as const };
  assert.equal(canPreview(photo), true);
  assert.equal(canPreview({ ...photo, creator: '' }), false);
  assert.equal(canPreview({ ...photo, rights: { ...photo.rights, kind: 'lead' } }), false);
  assert.equal(canPreview({ ...photo, rights: { ...photo.rights, flags: ['Separate permission required'] } }), false);
  assert.equal(imageRights(photo, true).edits, false);
  assert.match(imageRights(photo, true).reason, /unmodified reproduction with credit/);
});

test('a direct publication channel supplies item links without pulling navigation or syndication', () => {
  const items = channelItems('<main><article><h2><a href="/ideas/the-old-weather-dial">The weather dial people built at home</a></h2>' +
    '<p>A local repair shop swapped the original face.</p></article><h2><a href="/topics/design">This is a generic taxonomy</a></h2>' +
    '<h2><a href="https://other.example.org/story">This is an outside publication</a></h2></main>', 'https://culture.example.org/');
  assert.deepEqual(items, [{ url: 'https://culture.example.org/ideas/the-old-weather-dial', title: 'The weather dial people built at home',
    excerpt: 'A local repair shop swapped the original face.' }]);
});

test('reusable catalogue fallback requires exact original identity, image dimensions and item rights', async t => {
  const http = new PublicHttp([], 'test-contact');
  const source = new OriginalSources(http);
  const subject = { ...idea, kind: 'object' as const, subject: 'The Alder foot timer', aliases: [], date: '1994' };
  const item = (title: string, name: string, width: number, grant: string) => ({ title: 'File:' + title + '.jpg', imageinfo: [{ width, height: 1000,
    url: 'https://upload.wikimedia.org/wikipedia/commons/a/a0/' + title + '.jpg', extmetadata: {
      ObjectName: { value: name }, DateTimeOriginal: { value: '1994' }, Artist: { value: 'Documented photographer' },
      LicenseUrl: { value: grant }, ImageDescription: { value: 'The catalogue identifies the photographed object.' },
    } }] });
  t.mock.method(http, 'json', async (url: URL) => {
    assert.match(url.searchParams.get('gsrsearch') || '', /"The Alder foot timer"/);
    return { query: { pages: [item('Eligible', subject.subject, 1200, deed), item('Small', subject.subject, 240, deed),
      item('Wrong', 'A similar foot timer', 1200, deed), item('No-rights', subject.subject, 1200, '')] } };
  });
  const records = await source.reusableCatalogue(subject, false);
  assert.equal(records.length, 1);
  assert.match(records[0].source, /File:Eligible/);
  assert.equal(records[0].creator, 'Documented photographer');
});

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

test('credited production frames, a poster and the creator portrait retain separate subjects without granting reuse', () => {
  const page = 'https://publication.example.org/features/come-to-brasil';
  const hero = '/wp-content/uploads/sites/3/2026/08/come-to-brazil-documentary-still.jpg';
  const html = `<meta property="og:image" content="${hero}">
    <div class="lead"><img src="${hero}?fit=840,630&amp;crop=2,3,4,5" alt="Come to Brasil film still"></div>
    <article><h1>Come to Brasil is now a documentary</h1>
    <figure class="wp-block-image"><img alt="Come to Brazil doc" src="/wp-content/uploads/sites/3/2026/08/Delivery.Still033.png?fit=675,380"><figcaption>Courtesy of Lina Abascal</figcaption></figure>
    <figure><img alt="Official poster for Come to Brasil" src="poster.jpg"><figcaption>Artwork supplied by the filmmaker.</figcaption></figure>
    <figure><img alt="Portrait of the director of Come to Brasil" src="director.jpg"><figcaption>Lina Abascal, director of the film.</figcaption></figure>
    <figure><img alt="Still from a different film" src="wrong.jpg"><figcaption>Courtesy of Lina Abascal</figcaption></figure></article>`;
  const subject = { ...idea, subject: 'Come to Brasil documentary on superfans', aliases: ['Come to Brasil'], date: '2026',
    place: 'Rio de Janeiro', kind: 'event' as const };
  const records = parseOriginalPage(html, page);
  const frames = records.map(record => ({ ...record, ...identify(subject, record) }));
  assert.deepEqual(frames.map(record => record.visualRelation?.role), ['primary', 'primary', 'supporting', 'supporting', undefined]);
  assert.equal(frames[0].imageUrl, new URL(hero, page).href);
  assert.match(frames[1].imageUrl!, /Still033\.png$/);
  assert.match(frames[1].alternateFiles?.[0] || '', /\?fit=/);
  assert.equal(frames[1].creator, 'Lina Abascal');
  assert.equal(frames[1].creditRole, 'courtesy');
  assert.equal(frames[4].relevance, 'uncertain');
  assert.equal(imageRights({ ...frames[1], vision: true }, true).status, 'research');
  assert.equal(canPreview({ ...frames[1], vision: true }), false);
  assert.equal(identify(subject, { ...frames[4], visualType: undefined, title: 'Come to Brasil fans at a music venue' }).relevance, 'uncertain');
});

test('an original film page preserves production identity for a pitch about everyday life', () => {
  const production = 'https://director.example.org/en/films/a-small-thing/';
  const subject = { ...idea, title: 'The objects we carry on city walks', subject: 'Pocket keepsakes on New York streets',
    kind: 'place' as const, aliases: ['New York'], sources: [{ url: production, title: 'A Small Thing — Director', evidence: 'A short film about keepsakes.' }] };
  const phrase = { ...fixturePhoto(subject, 0), title: 'A small thing you can do for your plants',
    description: 'Dew drops on a houseplant', source: 'https://www.flickr.com/photos/example/0123456/', sourceTitle: 'A small thing you can do for your plants' };
  assert.equal(visualSearchPlan(subject, false).identity, 'A Small Thing');
  assert.equal(identify(subject, phrase).relevance, 'rejected');

  const [official] = parseOriginalPage('<meta property="og:image" content="frame.jpg"><main class="film-page"><h1>A Small Thing</h1>' +
    script({ '@type': 'VideoObject', name: 'A Small Thing', thumbnailUrl: 'frame.jpg' }) + '</main>', production);
  assert.equal(identify(subject, official).relevance, 'exact');
  assert.equal(imageRights({ ...official, ...identify(subject, official), vision: true }, true).status, 'research');
  assert.equal(identify(subject, { ...official, productionTitle: 'A Small Thing Returns' }).relevance, 'rejected');

  const neighborhood = { ...subject, sources: [...subject.sources,
    { url: 'https://paper.example.org/local', title: 'Street corners', evidence: 'A report from the neighborhood.' }] };
  assert.notEqual(visualSearchPlan(neighborhood, false).identity, 'A Small Thing');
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
  assert.equal(asset.imageUrl, 'https://iiif.micr.io/AbcDE/full/!1800,1800/0/default.jpg');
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

test('a credited item can permit a private thumbnail while retaining publication and third-party restrictions', () => {
  const item = { '@type': 'ImageObject', contentUrl: '/press-frame.jpg', name: 'A credited frame', creator,
    copyrightNotice: 'All rights reserved. Permission required for publication.',
    usageInfo: 'You may display this image as a thumbnail for private research.' };
  const photo = (override = {}) => ({ ...parseOriginalPage(script({ ...item, ...override }), source)[0],
    relevance: 'exact' as const, vision: true, fileState: 'verified' as const });
  assert.equal(canPreview(photo()), true);
  assert.equal(imageRights(photo(), true).status, 'attention');
  assert.equal(canPreview(photo({ copyrightNotice: 'All rights reserved. Copyright held by another photographer.' })), false);
  assert.equal(canPreview(photo({ usageInfo: 'Thumbnail available. Permission required for private research.' })), false);
  assert.equal(canPreview({ ...photo(), source: source + '/related' }), false);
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
        url: 'https://upload.wikimedia.org/wikipedia/commons/a/ac/Named_cultural_object.jpg', width: 2400, height: 1600,
        thumburl: 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ac/Named_cultural_object.jpg/1600px-Named_cultural_object.jpg',
        extmetadata: { ObjectName: field('Named cultural object'), Artist: field('Original maker'), LicenseUrl: field(deed) },
      }] }] } };
    },
  } as PublicHttp);
  const [asset] = await instance.originals('https://commons.wikimedia.org/wiki/File:Named_cultural_object.jpg', 'Named cultural object');
  assert.equal(asset.creator, 'Original maker');
  assert.equal(asset.sourceSize?.width, 2400);
  assert.equal(imageRights({ ...asset, relevance: 'exact' }, true).status, 'ready');
});

test('an oversized Commons item uses only a matching official rendition and keeps its reuse terms', async t => {
  const http = new PublicHttp([], 'test-contact');
  const file = 'https://upload.wikimedia.org/wikipedia/commons/a/ac/Street_clock.jpg';
  const derivative = 'https://thumb.wikimedia.org/wikipedia/commons/thumb/a/ac/Street_clock.jpg/1920px-Street_clock.jpg';
  const address = 'https://commons.wikimedia.org/wiki/File:Street_clock.jpg';
  let thumburl = derivative;
  t.mock.method(http, 'json', async () => ({ query: { pages: [{ title: 'File:Street clock.jpg', imageinfo: [{
    url: file, width: 6000, height: 4000, size: 8_000_000, thumburl, thumbwidth: 1600, thumbheight: 1067,
    extmetadata: { Artist: { value: 'Original maker' }, LicenseShortName: { value: 'CC BY-SA 4.0' } },
  }] }] } }));
  const instance = new OriginalSources(http);
  const [photo] = await instance.originals(address, 'Street clock');
  assert.equal(photo.imageUrl, derivative);
  assert.deepEqual(photo.sourceSize, { width: 1600, height: 1067 });
  assert.equal(photo.rights.url, address);
  assert.equal(imageRights({ ...photo, relevance: 'exact' }, true).status, 'research');
  thumburl = derivative.replace('/a/ac/Street_clock.jpg/', '/b/bd/Other_clock.jpg/');
  const [withoutDerivative] = await instance.originals(address, 'Street clock');
  assert.equal(withoutDerivative.imageUrl, file);
  assert.deepEqual(withoutDerivative.alternateFiles, []);
});

test('Openverse prioritizes subject-specific original-file hints without treating index reuse claims as evidence', async t => {
  const instance = new OriginalSources(new PublicHttp([], 'test'));
  const portrait = 'https://studio.example.org/works/arcade-cabinet';
  const jpeg = 'https://studio.example.org/full/cabinet.jpg';
  t.mock.method(instance.http, 'json', async (url: URL) => {
    assert.equal(url.searchParams.get('page_size'), '16');
    return { results: [
      { foreign_landing_url: source, title: 'Unrelated poster', width: 120, height: 80, license: 'by' },
      { foreign_landing_url: 'https://pixabay.com/stock', title: 'Arcade cabinet', width: 1600, height: 1600 },
      { foreign_landing_url: portrait, title: 'Arcade cabinet', creator, width: 1400, height: 1600, url: jpeg, license: 'by', license_url: deed },
    ] };
  });
  const received: import('../server/providers/sources.ts').IndexHint[] = [];
  assert.deepEqual(await instance.searchIndex('arcade cabinet brochure', 'Arcade cabinet', undefined, hints => received.push(...hints)), [portrait]);
  assert.deepEqual(received[0], { landing: portrait, file: jpeg, dimensions: { width: 1400, height: 1600 } });
  t.mock.method(instance.http, 'get', async () => ({ url: portrait, contentType: 'text/html', bytes: Buffer.from(
    script({ '@type': 'ImageObject', name: 'Arcade cabinet', contentUrl: jpeg, creator }),
  ) }));
  const [asset] = await instance.originals(portrait, 'Arcade cabinet');
  assert.equal(imageRights({ ...asset, relevance: 'exact', vision: true }, true).status, 'research');
});

test('public Flickr variants keep the photo identity and never generate larger-size secrets', async t => {
  const item = 'https://www.flickr.com/photos/original/12345/';
  const size = item + 'sizes/l/';
  const small = 'https://live.staticflickr.com/1/12345_asdf_b.jpg';
  const large = 'https://live.staticflickr.com/1/12345_separate_h.jpg';
  const foreign = 'https://live.staticflickr.com/1/22222_other_k.jpg';
  const instance = new OriginalSources(new PublicHttp([], 'test'));
  const requests: string[] = [];
  t.mock.method(instance.http, 'get', async (url: string) => {
    requests.push(url);
    const html = url === size ? `<img src="${large}" width="1600"><img src="${foreign}" width="2048">` :
      `<meta property="og:title" content="The studio on Thursday"><meta name="author" content="${creator}">` +
      `<meta property="og:image" content="${small}"><a href="${size}">See sizes</a><a rel="license" href="${deed}">CC BY</a>`;
    return { url, contentType: 'text/html', bytes: Buffer.from(html) };
  });
  const [asset] = await instance.originals(item, 'The studio on Thursday');
  assert.deepEqual(requests, [item, size]);
  assert.equal(asset.imageUrl, large);
  assert.deepEqual(asset.alternateFiles, [small]);
  assert.equal(imageRights({ ...asset, relevance: 'exact', vision: true }, true).status, 'ready');
  const footerOnly = flickrOriginal(`<meta property="og:title" content="Picture"><meta property="og:image" content="${small}">` +
    `<footer><a rel="license" href="${deed}">Website licence</a></footer>`, item)!;
  assert.equal(footerOnly.rights.kind, 'lead');
});

test('Flickr credit can come from the exact original oEmbed record without inheriting rights for a depicted installation', async t => {
  const item = 'https://www.flickr.com/photos/maker/12345/';
  const author = 'https://www.flickr.com/photos/maker/';
  const jpeg = 'https://live.staticflickr.com/1/12345_asdf_b.jpg';
  const http = new PublicHttp([], 'fixture@example.org');
  let file = 'https://live.staticflickr.com/1/22222_wrong_b.jpg';
  t.mock.method(http, 'get', async () => ({ url: item, contentType: 'text/html', bytes: Buffer.from(
    '<meta property="og:title" content="The Light Study installation"><meta property="og:image" content="' + jpeg + '">' +
    '<main><a href="/photos/maker/">Back to photostream</a><a rel="license" href="' + deed + '">CC BY</a></main>',
  ) }));
  t.mock.method(http, 'json', async (url: URL) => {
    assert.equal(url.pathname, '/services/oembed/');
    assert.equal(url.searchParams.get('url'), item);
    return { type: 'photo', url: file, author_name: 'Credited account', author_url: author };
  });
  const sources = new OriginalSources(http);
  const [wrong] = await sources.originals(item, 'Light Study');
  assert.equal(wrong.creator, '');
  assert.equal(imageRights({ ...wrong, relevance: 'exact', creator: 'Back to photostream' }, true).status, 'attention');
  file = jpeg;
  const [record] = await sources.originals(item, 'Light Study');
  assert.equal(record.creator, 'Credited account');
  assert.equal(record.creatorContact, author);
  assert.equal(imageRights({ ...record, relevance: 'exact' }, true).status, 'ready');
  const protectedWork = preserveArtworkRights({ ...idea, kind: 'artwork', subject: 'Light Study' }, { ...record, relevance: 'exact' });
  assert.equal(imageRights(protectedWork, true).status, 'attention');
});

test('a numbered source frame finds documented siblings without inheriting its licence', async t => {
  const base = 'https://commons.wikimedia.org/wiki/File:';
  const first = 'Alder_Timer_At_The_Fair_1.jpg';
  const second = 'Alder_Timer_At_The_Fair_2.jpg';
  const http = new PublicHttp([], 'fixture@example.org');
  t.mock.method(http, 'json', async (url: URL) => {
    assert.equal(url.searchParams.get('gaiprefix'), 'Alder Timer At The Fair ');
    return { query: { pages: [first, second, 'Different_work_3.jpg'].map((file, index) => ({
      title: 'File:' + file.replace(/_/g, ' '),
      imageinfo: [{ url: 'https://upload.wikimedia.org/wikipedia/commons/ab/' + file, width: 1280, height: 1440,
        extmetadata: index ? {} : { LicenseShortName: { value: 'CC0' } } }],
    })) } };
  });
  const [candidate, ...others] = await new OriginalSources(http).neighbouringFrames(base + first);
  assert.equal(candidate.source, base + second);
  assert.equal(candidate.rights.license, '');
  assert.equal(others.length, 0);
});

test('IIIF selections request bounded derivatives and require reuse on the specific image body', () => {
  const service = 'https://images.example.org/iiif/illustration';
  const illustration = { type: 'Image', id: service + '/full/max/0/default.jpg', width: 1200, height: 3000,
    service: [{ type: 'ImageService3', id: service }], rights: deed };
  const manifest = {
    '@context': 'https://iiif.io/api/presentation/3/context.json', type: 'Manifest', label: { en: ['Original design'] }, rights: deed,
    metadata: [{ label: { en: ['Artist'] }, value: { en: [creator] } }],
    items: [{ items: [{ items: [{ motivation: 'painting', body: { type: 'Choice', items: [illustration,
      { type: 'Image', id: service + '/alternate.jpg', width: 800, height: 1400 },
      { ...illustration, service: [{ type: 'ImageService3', id: service, service: [{ type: 'AuthAccessService2' }] }] },
    ] } }] }] }],
  };
  const [published, research, ...additional] = parseManifest(manifest, 'https://publisher.example.org/manifest');
  assert.deepEqual(additional, []);
  assert.equal(published.imageUrl, service + '/full/720,/0/default.jpg');
  assert.deepEqual(published.alternateFiles, [illustration.id]);
  assert.equal(imageRights({ ...published, relevance: 'exact', vision: true }, true).status, 'ready');
  assert.equal(imageRights({ ...research, relevance: 'exact', vision: true }, true).status, 'research');
});

test('Internet Archive item data finds public original images without inheriting uploader reuse assertions', async t => {
  const root = 'https://archive.org/details/local-club-poster';
  const instance = new OriginalSources(new PublicHttp([], 'test'));
  t.mock.method(instance.http, 'json', async (url: URL) => {
    assert.equal(url.href, 'https://archive.org/metadata/local-club-poster');
    return {
      metadata: { identifier: 'local-club-poster', title: 'Local club poster', mediatype: 'image', creator, licenseurl: deed },
      files: [{ name: 'original scan.jpg', source: 'original', size: '49001', width: '1200', height: '1750' },
        { name: '__ia_thumb.jpg', source: 'original' }, { name: 'restricted.jpg', source: 'original', private: 'true' },
        { name: 'derived.jpg', source: 'derivative' }, { name: '../odd.jpg', source: 'original' }],
    };
  });
  const [asset, ...others] = await instance.originals(root, 'Local club poster');
  assert.deepEqual(others, []);
  assert.equal(asset.imageUrl, 'https://archive.org/download/local-club-poster/original%20scan.jpg');
  assert.deepEqual(asset.sourceSize, { width: 1200, height: 1750 });
  assert.equal(asset.rights.kind, 'lead');
});

test('generic catalogue titles need an identifying detail, maker and context, or a distinct record identifier', () => {
  const object = { ...idea, kind: 'object' as const, subject: 'Vase', aliases: ['Vase'], date: '1921', place: 'Recife', context: [creator] };
  const photo = { ...fixturePhoto(object, 0), date: '1921', title: 'Vase', description: '', creator };
  assert.equal(identify(object, photo).relevance, 'uncertain');
  assert.equal(identify(object, { ...photo, description: 'From Recife' }).relevance, 'exact');
  assert.equal(identify({ ...object, aliases: ['RR 1921 A42'] }, { ...photo, description: 'Object RR 1921 A42' }).relevance, 'exact');
  const film = { ...object, subject: 'Dinner Series, a Brazilian short directed by Andre Ferreira', aliases: ['Dinner Series'], date: '2025', context: ['Andre Ferreira'] };
  const tabletop = { ...photo, date: '2014', title: 'Dinner Series 29', description: 'Place settings and ceramics in Massachusetts' };
  assert.equal(identify(film, tabletop).relevance, 'uncertain');
  assert.equal(identify(film, { ...tabletop, title: film.subject, date: '2025' }).relevance, 'exact');
  const [render] = parseOriginalPage(script({ '@type': 'ImageObject', name: 'Concept render of an auditorium', contentUrl: '/view.jpg' }), source);
  assert.equal(render.medium, 'concept-render');
});

test('a short product designation routes image research without publisher wording, country or release year', async t => {
  const subject = { ...idea, kind: 'object' as const, subject: 'Nokia 7600 fashion handset',
    aliases: [], place: 'Helsinki, Finland', date: '2003', context: [] };
  assert.equal(visualSearchPlan(subject, false).query, 'Nokia 7600');
  const record = 'https://www.finna.fi/Record/example.esine%3A100';
  const http = new PublicHttp([], 'fixture-test-contact');
  t.mock.method(http, 'json', async (url: URL) => {
    if (url.pathname.endsWith('/search')) {
      assert.equal(url.searchParams.get('lookfor'), '"Nokia 7600"');
      return { records: [{ id: 'example.esine:100' }] };
    }
    assert.equal(url.searchParams.get('id'), 'example.esine:100');
    return { records: [{ id: 'example.esine:100', title: 'Matkapuhelin Nokia 7600', imagesExtended: [{
      urls: { large: '/Cover/Show?size=large&id=example.esine%3A100', medium: '/Cover/Show?size=medium&id=example.esine%3A100' },
      rights: { copyright: 'CC BY 4.0' },
    }, {
      urls: { large: '/Cover/Show?size=large&id=other-image' },
    }], nonPresenterAuthors: [{ name: 'Aino Fixture', role: 'valokuvaaja' }] }] };
  });
  const library = new OriginalSources(http);
  assert.deepEqual(await library.searchArchive(subject), [record]);
  const [original, other] = await library.originals(record, subject.subject);
  assert.equal(identify(subject, original).relevance, 'exact');
  assert.equal(original.creator, 'Aino Fixture');
  assert.match(original.alternateFiles?.[0] || '', /size=medium/);
  assert.equal(imageRights({ ...original, relevance: 'exact' }, true).status, 'ready');
  assert.equal(imageRights({ ...other, relevance: 'exact' }, true).status, 'research');
  assert.equal(identify(subject, { ...original, title: 'Matkapuhelin Nokia 7601', description: 'The successor to the Nokia 7600.' }).relevance, 'rejected');
});

test('publisher caption, signed responsive file and ImageObject remain attached to a single frame', () => {
  const publisher = 'https://culture.example.org/a-photo-gallery';
  const low = 'https://cdn.example.org/cloud/water.jpg?width=400';
  const high = 'https://cdn.example.org/cloud/water.jpg?width=1440';
  const images = parseOriginalPage('<article><h1>A terminal salute</h1><figure class="content-media"><picture>' +
    '<source srcset="' + low + ' 400w, ' + high + ' 1440w"><img src="' + low + '" alt="Water arch at the terminal"></picture>' +
    '<div class="content-media__description">Airport firefighters form a water arch over a jet.</div><p class="photo-credit">Fixture Camera</p>' +
    '</figure></article>' + script({ '@type': 'NewsArticle', image: { '@type': 'ImageObject', url: low, dateCreated: '2026-06-01' } }), publisher);
  assert.equal(images.length, 1);
  assert.equal(images[0].imageUrl, high);
  assert.equal(images[0].date, '2026-06-01');
  assert.match(images[0].description, /firefighters/);
  assert.equal(images[0].creator, 'Fixture Camera');
  assert.equal(imageRights({ ...images[0], relevance: 'exact' }, true).status, 'research');
});

test('an originating file page can recover exact metadata when the catalogue API omits the item', async t => {
  const address = 'https://commons.wikimedia.org/wiki/File:Alder-foot-timer.jpg';
  const http = new PublicHttp([], 'fixture-test-contact');
  t.mock.method(http, 'json', () => Promise.resolve({ query: { pages: [] } }));
  t.mock.method(http, 'get', () => Promise.resolve({ url: address, contentType: 'text/html', bytes: Buffer.from(
    '<div id="file"><a href="https://upload.wikimedia.org/wikipedia/commons/c/c6/Alder-foot-timer.jpg"><img src="/thumbnail"></a></div>' +
    '<table><tr><td id="fileinfotpl_desc">Description</td><td>Alder foot timer</td></tr>' +
    '<tr><td id="fileinfotpl_aut">Author</td><td>Aino Fixture</td></tr></table>' +
    '<div class="licensetpl"><a href="https://creativecommons.org/publicdomain/zero/1.0/">CC0</a></div>',
  ) }));
  const [file] = await new OriginalSources(http).originals(address, 'Alder foot timer');
  assert.match(file.imageUrl || '', /upload\.wikimedia\.org/);
  assert.equal(file.creator, 'Aino Fixture');
  assert.equal(imageRights({ ...file, relevance: 'exact' }, true).status, 'ready');
});

test('an exact single-frame gallery declaration binds the thumbnail to the larger original', () => {
  const html = '<article><h1>A portable timer</h1><figure><a class="w-lightbox"><img src="/small.jpg" alt="Alder timer">' +
    '<script class="w-json" type="application/json">{"items":[{"type":"image","url":"/original.jpg","width":1800}]}</script>' +
    '</a><figcaption>Alder timer switch</figcaption></figure></article>';
  const [photo] = parseOriginalPage(html, 'https://publisher.example.org/alder-timer');
  assert.equal(photo.imageUrl, 'https://publisher.example.org/original.jpg');
  assert.deepEqual(photo.alternateFiles, ['https://publisher.example.org/small.jpg']);
  assert.equal(imageRights({ ...photo, relevance: 'exact' }, true).status, 'research');
});

test('a publisher credit leads to the exact photo record with independent reuse evidence', async t => {
  const publication = 'https://publisher.example.org/editorial/a-street-game';
  const original = 'https://www.loc.gov/item/fixture-original/';
  const unrelated = 'https://www.loc.gov/item/fixture-unrelated/';
  const full = 'https://tile.loc.gov/storage-services/service/pnp/a-street-game.jpg';
  const http = new PublicHttp([], 'fixture@example.org');
  t.mock.method(http, 'get', async () => ({ url: publication, contentType: 'text/html', bytes: Buffer.from(
    '<article><a href="' + unrelated + '">An unrelated archive reference</a><figure><img src="/small.jpg" alt="A street game">' +
    '<figcaption>Hand-painted jerseys. Original image courtesy of <a href="' + original + '">the catalogue</a>.</figcaption></figure></article>',
  ) }));
  const requests: string[] = [];
  t.mock.method(http, 'json', async (url: URL) => {
    requests.push(url.pathname);
    return { item: { title: 'A street game with hand-painted jerseys', date: '1905', contributors: ['The photographer'],
      image_url: [full], rights_advisory: 'This photograph is in the public domain.' } };
  });
  const results = await new OriginalSources(http).originals(publication, 'A street game with hand-painted jerseys');
  assert.deepEqual(requests, ['/item/fixture-original/']);
  const archived = results.find(asset => asset.source === original);
  assert.equal(archived?.imageUrl, full);
  assert.equal(imageRights({ ...archived!, relevance: 'exact' }, true).status, 'ready');
  assert.equal(results.find(asset => asset.source === publication)?.rights.kind, 'lead');
});

test('a linked collection gallery distinguishes numbered runway views from a generic editorial cover', async t => {
  const page = 'https://runway.example.org/fashion-shows/spring-2025/dara-lane';
  const gallery = page + '/slideshow/collection';
  const http = new PublicHttp([], 'fixture@example.org');
  t.mock.method(http, 'get', async (url: string) => ({ url, contentType: 'text/html', bytes: Buffer.from(url === page
    ? '<article><h1>Dara Lane Spring 2025</h1><img src="cover.jpg" alt="Magazine cover">' +
      `<a href="${gallery}">View all looks</a></article>`
    : '<article><h1>Dara Lane Spring 2025</h1><figure><img alt="Look 1" src="1.jpg"></figure>' +
      '<figure><img alt="Look 2" src="2.jpg"></figure></article>') }));
  const records = await new OriginalSources(http).originals(page, 'Dara Lane Spring 2025', false, ['Dara Lane']);
  const looks = records.filter(record => record.documentedCollection === gallery);
  assert.deepEqual(looks.map(record => record.catalogueItem), ['look-1', 'look-2']);
  assert.ok(looks.every(record => record.description.includes('Dara Lane Spring 2025') && record.rights.kind === 'lead'));
});

test('compact local catalogue search recovers a named original when the API gateway is unavailable', async t => {
  const title = 'File:Orelhão at the corner.jpg';
  const landing = 'https://commons.wikimedia.org/wiki/' + encodeURI(title.replaceAll(' ', '_'));
  const file = 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Orelh%C3%A3o_at_the_corner.jpg';
  const http = new PublicHttp([], 'fixture@example.org');
  const seen: string[] = [];
  t.mock.method(http, 'json', async (url: URL) => {
    const term = url.searchParams.get('gsrsearch');
    if (term) seen.push(term);
    throw new Error('catalogue API temporarily unavailable');
  });
  t.mock.method(http, 'get', async (url: string) => ({
    url, contentType: 'text/html', bytes: Buffer.from(url.startsWith(landing)
      ? '<main><div id="file"><a href="' + file + '">Original file</a></div><table><tr><td id="fileinfotpl_aut">Author</td><td>Original Photographer</td></tr>' +
        '<tr><td id="fileinfotpl_date">Date</td><td><time datetime="2008-02-14">14 February 2008</time></td></tr></table>' +
        '<div class="licensetpl"><span class="licensetpl_link">https://creativecommons.org/licenses/by/2.0</span></div></main>'
      : '<main><div class="mw-search-result-heading"><a href="' + landing + '">Named original</a></div></main>'),
  }));
  const idea = { title: 'The orange shape on the street', subject: 'Brazilian public payphone hood', aliases: ['Public telephone design of the 1970s', 'Orelhão'],
    kind: 'object' as const, date: '1972 onward', place: 'Brazil', context: [], angle: 'A street object.', sources: [],
    visuals: { note: 'The complete hood', strength: 'promising' as const, leads: [] } };
  const results = await new OriginalSources(http).reusableCatalogue(idea, true);
  assert.equal(seen[0], '"Orelhão"');
  assert.equal(results.length, 1);
  assert.equal(results[0].imageUrl, file);
  assert.equal(results[0].creator, 'Original Photographer');
  assert.equal(results[0].date, '2008-02-14');
  assert.match(results[0].rights.license, /\/by\/2.0/);
  assert.equal(imageRights({ ...results[0], relevance: 'exact' }, true).status, 'ready');
});

test('Commons category item labels bridge languages without admitting other categories or adding rights', async t => {
  const http = new PublicHttp([], 'test-contact');
  const subject = { ...idea, kind: 'object' as const, subject: 'Lanterne de rivage', aliases: [] };
  const file = (name: string, category: string, licence: string, description = '') => ({ title: 'File:' + name + '.jpg', imageinfo: [{
    width: 3000, height: 2000, url: 'https://upload.wikimedia.org/wikipedia/commons/a/a0/' + name.replaceAll(' ', '_') + '.jpg',
    extmetadata: { Artist: { value: 'Test photographer' }, LicenseShortName: { value: licence }, Categories: { value: category },
      ImageDescription: { value: description } },
  }] });
  const queries: string[] = [];
  const request = t.mock.method(http, 'json', async (address: URL) => {
    if (address.searchParams.get('prop') === 'pageprops') {
      assert.equal(address.searchParams.get('titles'), 'Category:Coast lanterns');
      return { query: { pages: [{ title: 'Category:Coast lanterns', ns: 14, pageprops: { wikibase_item: 'Q123' } }] } };
    }
    if (address.searchParams.get('action') === 'wbgetentities') {
      assert.equal(address.searchParams.get('ids'), 'Q123');
      return { entities: { Q123: { labels: { en: { value: 'Coast lantern' }, fr: { value: 'Lanterne de rivage' } } } } };
    }
    const phrase = address.searchParams.get('gsrsearch') || '';
    queries.push(phrase);
    const pages = [file('Coast lantern at the port', 'Coast lanterns', 'CC BY-SA 4.0'),
      file('Coast lantern game cover', 'Board games', 'CC BY 2.0')];
    if (phrase === '"Coast lantern"') pages.push(file('Portrait on the beach', 'Portraits', 'CC BY 2.0', 'A portrait exhibited near a Lanterne de rivage.'));
    return { query: { pages } };
  });
  const records = await new OriginalSources(http).reusableCatalogue(subject, false, true);
  assert.equal(request.mock.calls.length, 4);
  assert.deepEqual(queries, ['"Lanterne de rivage"', '"Coast lantern"']);
  assert.deepEqual(records.map(record => record.title), ['Coast lantern at the port']);
  assert.equal(identify(subject, records[0]).relevance, 'exact');
  assert.equal(imageRights({ ...records[0], relevance: 'exact' }, true).status, 'research');
});

test('a short ambiguous alias does not displace the primary catalogue concept', async t => {
  const http = new PublicHttp([], 'test-contact');
  const subject = { ...idea, kind: 'object' as const, subject: 'Jogo de discos', aliases: ['jogo de mesa'] };
  const photo = (title: string, category: string) => ({ title: 'File:' + title + '.jpg', imageinfo: [{ width: 3000, height: 2000,
    url: 'https://upload.wikimedia.org/wikipedia/commons/a/a0/' + title.replaceAll(' ', '_') + '.jpg', extmetadata: {
      Categories: { value: category }, Artist: { value: 'Test photographer' }, LicenseShortName: { value: 'CC BY 2.0' },
    } }] });
  const queries: string[] = [];
  t.mock.method(http, 'json', async (url: URL) => {
    if (url.searchParams.get('prop') === 'pageprops') return { query: { pages: [
      { ns: 14, title: 'Category:Disc toss', pageprops: { wikibase_item: 'Q1' } },
      { ns: 14, title: 'Category:Table games', pageprops: { wikibase_item: 'Q2' } },
    ] } };
    if (url.searchParams.get('action') === 'wbgetentities') return { entities: {
      Q1: { labels: { pt: { value: 'Jogo de discos' }, en: { value: 'Disc toss' } } },
      Q2: { labels: { pt: { value: 'Jogo de mesa' }, en: { value: 'Table games' } } },
    } };
    queries.push(url.searchParams.get('gsrsearch') || '');
    return { query: { pages: [photo('Disc toss', 'Disc toss'), photo('Table game instructions', 'Table games')] } };
  });
  const found = await new OriginalSources(http).reusableCatalogue(subject, true, true);
  assert.equal(queries[0], '"Jogo de discos"');
  assert.deepEqual(found.map(photo => photo.title), ['Disc toss']);
  assert.equal(identify(subject, found[0]).relevance, 'exact');
});

test('the secondary original index slot uses known resolution instead of result order', () => {
  const page = 'https://commons.wikimedia.org/wiki/File:';
  const hit = (name: string, width: number, height: number) => ({ page: page + name.replaceAll(' ', '_') + '.jpg',
    file: '', title: name, creator: '', tags: '', dimensions: { width, height } });
  const { secondary } = rankImageResults([hit('Facet tumbler mini', 320, 240), hit('Facet tumbler at the workshop', 3000, 2000)],
    'Facet tumbler', '', true);
  assert.deepEqual(secondary, [page + 'Facet_tumbler_at_the_workshop.jpg']);
});

test('a cited topic page can lead to the independently credited original without inheriting article rights', async t => {
  const article = 'https://pt.wikipedia.org/wiki/Relogio_de_pes';
  const landing = 'https://commons.wikimedia.org/wiki/File:Foot_timer_workshop.jpg';
  const original = 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Foot_timer_workshop.jpg';
  const http = new PublicHttp([], 'test-contact');
  const request = t.mock.method(http, 'json', async (address: URL) => address.hostname === 'pt.wikipedia.org' ? {
    query: { pages: [
      { title: 'File:Foot timer workshop.jpg', imagerepository: 'shared', imageinfo: [{ descriptionurl: landing, url: original }] },
      { title: 'File:Foot timer advertisement.jpg', imagerepository: 'local', imageinfo: [{ descriptionurl: landing, url: original }] },
      { title: 'File:Generic banner.jpg', imagerepository: 'shared', imageinfo: [{ descriptionurl: 'https://commons.wikimedia.org/wiki/File:Generic_banner.jpg', url: original }] },
    ] },
  } : { query: { pages: [{ title: 'File:Foot timer workshop.jpg', imageinfo: [{ url: original, width: 2200, height: 1600,
    extmetadata: { Artist: { value: 'Item creator' }, LicenseShortName: { value: 'CC BY 2.0' } } }] }] } });
  const records = await new OriginalSources(http).originals(article, 'Relógio de pés', false, ['Foot timer']);
  assert.equal(request.mock.callCount(), 2);
  assert.deepEqual(records.map(record => [record.source, record.imageUrl, record.creator]), [[landing, original, 'Item creator']]);
});

test('credited collection inventory numbers resolve to individually licensed museum leaves', async t => {
  const source = 'https://publicdomainreview.org/collection/a-travelling-wardrobe/';
  const number = 'RP-P-OB-12.345';
  const museum = 'https://www.rijksmuseum.nl/en/collection/' + number;
  const http = new PublicHttp([], 'fixture@example.org');
  const id = (number: number) => 'https://id.rijksmuseum.nl/' + number;
  t.mock.method(http, 'get', async (url: string) => ({
    url,
    contentType: 'text/html',
    bytes: Buffer.from(url === source
      ? '<main><h1>A travelling wardrobe</h1><img alt="Rijksmuseum logo" src="/sources/rijksmuseum.jpg">' +
        '<img alt="Print of a coat" src="https://pdr-assets.b-cdn.net/collections/a-travelling-wardrobe/' + number + '.jpg">' +
        '<img alt="Publisher logo" src="/static/pdr-logo.png"></main>'
      : '<main><h1>Coat with broad pleats</h1><h2>Copyright</h2><a href="https://creativecommons.org/publicdomain/mark/1.0/">Public domain</a>' +
        '<h2>Credits</h2><a href="' + id(100) + '">Item here</a></main>'),
  }));
  t.mock.method(http, 'json', async (url: URL) => {
    if (url.pathname === '/100') return { id: id(100), shows: [{ id: id(200), type: 'VisualItem' }] };
    if (url.pathname === '/200') return { id: id(200), digitally_shown_by: [{ id: id(300), type: 'DigitalObject' }] };
    return { id: id(300), access_point: [{ id: 'https://iiif.micr.io/AbcDE/full/max/0/default.jpg' }] };
  });
  const records = await new OriginalSources(http).originals(source, 'A travelling wardrobe');
  const original = records.find(record => record.source === museum);
  assert.equal(original?.catalogueItem, number);
  assert.equal(original?.documentedCollection, source);
  assert.equal(original?.creator, '');
  assert.equal(original?.sourceName, 'Rijksmuseum');
  assert.match(original?.description || '', /A travelling wardrobe/);
  assert.equal(imageRights({ ...original!, relevance: 'exact' }, true).status, 'ready');
  assert.ok(!records.some(record => /pdr-logo|sources\/rijksmuseum/.test(record.imageUrl || '')));
});

test('the exact architecture project pairs gallery derivatives and credits without granting reuse', async t => {
  const page = 'https://www.archdaily.com/pt/123456/apartamento-do-parque';
  const base = 'https://images.adsttc.com/media/images/1234/aaaa/bbbb/cccc/dddd/eeee/';
  const medium = base + 'medium_jpg/galeria.jpg?42';
  const thumb = base + 'thumb_jpg/galeria.jpg?42';
  const photographer = 'https://www.archdaily.com/pt/photographer/example?ad_name=project-specs';
  const http = new PublicHttp([], 'fixture@example.org');
  t.mock.method(http, 'get', async () => ({ url: page, contentType: 'text/html', bytes: Buffer.from(
    '<main><h1>Apartamento do Parque / Example Arquitetura</h1><script type="application/ld+json">' +
    JSON.stringify({ '@type': 'Article', url: page, headline: 'Apartamento do Parque / Example Arquitetura', image: [medium] }) + '</script>' +
    '<a href="' + photographer + '">Bia Lima</a><img data-nr-picture-id="123" alt="Apartamento do Parque / Interior" data-src="' + thumb + '" src="placeholder"></main>',
  ) }));
  const [record, ...rest] = await new OriginalSources(http).originals(page, 'Apartamento do Parque');
  assert.equal(rest.length, 0);
  assert.equal(record.imageUrl, base + 'large_jpg/galeria.jpg?42');
  assert.deepEqual(record.alternateFiles, [medium, thumb]);
  assert.equal(record.creator, 'Bia Lima');
  assert.equal(record.creatorContact, photographer);
  assert.equal(imageRights({ ...record, relevance: 'exact', vision: true }, true).status, 'research');
});

test('local moving-image queries keep the performer and use the appropriate visual vocabulary', () => {
  const clip = { ...idea, kind: 'artwork' as const, subject: 'Gretchen in the Swish Swish lyric video',
    aliases: ['Gretchen', 'Swish Swish', 'Katy Perry Gretchen Swish Swish'] };
  const search = visualSearchPlan(clip, true).dedicatedQuery;
  assert.match(search, /"Swish Swish"/);
  assert.match(search, /gretchen/i);
  assert.match(search, /videoclipe/);
  assert.doesNotMatch(search, /document/);
});

test('named films, digital works and projects keep their identity ahead of broad geographic aliases', () => {
  const cases = [
    { subject: 'Come to Brasil documentary on superfans', title: 'Come to Brasil', kind: 'event' as const, aliases: ['Rio de Janeiro', 'Brasil', 'Come to Brasil'] },
    { subject: 'The Dancing Baby meme', title: 'The Dancing Baby', kind: 'object' as const, aliases: ['Internet', 'The Dancing Baby'] },
    { subject: 'The Weather Project by Olafur Eliasson', title: 'The Weather Project', kind: 'artwork' as const, aliases: ['London', 'The Weather Project'] },
    { subject: 'Stand by Me short film', title: 'Stand by Me', kind: 'artwork' as const, aliases: [] },
  ];
  for (const entry of cases) {
    const brief = { ...idea, ...entry, place: 'Rio de Janeiro, Brasil' };
    const plan = visualSearchPlan(brief, true);
    assert.equal(plan.identity, entry.title);
    assert.equal(plan.query, '"' + entry.title + '"');
    assert.ok(photoQueries(brief, '').every(query => query.includes('"' + entry.title + '"')));
    const wildlife = { ...fixturePhoto(brief, 0), title: 'Brazilian marmoset in Rio de Janeiro', description: 'A photograph of Brazilian wildlife near Rio.' };
    assert.equal(identify(brief, wildlife).relevance, 'rejected');
  }
});

test('the original player supplies production imagery and excludes adjacent film recommendations', () => {
  const page = 'https://cinema.example.org/films/night-dancers';
  const hero = 'https://media.example.org/night-dancers.jpg';
  const poster = 'https://media.example.org/night-dancers-frame.jpg';
  const html = '<meta property="og:image" content="' + hero + '"><main><article><h1>Scenes: Night Dancers</h1>' +
    '<div class="film-player"><video poster="' + poster + '"></video></div>' +
    '<a href="/films/other-film"><img src="/unrelated.jpg" alt="Another film"></a>' +
    '<section class="recommended-films"><img src="/advert.jpg" alt="Also watch"></section></article></main>' +
    '<script type="application/ld+json">' + JSON.stringify([
      { '@type': 'VideoObject', name: 'Scenes: Night Dancers', thumbnailUrl: hero, director: { name: 'Ana Ferreira' } },
      { '@type': 'NewsArticle', url: 'https://cinema.example.org/films/other-film', headline: 'Other film',
        image: { '@type': 'ImageObject', caption: 'Other film', contentUrl: 'https://media.example.org/other.jpg' } },
    ]) + '</script>';
  const frames = parseOriginalPage(html, page);
  assert.deepEqual(frames.map(frame => frame.imageUrl), [poster, hero]);
  assert.ok(frames.every(frame => frame.productionTitle === 'Scenes: Night Dancers' && frame.creator === '' &&
    frame.description.includes('directed by Ana Ferreira') && frame.rights.kind === 'lead'));
  const event = { ...idea, subject: 'Night Dancers no metrô', kind: 'event' as const, aliases: [], date: '2021', place: 'Rio de Janeiro' };
  assert.equal(identify(event, frames[0]).relevance, 'contextual');
  assert.equal(identify(event, frames[0]).visualRelation?.role, 'reference');
  assert.equal(imageRights({ ...frames[0], ...identify(event, frames[0]), vision: true }, true).status, 'research');
  assert.equal(identify({ ...event, kind: 'artwork', subject: 'Scenes: Night Dancers' }, frames[0]).relevance, 'exact');
  assert.equal(identify({ ...event, subject: 'Different Dancers no metrô' }, frames[0]).relevance, 'uncertain');
});

test('a film page with a differently titled player schema keeps its own visible preview', () => {
  const page = 'https://cinema.example.org/films/night-dancers';
  const poster = 'https://cdn.prod.boltdns.net/player/1280x720/image.jpg';
  const markup = '<article class="film-page"><h1>Scenes: Night Dancers</h1><img alt="" src="' + poster +
    '"><a href="/films/unrelated"><img src="/unrelated.jpg" alt="Neighboring film"></a></article>' +
    '<script type="application/ld+json">{"@type":"VideoObject","name":"Project synopsis"}</script>';
  const [frame, other] = parseOriginalPage(markup, page);
  assert.equal(other, undefined);
  assert.equal(frame.imageUrl, poster);
  assert.equal(frame.productionTitle, 'Scenes: Night Dancers');
  assert.equal(frame.rights.kind, 'lead');
});

test('publisher data recovers a gallery original only when attached to the active article', () => {
  const page = 'https://journal.example.org/2026/06/18/neighborhood-painting';
  const root = 'https://cdn.sanity.io/images/project/production/';
  const hash = '1'.repeat(40);
  const art = { _type: 'image', asset: { _ref: 'image-' + hash + '-1800x1200-jpg' },
    alt: 'Kevin describes the painted steps in the neighborhood', credit: 'Ana Ferreira' };
  const other = { ...art, asset: { _ref: 'image-' + '2'.repeat(40) + '-1600x1000-jpg' }, alt: 'Adjacent gallery' };
  const markup = '<main><h1>Painted public spaces in Vila do Arco</h1></main><meta property="og:image" content="' + root + 'reference.jpg">' +
    '<script type="application/json" id="__NEXT_DATA__">' + JSON.stringify({ props: { pageProps: {
      current: { slug: { current: 'neighborhood-painting' }, title: 'Painted public spaces in Vila do Arco', blocks: [art], related: [other] },
      homepage: { title: 'Some other story', blocks: [other] },
    } } }) + '</script>';
  const [frame, adjacent] = parseOriginalPage(markup, page);
  assert.equal(adjacent, undefined);
  assert.equal(frame.imageUrl, root + hash + '-1800x1200.jpg');
  assert.deepEqual(frame.sourceSize, { width: 1800, height: 1200 });
  assert.equal(frame.creator, 'Ana Ferreira');
  assert.equal(frame.articleFrame?.caption, art.alt);
  assert.equal(frame.articleFrame?.publishedOn, '2026-06-18');
  assert.equal(frame.date, '');
  assert.equal(publisherFrameContext({ ...idea, kind: 'event', subject: 'Neighborhood football street art',
    aliases: [], place: 'Vila do Arco', date: '2026', sources: [{ url: page, title: 'Original report', evidence: 'Residents painted the steps.' }] }, frame), 'Vila do Arco');
  assert.equal(frame.rights.kind, 'lead');
});

test('named archive category expands to individual files and preserves their separate permissions', async t => {
  const collection = 'https://commons.wikimedia.org/wiki/Category:Facet_tumbler';
  const baseFile = 'https://upload.wikimedia.org/wikipedia/commons/a/ab/';
  const http = new PublicHttp([], 'fixture@example.org');
  const request = t.mock.method(http, 'json', async (url: URL) => {
    assert.equal(url.searchParams.get('gcmtitle'), 'Category:Facet tumbler');
    assert.equal(url.searchParams.get('gcmtype'), 'file');
    return { query: { pages: ['Object detail', 'Cafe table'].map((name, index) => ({
      title: 'File:' + name + '.jpg',
      imageinfo: [{ url: baseFile + name.replace(' ', '_') + '.jpg', size: 80000, width: 1200, height: 900,
        extmetadata: { LicenseShortName: { value: index ? 'CC BY-SA 2.0' : 'CC0' }, Artist: { value: 'Ana Ferreira' } } }],
    })) } };
  });
  const results = await new OriginalSources(http).originals(collection, 'Facet tumbler');
  assert.equal(request.mock.callCount(), 1);
  assert.deepEqual(results.map(photo => new URL(photo.source).pathname), ['/wiki/File:Object_detail.jpg', '/wiki/File:Cafe_table.jpg']);
  assert.deepEqual(results.map(photo => imageRights({ ...photo, relevance: 'exact' }, true).status), ['ready', 'research']);
  assert.match(results[1].rights.license, /by-sa\/2\.0/);
});

test('structured offers and shopping links stay out of editorial visual research', () => {
  const markup = '<h1>Facet tumbler</h1><figure><img src="cup.jpg" alt="Facet tumbler"></figure>' +
    '<script type="application/ld+json">' + JSON.stringify({ '@type': 'Product', name: 'Facet tumbler', offers: { price: 10 } }) + '</script>';
  assert.deepEqual(parseOriginalPage(markup, 'https://catalogue.example.org/facet-tumbler'), []);
  const editorial = '<main><h1>Why the tumbler has facets</h1><figure>' +
    '<img src="cup.jpg" alt="Facet tumbler in the maker’s workshop"></figure></main>';
  assert.equal(parseOriginalPage(editorial, 'https://manufacturer.example.org/journal/facet-tumbler').length, 1);
});

test('a named object admits a contemporary view and a historical record through different directions', () => {
  const subject = { ...idea, subject: 'Facet tumbler', aliases: [], kind: 'object' as const, date: '1947', place: 'Brazil' };
  const current = { ...parseOriginalPage('<figure><img src="tumbler.jpg" alt="Facet tumbler on a café table"></figure>', source)[0], date: '2019' };
  assert.equal(identify(subject, current).relevance, 'exact');
  const advert = { ...current, title: '1950 original advertisement for the Facet tumbler', visualType: 'campaign' as const };
  assert.equal(identify(subject, advert).visualRelation?.role, 'supporting');
  const plan = visualSearchPlan(subject, true);
  assert.ok(plan.shots.some(shot => shot.includes('in use')));
  assert.ok(plan.shots.some(shot => shot.includes('manufacturing')));
  assert.doesNotMatch(plan.dedicatedQuery, /1947|Brazil/);
  const art = { ...subject, kind: 'artwork' as const, subject: 'The Cedar Portrait', title: 'The Cedar Portrait', angle: 'A portrait on wood.' };
  assert.equal(identify(art, { ...current, title: 'The Cedar Portrait', description: 'A photograph of the original painting on wood.' }).relevance, 'exact');
});

test('an object name only present in an address cannot establish photographic identity', () => {
  const dish = { ...idea, kind: 'object' as const, subject: 'Travessa de louça', aliases: ['Travessa'] };
  const street = { ...fixturePhoto(dish, 0), title: 'Mural @ Travessa da Estação', description: 'Painting on a wall.' };
  assert.equal(identify(dish, street).relevance, 'rejected');
  assert.equal(identify(dish, { ...street, description: 'Painting on a wall in Travessa da Estação, Lisbon.' }).relevance, 'rejected');
  assert.equal(identify(dish, { ...street, title: 'Mural', description: 'Local: Travessa da Estação' }).relevance, 'rejected');
  assert.equal(identify(dish, { ...street, title: 'Travessa de louça @ Museu de Cerâmica' }).relevance, 'exact');
  const place = { ...dish, kind: 'place' as const, subject: 'Travessa da Estação', aliases: [] };
  assert.equal(identify(place, street).relevance, 'exact');
});

test('a busy search backend in a successful API envelope rests while collection metadata remains available', async t => {
  const http = new PublicHttp(['commons.wikimedia.org'], 'test');
  const sources = new OriginalSources(http);
  const generators: string[] = [];
  t.mock.method(http, 'json', async (url: URL) => {
    const generator = url.searchParams.get('generator')!;
    generators.push(generator);
    if (generator === 'search') return { error: { code: 'cirrussearch-too-busy-error' } };
    return { query: { pages: [{ title: 'File:A.jpg', imageinfo: [{ url: 'https://upload.wikimedia.org/a/A.jpg' }] }] } };
  });
  assert.equal((await sources.catalogueFrames('Local dance')).length, 1);
  await sources.catalogueFrames('Another dance');
  assert.deepEqual(generators, ['search', 'categorymembers', 'categorymembers']);
});
