import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { EditorialSketch } from '../shared/domain.ts';
import { configuration, presets } from '../server/config.ts';
import { batchDiversity, isBroadBrief, projectLed, reviewResult, selectIdeas, sourceHost, wideningFor, type ReviewCandidate } from '../server/editorial-selection.ts';
import { LiveEditorial } from '../server/providers/editorial.ts';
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
  const result = await live.discover({ preset: brazil, direction: '', previous: [] });
  assert.equal(result.length, 3);
  assert.equal(result.filter(projectLed).length, 1);
  assert.equal(result.filter(idea => idea.commission.sketch.pillar === 'photography').length, 1);
  assert.equal(new Set(result.map(idea => sourceHost(idea.sources[0].url))).size, 3);
  assert.equal(originals.mock.callCount(), 3);
  assert.equal(seek.mock.callCount(), 2);
});

test('widening can make an earlier reviewed pitch the better thematic fit', async t => {
  const live = new LiveEditorial(configuration({ OPENAI_API_KEY: 'fixture-key' }));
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
  const result = await live.discover({ preset: brazil, direction: '', previous: [] });
  assert.deepEqual(new Set(result.map(idea => idea.subject)), new Set([fashion.subject, current.subject]));
  assert.deepEqual(checked, [film, current, fashion].map(idea => idea.sources[0].url));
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
  assert.equal(wideningFor(broad, true), null);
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
