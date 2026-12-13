import assert from 'node:assert/strict';
import { test } from 'node:test';
import sharp from 'sharp';
import { presets } from '../server/config.ts';
import { editorialResolution, inspectImage, nearDuplicate, renderSlide } from '../server/images.ts';
import { recordCreatorGrant } from '../server/creator-rights.ts';
import { canPreview, imageRights, prepareCaption } from '../server/rights.ts';
import { fixtureIdeas, fixturePhoto } from '../server/providers/fixtures.ts';
import { publicAddress, publicUrl } from '../server/providers/http.ts';
import { classify, parseOriginalPage, photoQueries } from '../server/providers/sources.ts';

const [idea] = fixtureIdeas(presets[0], '', []);
const sample = () => fixturePhoto(idea, 0);

test('automatic reuse recognizes item CC0 and CC BY with specific credits; index or conflicting evidence stays blocked', () => {
  assert.equal(imageRights(sample(), true).status, 'ready');
  const by = fixturePhoto(idea, 1);
  const rights = imageRights(by, true);
  assert.equal(rights.status, 'ready');
  assert.match(rights.credit, /Meridian Studio · CC BY 4.0/);
  assert.match(rights.credit, /Cropped and resized/);
  assert.equal(prepareCaption('Opening paragraph', [rights.credit, rights.credit]).match(/CC BY/g)?.length, 1);
  assert.equal(imageRights({ ...by, creator: '' }, true).status, 'attention');
  assert.equal(imageRights({ ...by, rights: { ...by.rights, kind: 'lead' } }, true).status, 'research');
  assert.equal(imageRights({ ...by, rights: { ...by.rights, flags: ['Conflicting rights evidence.'] } }, true).status, 'attention');
  assert.equal(imageRights({ ...by, rights: { ...by.rights, checkedAt: '2000-01-01T00:00:00Z' } }, true).status, 'attention');
  for (const license of ['by-nc', 'by-sa', 'by-nd']) {
    assert.equal(imageRights({ ...by, rights: { ...by.rights, license: 'https://creativecommons.org/licenses/' + license + '/4.0/' } }, true).status, 'research');
  }
  assert.equal(imageRights({ ...by, relevance: 'rejected' }, true).status, 'research');
});

test('ShareAlike documents a source while a separate Instagram grant must explicitly cover platform rights', () => {
  const original = { ...sample(), creator: 'Ana Ferreira', vision: true, fileState: 'verified' as const };
  const photo = { ...original, rights: { ...original.rights, license: 'https://creativecommons.org/licenses/by-sa/4.0/' } };
  assert.equal(canPreview(photo), true);
  assert.equal(canPreview({ ...photo, creator: '' }), false);
  assert.equal(canPreview({ ...photo, rights: { ...photo.rights, kind: 'lead' } }), false);
  assert.equal(canPreview({ ...photo, rights: { ...photo.rights, flags: ['Third-party rights'] } }), false);
  assert.equal(canPreview({ ...photo, rights: { ...photo.rights, license: 'https://creativecommons.org/licenses/by-nc-sa/4.0/' } }), false);
  assert.equal(canPreview({ ...photo, rights: { ...photo.rights, license: 'https://creativecommons.org/licenses/by-sa/2.0/' } }), true);
  assert.equal(canPreview({ ...photo, rights: { ...photo.rights, checkedAt: '2000-01-01T00:00:00Z' } }), false);
  assert.match(imageRights(photo, true).reason, /Adaptations require a compatible license/);
  const checksum = 'a'.repeat(64);
  const input = { kind: 'private' as const, channel: 'email' as const, holder: photo.creator, attribution: 'Photo by Ana Ferreira',
    use: 'organic' as const, receivedOn: '2026-01-01', expiresOn: null, verifiedSender: true as const,
    grant: 'I authorize MILDINCIDENT to crop and publish ' + photo.imageUrl + ' in an organic Instagram post.' };
  assert.throws(() => recordCreatorGrant(photo, checksum, input, 'MILDINCIDENT'), /transferable and sublicensable/);
  assert.throws(() => recordCreatorGrant(photo, checksum, { ...input, grant: input.grant +
    ' This license for Instagram is transferable but not sublicensable.' }, 'MILDINCIDENT'), /transferable and sublicensable/);
  const cleared = recordCreatorGrant(photo, checksum, { ...input, grant: input.grant +
    ' I also authorize MILDINCIDENT to grant Instagram a transferable and sublicensable platform license for this use.' }, 'MILDINCIDENT');
  assert.equal(imageRights(cleared, true).status, 'ready');
  assert.equal(imageRights(cleared, true, 'paid').status, 'attention');
});

test('the same installation in a different year is rejected; a closely named event needs the date and place', () => {
  const artwork = { ...idea, subject: 'The Parthenon of Books', date: '2017', place: 'Kassel, Germany' };
  assert.equal(classify(artwork, { ...sample(), title: 'The Parthenon of Books', date: '1983' }).relevance, 'rejected');
  const event = { ...idea, kind: 'event' as const, subject: 'Diretas Já', date: '1984-01-25', place: 'Praça da Sé, São Paulo', context: ['acervo'] };
  const exact = { ...sample(), title: 'Diretas Já — Praça da Sé', date: '25 de janeiro de 1984', description: '' };
  assert.equal(classify(event, exact).relevance, 'exact');
  assert.equal(classify(event, { ...exact, date: '1984-04-16' }).relevance, 'rejected');
  assert.equal(classify(event, { ...exact, title: 'Diretas Já', date: '1984' }).relevance, 'contextual');
  assert.equal(classify(event, { ...exact, title: 'A generic rally' }).relevance, 'uncertain');
  const queries = photoQueries({ ...event, aliases: ['Comício das Diretas Já'] }, 'fotógrafo', sample());
  assert.ok(queries.some(value => value.includes('"Comício das Diretas Já"') && value.includes('acervo fotográfico')));
  assert.ok(queries.some(value => value.includes('fotógrafo')));
  assert.ok(queries.some(value => value.includes('archive.fixture.example')));
});

test('only the originating ImageObject and its exact URL can establish reuse', () => {
  const url = 'https://gallery.example.org/collections/photograph';
  const image = 'https://cdn.example.org/record.jpeg';
  const record = { '@type': 'ImageObject', contentUrl: image, name: idea.subject, creator: { name: 'A photographer' }, license: 'https://creativecommons.org/licenses/by/4.0/' };
  const head = '<meta property="og:image" content="' + image + '"><title>' + idea.subject + '</title>';
  const script = (value: unknown) => '<script type="application/ld+json">' + JSON.stringify(value) + '</script>';
  assert.deepEqual(parseOriginalPage(head + '<link rel="license" href="' + record.license + '">', url), []);
  const [evidence] = parseOriginalPage(head + script(record), url);
  assert.equal(evidence.imageUrl, image);
  assert.equal(evidence.rights.kind, 'image-object');
  assert.equal(evidence.creator, 'A photographer');
  const [conflict] = parseOriginalPage(head + script([record, { ...record, license: 'https://creativecommons.org/licenses/by-nc/4.0/' }]), url);
  assert.match(conflict.rights.flags[0], /conflicting/);
  const figures = '<figure><img src="/other.jpeg" alt="Another view"><figcaption>Original exhibit detail<br><span class="credit">Photographer Two</span></figcaption></figure>';
  const photos = parseOriginalPage(head + script(record) + figures, url);
  assert.equal(photos.length, 2);
  assert.equal(photos[1].creator, 'Photographer Two');
  assert.equal(photos[1].rights.kind, 'lead');
});

test('public image requests exclude private IPs, embedded credentials, local hosts and arbitrary ports', () => {
  for (const addr of ['127.0.0.1', '0.0.0.0', '10.1.2.3', '100.64.0.1', '169.254.169.254', '192.168.1.3', '::1', '::ffff:127.0.0.1', 'fe80::1', 'fc00::1']) {
    assert.equal(publicAddress(addr), false, addr);
  }
  assert.equal(publicAddress('8.8.8.8'), true);
  for (const url of ['file:///etc/hosts', 'https://127.1', 'https://[::1]', 'https://localhost', 'https://database.internal', 'https://foo@archive.org', 'https://archive.org:444']) {
    assert.throws(() => publicUrl(url), /public HTTPS/, url);
  }
  assert.equal(publicUrl('../photo.jpg', 'https://archive.org/items/view').href, 'https://archive.org/photo.jpg');
});

test('preview and upload renderer share exact cropped bytes; original is decoded and sanitized', async () => {
  const invalid = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><rect width="20" height="40"/></svg>');
  await assert.rejects(inspectImage(invalid, sample()), /still JPEG, PNG or WebP/);
  const source = await sharp({ create: { width: 920, height: 700, channels: 3, background: '#942439' } }).png().toBuffer();
  const checked = await inspectImage(source, sample());
  assert.equal(editorialResolution(checked.width, checked.height), true);
  assert.equal(nearDuplicate(checked.perceptualHash, checked.perceptualHash), true);
  assert.equal(nearDuplicate('0', 'ffffffffffffffff'), false);
  const preview = await renderSlide(checked.bytes!, 'portrait', { x: 20, y: 50 });
  const dimensions = await sharp(preview).metadata();
  assert.deepEqual([dimensions.width, dimensions.height, dimensions.format], [1080, 1350, 'jpeg']);
  assert.equal(dimensions.exif, undefined);
});

test('a publisher-declared article image is a research lead even with a page-wide license', () => {
  const title = 'The Meridian Exhibition';
  const url = 'https://culture.example.org/exhibitions/meridian';
  const html = '<html><main><h1>' + title + '</h1><p>About the exhibition.</p></main>' +
    '<link rel="license" href="https://creativecommons.org/licenses/by/4.0/">' +
    '<script type="application/ld+json">' + JSON.stringify({
      '@type': 'NewsArticle', headline: title, image: 'https://media.example.org/gallery-photo.jpg',
    }) + '</script></html>';
  const [photo] = parseOriginalPage(html, url);
  assert.equal(photo.imageUrl, 'https://media.example.org/gallery-photo.jpg');
  assert.equal(photo.pageContextOnly, true);
  assert.equal(classify({ ...idea, subject: title }, photo).relevance, 'contextual');
  assert.equal(imageRights({ ...photo, relevance: 'exact' }, true).status, 'research');
});
