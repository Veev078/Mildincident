import assert from 'node:assert/strict';
import { test } from 'node:test';
import sharp from 'sharp';
import { emptyCreative, type Idea, type Preset, type Story } from '../shared/domain.ts';
import { suggestedSequence } from '../shared/production.ts';
import { configuration, presets } from '../server/config.ts';
import { LiveEditorial, rankIdeas } from '../server/providers/editorial.ts';
import { fixtureIdeas, fixturePhoto } from '../server/providers/fixtures.ts';
import { OpenAIEditorial } from '../server/providers/openai.ts';
import { confirmSparseRecord, identify, parseBrasilianaItem, parseManifest, parseOriginalPage } from '../server/providers/sources.ts';
import { imageRights } from '../server/rights.ts';

const brazil = presets.find(preset => preset.id === 'brazil')!;
const base = fixtureIdeas(brazil, '', [])[0];
const source = 'https://example.org/collection/record';
const evidence = { title: 'Catalogue record', url: source, evidence: 'Synthetic catalogue evidence.' };
const scores = { curiosity: 4, accessibility: 4, visual: 3, relevance: 4, narrative: 3, evidence: 4 };
const commission = { format: 'visual-mystery' as const, pitch: base.angle, cover: 'A detail of the printed surface', scores, items: [] };
const items = ['Blue Meridian Poster', 'Red Meridian Poster', 'Green Meridian Poster'].map(subject => ({
  subject, kind: 'artwork' as const, date: '1981', place: 'Recife, Brazil', aliases: [],
  evidenceUrls: [source + '/' + subject.split(' ')[0].toLowerCase()],
}));
const storyFor = (idea: Idea, preset: Preset = brazil): Story => ({
  id: 'story-test', brandId: 'mildincident', presetId: preset.id, preset, direction: 'Impressos de Recife',
  status: 'approved', idea, caption: '', media: { frame: 'portrait', slides: [] }, creative: emptyCreative(),
  revision: 1, createdAt: '', updatedAt: '',
});

test('commissioning weighs originality and evidence independently of practical cover yield', () => {
  const strong: Idea = { ...base, subject: 'A singular story', commission, visuals: { ...base.visuals, check: 'limited' } };
  const same: Idea = { ...strong, subject: 'Equally compelling', visuals: { ...base.visuals, check: 'ready' } };
  const dry: Idea = { ...same, subject: 'A dry notice', commission: { ...commission,
    scores: { ...scores, curiosity: 0, accessibility: 0, relevance: 0, narrative: 0 } } };
  assert.deepEqual(rankIdeas([strong, dry, same], []).map(idea => idea.subject),
    ['Equally compelling', 'A singular story', 'A dry notice']);
  assert.deepEqual(rankIdeas([strong, same], ['a singular story']).map(idea => idea.subject), ['Equally compelling']);
});

test('a compound commission needs separate grounded items and a valid candidate survives a mixed response', async t => {
  const matching: Idea = { ...base, sources: [evidence],
    commission: { ...commission, format: 'roundup', items } };
  const wrong: Idea = { ...matching, title: 'Wrong format', commission: { ...commission, format: 'parallel', items: items.slice(0, 2) } };
  const missing: Idea = { ...matching, title: 'Title with missing evidence', commission: {
    ...matching.commission!, items: [items[0], items[1], { ...items[2], evidenceUrls: ['https://example.org/unvisited'] }],
  } };
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    const request = JSON.parse(String(init.body));
    assert.deepEqual(JSON.parse(request.input).researchLanguages, ['pt-BR']);
    assert.equal(JSON.parse(request.input).outputLanguage, 'Português (Brasil)');
    assert.equal(JSON.parse(request.input).requestedFormat, 'roundup');
    assert.ok(request.text.format.schema.properties.ideas.items.required.includes('commission'));
    return Response.json({ status: 'completed', output: [
      { type: 'web_search_call', action: { sources: [source, ...items.flatMap(item => item.evidenceUrls)].map(url => ({ url })) } },
      { type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ ideas: [wrong, missing, matching] }) }] },
    ] });
  });
  const output = await new OpenAIEditorial('fixture-key', 'model', 'vision').discover(
    { ...brazil, language: 'pt-BR' }, 'Cartazes de Recife', [], { format: 'roundup' });
  assert.deepEqual(output.map(idea => idea.title), [matching.title]);
  const photo = { ...fixturePhoto(base, 0), title: items[0].subject, description: '' };
  assert.equal(identify(output[0], photo).subject.subject, items[0].subject);
  assert.equal(identify(output[0], { ...photo, description: items[1].subject }).relevance, 'contextual');
  assert.equal(identify(output[0], { ...photo, title: 'Unrelated poster' }).relevance, 'uncertain');
});

test('reusable exact photos represent distinct scoped items in the suggested sequence', () => {
  const idea = { ...base, commission: { ...commission, format: 'parallel' as const, items: items.slice(0, 2) } };
  const options = [items[0], items[0], items[1]].map((item, i) => {
    const photo = { ...fixturePhoto(base, i === 1 ? 1 : 0), itemSubject: item.subject, visualScore: 9 - i };
    return { ...photo, id: 'photo-' + i, width: 1200, height: 1100, hasImage: true, eligibility: imageRights(photo, true) };
  });
  assert.deepEqual(suggestedSequence(options, 'portrait', idea).slides.map(slide => slide.id), ['photo-0', 'photo-2']);
});

test('HTML, Brasiliana item and IIIF painting metadata keep reuse tied to the same image', () => {
  const cc = 'https://creativecommons.org/licenses/by/4.0/';
  const html = '<main><div class="wp-caption"><img alt="Pavilhão do México" src="/tiny.jpg" srcset="/tiny.jpg 200w, /large.jpg 1280w"><p class="wp-caption-text">Acervo do fotógrafo</p></div></main>';
  const [lead] = parseOriginalPage(html, source);
  assert.equal(lead.imageUrl, 'https://example.org/large.jpg');
  assert.equal(lead.rights.kind, 'lead');
  const brasiliana = 'https://brasilianafotografica.bn.gov.br/brasiliana';
  const item = '<meta name="DC.title" content="Pavilhão do México"><meta name="DC.creator" content="Fotógrafo Um">' +
    '<meta name="DC.rights.uri" content="' + cc + '"><a href="/brasiliana/bitstream/handle/123/456/photo.jpg?sequence=1">Original</a>';
  const brazilPhoto = parseBrasilianaItem(item, brasiliana + '/handle/123/456')!;
  assert.equal(brazilPhoto.creator, 'Fotógrafo Um');
  assert.equal(imageRights({ ...brazilPhoto, relevance: 'exact' }, true).status, 'ready');
  assert.equal(parseBrasilianaItem(item + '<a href="/brasiliana/bitstream/handle/123/456/second.jpg">Other file</a>', brasiliana + '/handle/123/456'), null);

  const painting = (name: string, rights?: string) => ({ motivation: 'painting', body: {
    type: 'Image', id: source + '/' + name + '.jpg', rights, width: 3000,
    service: [{ id: source + '/' + name + '-iiif', type: 'ImageService3' }],
  } });
  const manifest = {
    '@context': 'https://iiif.io/api/presentation/3/context.json', type: 'Manifest',
    label: { en: ['Collection of three different things'] }, rights: cc, metadata: [{ label: { pt: ['Autor'] }, value: { pt: ['Autor Um'] } }],
    items: [{ label: { pt: ['Cartaz amarelo'] }, items: [{ items: [painting('one')] }] },
      { label: { pt: ['Cartaz azul'] }, items: [{ items: [painting('two', cc)] }] }],
  };
  const [one, two] = parseManifest(manifest, source + '/manifest', source);
  assert.equal(one.title, 'Cartaz amarelo');
  assert.equal(one.description.includes('Collection of three'), false);
  assert.equal(one.rights.kind, 'lead');
  assert.match(two.imageUrl || '', /\/full\/1600,\/0\/default.jpg$/);
  assert.equal(two.rights.url, source + '/manifest');
  assert.equal(imageRights({ ...two, relevance: 'exact' }, true).status, 'ready');
  assert.deepEqual(parseManifest({ ...manifest, '@context': 'https://example.org/schema' }, source), []);
});

test('sparse verification requires agreement between the original and visibly transcribed subject', () => {
  const idea = { ...base, kind: 'event' as const, subject: 'Festa do Papel', aliases: [], date: '1981', place: 'Recife' };
  const photo = { ...fixturePhoto(base, 0), date: '', title: 'Festa do Papel', description: 'Recife',
    relevance: 'contextual' as const };
  assert.equal(confirmSparseRecord(idea, photo, 'Festa do Papel, Recife, 1981'), true);
  assert.equal(confirmSparseRecord(idea, photo, 'Recife, 1981'), false);
  assert.equal(confirmSparseRecord(idea, { ...photo, title: 'Festa do Vidro' }, 'Festa do Papel, Recife, 1981'), false);
  assert.equal(confirmSparseRecord(idea, { ...photo, relevance: 'rejected' }, 'Festa do Papel, Recife, 1981'), false);
});

test('cover checks download pixels, test an alternative once, and keep strong weak-photo pitches', async t => {
  const live = new LiveEditorial(configuration({ OPENAI_API_KEY: 'fixture-key' }));
  const jpeg = await sharp({ create: { width: 800, height: 900, channels: 3, background: '#816344' } }).jpeg().toBuffer();
  const weak = { ...base, commission, visuals: { ...base.visuals, leads: [] } };
  const good = { ...weak, subject: 'Vivid document', visuals: { ...weak.visuals, leads: [{ url: source, note: 'Original catalogue' }] } };
  const attempts: boolean[] = [];
  t.mock.method(live.model, 'discover', async (...[, , , , alternate]: Parameters<OpenAIEditorial['discover']>) => {
    attempts.push(Boolean(alternate));
    return alternate ? [good] : [weak];
  });
  t.mock.method(live.sources, 'searchArchive', async () => []);
  t.mock.method(live.sources, 'originals', async () => [{ ...fixturePhoto(good, 0), source, imageUrl: source + '.jpg' }]);
  t.mock.method(live.sources.http, 'get', async () => ({ url: source + '.jpg', bytes: jpeg, contentType: 'image/jpeg' }));
  t.mock.method(live.model, 'inspect', async () => ({ verdict: 'consistent', visibleIdentity: null, detail: 'Catalogue and image agree.', quality: 8, viewpoint: 'detail' }));
  const output = await live.discover({ preset: brazil, previous: [], direction: '' });
  assert.deepEqual(attempts, [false, true]);
  assert.deepEqual(output.map(idea => idea.visuals.check), ['ready', 'limited']);
  assert.ok(output[0].visuals.preview);
});

test('original extraction, bad downloads, bounded sparse verification and rights yield are reported separately', async t => {
  const live = new LiveEditorial(configuration({ OPENAI_API_KEY: 'fixture-key' }));
  const idea = { ...base, kind: 'event' as const, subject: 'Festa do Papel', aliases: [], date: '1981', place: 'Recife',
    visuals: { ...base.visuals, leads: [{ url: source, note: 'Catalogue record' }] } };
  const photo = { ...fixturePhoto(base, 0), date: '', title: 'Festa do Papel', description: 'Recife',
    imageUrl: source + '/full.jpg' };
  const correct = await sharp({ create: { width: 800, height: 900, channels: 3, background: '#b89a66' } }).jpeg().toBuffer();
  t.mock.method(live.model, 'leads', async () => []);
  t.mock.method(live.sources, 'searchArchive', async () => []);
  t.mock.method(live.sources, 'searchIndex', async () => [source + '/unavailable']);
  t.mock.method(live.sources, 'originals', async (url: string) => {
    if (url.endsWith('unavailable')) throw new Error('source unavailable');
    return [photo, { ...photo, imageUrl: source + '/broken.jpg' }, { ...photo, imageUrl: source + '/unknown.jpg', title: 'Untitled' }];
  });
  t.mock.method(live.sources.http, 'get', async (url: string) => {
    if (url.endsWith('broken.jpg')) throw new Error('broken');
    return { url, bytes: correct, contentType: 'image/jpeg' };
  });
  t.mock.method(live.model, 'inspect', async () => ({
    verdict: 'consistent', visibleIdentity: 'Festa do Papel, Recife, 1981', detail: 'Visible in the inscription.',
    quality: 8, viewpoint: 'document',
  }));
  const result = await live.photos(storyFor(idea), '', undefined);
  assert.deepEqual(result.feedback.stages, { pageFailures: 1, records: 3, downloaded: 2, imageFailures: 1,
    undersized: 0, visionChecks: 2, visionFailures: 0, exact: 1, ready: 1 });
  assert.equal(result.assets.find(result => result.evidence.title === 'Untitled')?.bytes, null);
  assert.equal(result.assets.find(result => result.evidence.title === 'Festa do Papel')?.evidence.relevance, 'exact');
});
