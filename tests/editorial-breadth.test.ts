import { AppError } from '../server/errors.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { EditorialSketch } from '../shared/domain.ts';
import { configuration, presets } from '../server/config.ts';
import { batchDiversity, isBroadBrief, projectLed, reviewResult, selectIdeas, sourceHost, wideningFor, type ReviewCandidate, type ScoutLead, type ScoutPlan } from '../server/editorial-selection.ts';
import { LiveEditorial, type DiscoveryReport } from '../server/providers/editorial.ts';
import { fixtureIdeas } from '../server/providers/fixtures.ts';
import type { OpenAIEditorial } from '../server/providers/openai.ts';
import { assessment, pitched } from './editorial-fixtures.ts';

const brazil = presets.find(preset => preset.id === 'brazil')!;
const base = fixtureIdeas(brazil, '', [])[0];
const entry = (subject: string, host: string, sketch: Partial<EditorialSketch> = {}) => {
  const url = 'https://' + host + '/original';
  return {
    idea: pitched({ ...base, subject, title: subject, aliases: [], sources: [{ title: 'Original record', url, evidence: 'Synthetic catalogue evidence.' }],
      visuals: { ...base.visuals, check: 'ready', leads: [] } }, url, sketch),
    score: 25,
  };
};

test('broad discovery constrains actual project profiles and research origins after review', async t => {
  const live = new LiveEditorial(configuration({ OPENAI_API_KEY: 'fixture-key' }));
  t.mock.method(live.model, 'scout', async () => ({ raw: 0, leads: [] }));
  const planned = [
    entry('The improvised cinema seats', 'film.scene.com.br', { pillar: 'film' }),
    entry('The workshop with red walls', 'workshop.example.org', { pillar: 'design' }),
    entry('The bike lane by the court', 'sport.scene.com.br', { pillar: 'sport', era: 'emerging' }),
    entry('The glove nobody wore', 'sport.example.net', { pillar: 'sport', era: 'emerging' }),
    entry('A dance floor upstairs', 'music.example.com', { pillar: 'music' }),
  ];
  const seek = t.mock.method(live.model, 'discover', async (...[, , widen]: Parameters<OpenAIEditorial['discover']>) =>
    widen ? [] : planned.map(item => item.idea));
  t.mock.method(live.sources, 'support', async () => 'The original coverage documents a named person and scene.');
  t.mock.method(live.model, 'review', async (candidates: ReviewCandidate[]) => candidates.map((candidate, index) => {
    const sketch = candidate.idea.commission.sketch;
    const { scores } = assessment(candidate.id, candidate.evidence[0].url);
    return assessment(candidate.id, candidate.evidence[0].url, {
      classification: { pillar: index < 2 ? 'photography' : sketch.pillar, era: sketch.era, grain: index < 2 ? 'project' : 'incident' },
      scores: { ...scores, shareability: 3 },
    });
  }));
  const originals = t.mock.method(live.sources, 'originals', async () => []);
  t.mock.method(live.sources, 'searchArchive', async () => []);
  t.mock.method(live.sources, 'searchIndex', async () => []);
  t.mock.method(live.sources, 'reusableCatalogue', async () => []);
  const result = await live.discover({ preset: brazil, preference: 'story-first', direction: '', previous: [] });
  assert.equal(result.length, 3);
  assert.equal(result.filter(projectLed).length, 1);
  assert.equal(result.filter(idea => idea.commission.sketch.pillar === 'photography').length, 1);
  assert.equal(new Set(result.map(idea => sourceHost(idea.sources[0].url))).size, 3);
  assert.equal(originals.mock.callCount(), 3);
  assert.equal(seek.mock.callCount(), 2);
});

test('widening keeps distinct independently approved pitches that share a broad era', async t => {
  const live = new LiveEditorial(configuration({ OPENAI_API_KEY: 'fixture-key' }));
  t.mock.method(live.model, 'scout', async () => ({ raw: 0, leads: [] }));
  const film = entry('The empty cinema balcony', 'film-example.org', { pillar: 'film', era: 'historical' }).idea;
  const fashion = entry('The jacket men borrowed', 'fashion-example.org', { pillar: 'fashion', era: 'historical' }).idea;
  const current = entry('Sunday screenings in a garage', 'theatre-example.org', { pillar: 'film', era: 'contemporary' }).idea;
  t.mock.method(live.model, 'discover', async (...[, , widen]: Parameters<OpenAIEditorial['discover']>) => widen ? [current] : [film, fashion]);
  t.mock.method(live.sources, 'support', async () => 'The original source supports the named local scene.');
  t.mock.method(live.model, 'review', async (candidates: ReviewCandidate[]) => candidates.map(candidate => {
    const { pillar, era, grain } = candidate.idea.commission.sketch;
    const result = assessment(candidate.id, candidate.evidence[0].url, { classification: { pillar, era, grain } });
    if (candidate.idea === film) result.scores.emotionalResonance = 3;
    return result;
  }));
  const checked: string[] = [];
  t.mock.method(live.sources, 'originals', async (url: string) => { checked.push(url); return []; });
  t.mock.method(live.sources, 'searchArchive', async () => []);
  t.mock.method(live.sources, 'searchIndex', async () => []);
  t.mock.method(live.sources, 'reusableCatalogue', async () => []);
  const result = await live.discover({ preset: brazil, preference: 'story-first', direction: '', previous: [] });
  assert.deepEqual(new Set(result.map(idea => idea.subject)), new Set([film.subject, fashion.subject, current.subject]));
  assert.deepEqual(new Set(checked), new Set([film, current, fashion].map(idea => idea.sources[0].url)));
});

test('broad and scoped briefs treat composition differently without weakening individual taste gates', () => {
  const pool = [
    entry('Yellow concert flyers', 'example-poster.org', { pillar: 'music', grain: 'project' }),
    entry('A mural made with receipts', 'example-mural.org', { pillar: 'art', grain: 'project' }),
    entry('A shirt made from leftovers', 'example-fabric.org', { pillar: 'fashion', era: 'emerging' }),
    entry('A club under the seats', 'example-club.org', { pillar: 'music', era: 'evergreen' }),
  ];
  const broad = selectIdeas(pool, [], true);
  assert.deepEqual(batchDiversity(broad), { pitches: 3, pillars: 3, eras: 3, sourceOrigins: 3, projects: 1, photography: 0 });
  assert.ok(wideningFor(broad, true));
  assert.equal(selectIdeas(pool, [], false).filter(({ idea }) => projectLed(idea)).length, 2);
  assert.equal(isBroadBrief({ preset: { ...brazil, id: 'brazil-copy' }, direction: '', previous: [] }), true);
  assert.equal(isBroadBrief({ preset: brazil, direction: 'Somente capas de discos de samba de 1970', previous: [] }), false);
  assert.equal(isBroadBrief({ preset: { ...brazil, niche: '1970s vinyl restoration' }, direction: '', previous: [] }), false);
  assert.ok(wideningFor(broad.slice(0, 1), true)?.alreadyHasProject);

  const idea = pool[0].idea;
  const url = idea.sources[0].url;
  const candidate = { id: 1, idea, evidence: [{ url, excerpt: 'A specific detail about the yellow concert flyers.' }] };
  const convincing = assessment(1, url);
  const strong = reviewResult(candidate, { ...convincing, scores: { ...convincing.scores, shareability: 3 } });
  assert.equal(strong.decision, 'PASS');
  assert.ok('standout' in strong && strong.standout);
  const acceptable = reviewResult(candidate, convincing);
  assert.equal(acceptable.decision, 'PASS');
  assert.ok('standout' in acceptable && !acceptable.standout);
  assert.equal(reviewResult(candidate, convincing, true).decision, 'HOLD');
  assert.equal(reviewResult(candidate, { ...convincing, scores: { ...convincing.scores, novelty: 1 } }).decision, 'REJECT');
  const generic = { ...idea, title: 'Uma breve história da criatividade popular' };
  assert.equal(reviewResult({ ...candidate, idea: generic }, convincing).decision, 'HOLD');
});

test('a thirty-lead broad intake deduplicates before grounding and independently reviews only developed pitches', async t => {
  const live = new LiveEditorial(configuration({ OPENAI_API_KEY: 'fixture-key' }));
  const pillars = ['music', 'art', 'digital-life', 'sport', 'design', 'film'] as const;
  const formats = ['object', 'visual-mystery', 'hidden-detail'] as const;
  const introduced: ScoutLead[] = [];
  t.mock.method(live.model, 'scout', async (_request: unknown, plan: ScoutPlan) => {
    assert.equal(plan.limit, 15);
    const group = introduced.length / 15;
    const leads = Array.from({ length: plan.limit }, (_, index): ScoutLead => {
      const offset = 15 * group + index;
      return { subject: index < 2 ? 'The patched festival shoes' : 'Cultural detail ' + offset,
        family: index < 2 ? 'Patched festival shoes' : 'Family ' + offset,
        detail: 'A maker changed how the object remained usable after its first repair.',
        source: 'https://sample-source-' + offset + '.org/item',
        visualSource: 'https://sample-source-' + offset + '.org/frame', visual: 'The maker shows the join.',
        pillar: pillars[offset % pillars.length], era: offset % 3 === 1 ? 'historical' : 'contemporary',
        mechanism: 'creative-decision', pathway: plan.pathways[0] };
    });
    introduced.push(...leads);
    return { raw: leads.length, leads };
  });
  const developed = new Set<ScoutLead>();
  t.mock.method(live.model, 'discover', async (...[, , widening, grounding]: Parameters<OpenAIEditorial['discover']>) => {
    assert.ok(grounding && grounding.leads.length <= (widening ? 8 : 15));
    for (const lead of grounding.leads) {
      assert.ok(!developed.has(lead));
      developed.add(lead);
    }
    return grounding.leads.slice(0, grounding.limit).map(({ subject, source, pillar, era }, index) => {
      const { idea } = entry(subject, new URL(source).hostname, { pillar, era });
      return { ...idea, commission: { ...idea.commission, format: formats[index % formats.length] } };
    });
  });
  t.mock.method(live.sources, 'support', async () => 'The original publisher documents one specific repair decision.');
  const reviewed: number[] = [];
  t.mock.method(live.model, 'review', async (candidates: ReviewCandidate[]) => {
    reviewed.push(candidates.length);
    return candidates.map(candidate => {
      const { pillar, era, grain } = candidate.idea.commission.sketch;
      return assessment(candidate.id, candidate.idea.sources[0].url, { classification: { pillar, era, grain },
        decision: candidate.id === 1 ? 'REJECT' : 'PASS' });
    });
  });
  t.mock.method(live.sources, 'originals', async () => []);
  t.mock.method(live.sources, 'searchArchive', async () => []);
  t.mock.method(live.sources, 'searchIndex', async () => []);
  t.mock.method(live.sources, 'reusableCatalogue', async () => []);
  let report: DiscoveryReport | undefined;
  const output = await live.discover({ preset: brazil, preference: 'story-first', direction: '', previous: [] }, result => { report = result; });
  assert.deepEqual(reviewed, [8, 4]);
  assert.equal(report?.rawLeads, 30);
  assert.equal(report?.uniqueLeads, 27);
  assert.equal(report?.developedLeads, 23);
  assert.equal(report?.passed, 10);
  assert.equal(report?.rejected, 2);
  assert.equal(report?.coverAttempts, 0);
  assert.ok(output.length >= 4 && output.length <= 5);
  assert.ok(new Set(output.map(idea => idea.commission.sketch.pillar)).size >= 3);
});

for (const [preference, previewOnly] of [['automatic', false], ['visual-first', false], ['visual-first', true]] as const) test(preference + (previewOnly ? ' keeps an authorized research frame separate' : ' commissions an inspected original and keeps the cleared cover'), async t => {
  const { default: sharp } = await import('sharp');
  const { fixturePhoto } = await import('../server/providers/fixtures.ts');
  const live = new LiveEditorial(configuration({ OPENAI_API_KEY: 'fixture-key' }));
  const original = 'https://photo.example.org/records/portable-dance-floor';
  const blocked = 'https://photo.example.org/records/restricted';
  const file = 'https://photo.example.org/files/portable-dance-floor.jpg';
  const sourceTitle = 'Portable dance floor';
  const { idea: pitch } = entry('Portable dance floor', 'photo.example.org', { pillar: 'design' });
  const picked = { ...pitch, kind: 'object' as const, sources: [{ url: original, title: sourceTitle,
    evidence: 'The record shows a folding dance floor that travelling dance teachers packed into a truck.' }],
    commission: { ...pitch.commission, sketch: { ...pitch.commission.sketch, hingeSources: [original] } },
    visuals: { ...pitch.visuals, leads: [{ url: original, note: 'The original documented panel seam.' }] } };
  const evidence = { ...fixturePhoto(picked, 0), source: original, imageUrl: file, title: sourceTitle,
    description: 'A portable dance floor with a folding joint', creator: 'Original photographer',
    rights: { ...fixturePhoto(picked, 0).rights, url: original,
      ...(previewOnly ? { license: 'https://creativecommons.org/licenses/by-sa/4.0/' } : {}) } };
  t.mock.method(live.sources, 'searchIndex', async () => []);
  t.mock.method(live.sources, 'discoveryImageSources', async () => []);
  t.mock.method(live.sources, 'originals', async () => [evidence]);
  t.mock.method(live.sources, 'neighbouringFrames', async () => []);
  t.mock.method(live.sources, 'reusableCatalogue', async () => []);
  const gallery = preference === 'automatic';
  const companion = file.replace('.jpg', '-second.jpg');
  t.mock.method(live.sources, 'catalogueFrames', async () => [
    ...(gallery ? [{ ...evidence, imageUrl: file + '-unavailable' }] : []),
    { ...evidence, source: blocked, imageUrl: blocked + '.jpg', rights: { ...evidence.rights, license: '' } }, evidence,
    ...(gallery ? [{ ...evidence, imageUrl: companion }] : []),
  ]);
  const jpeg = await sharp({ create: { width: 1080, height: 1350, channels: 3, background: 'teal' } }).jpeg().toBuffer();
  const downloads = t.mock.method(live.sources.http, 'get', async (url: string) => {
    if (url.endsWith('-unavailable')) throw new Error('Unavailable file');
    if (url === companion) return { url, contentType: 'image/jpeg',
      bytes: await sharp({ create: { width: 1080, height: 1350, channels: 3, background: 'white' } })
        .composite([{ input: Buffer.from('<svg width="1080" height="1350"><circle cx="510" cy="600" r="490" fill="black"/></svg>') }]).jpeg().toBuffer() };
    assert.equal(url, file);
    return { url, bytes: jpeg, contentType: 'image/jpeg' };
  });
  let inspected = false;
  t.mock.method(live.model, 'inspect', async () => {
    inspected = true;
    return { verdict: 'consistent', quality: 8, detail: 'Visible folding joint.', viewpoint: 'detail',
      visibleDetail: 'The seam crosses the dance surface.', visibleIdentity: null, focus: null };
  });
  const scout = t.mock.method(live.model, 'scout', async (...[, , , material]: Parameters<OpenAIEditorial['scout']>) => {
    assert.equal(material, undefined);
    return { raw: 0, leads: [] };
  });
  t.mock.method(live.model, 'discover', async (...[, , widen, grounding]: Parameters<OpenAIEditorial['discover']>) => {
    if (widen) return [];
    assert.equal(inspected, true);
    assert.equal(grounding?.framesOnly, true);
    assert.equal(grounding?.frames?.[0].source, original);
    return [picked];
  });
  t.mock.method(live.sources, 'support', async () => picked.sources[0].evidence);
  t.mock.method(live.model, 'review', async (items: ReviewCandidate[]) => items.map(item =>
    assessment(item.id, original, { classification: { pillar: 'design', era: 'evergreen', grain: 'object' } })));
  const saved: import('../server/db.ts').AssetWrite[] = [];
  let report: DiscoveryReport | undefined;
  const brief = { brandId: 'test-publication', preset: brazil, direction: '', previous: [], preference };
  if (gallery) {
    t.mock.method(live.model, 'review', async () => { throw new Error('interruption'); }, { times: 1 });
    await assert.rejects(live.discover(brief), { code: 'editorial_review_unavailable' });
  }
  const result = await live.discover(brief,
    value => { report = value; }, (_idea, asset) => saved.push(asset));
  assert.equal(result[0].visuals.check, previewOnly ? 'exact' : 'ready');
  assert.equal(result[0].visuals.coverSource, original);
  assert.equal(saved[0].evidence.visualDetail, 'The seam crosses the dance surface.');
  assert.equal(Boolean(saved[0].bytes?.length), !previewOnly);
  assert.ok(saved[0].preview?.length);
  assert.equal(downloads.mock.callCount(), gallery ? 3 : 1);
  if (gallery) {
    assert.equal(saved.length, 2);
    assert.equal(report?.resumedFrames, 2);
    assert.equal(result[0].visuals.readyCount, 2);
  }
  assert.equal(scout.mock.callCount(), gallery ? 4 : 2);
  assert.equal(report?.visualIntake?.pitched, 1);
  assert.equal(report?.visualIntake?.passed, 1);
  assert.equal(report?.visualIntake?.reused, gallery ? 2 : 1);
});

test('blocked scouts stop before even a free image intake can trigger paid inspections', async t => {
  const live = new LiveEditorial(configuration({ OPENAI_API_KEY: 'fixture-key' }));
  t.mock.method(live.model, 'scout', async () => { throw new AppError(429, 'api_spend_limit', 'Limit reached'); });
  const index = t.mock.method(live.sources, 'discoveryImageSources', async () => []);
  await assert.rejects(live.discover({ preset: brazil, previous: [], direction: '', preference: 'automatic' }), { code: 'api_spend_limit' });
  assert.equal(index.mock.callCount(), 0);
});
