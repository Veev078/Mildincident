import assert from 'node:assert/strict';
import { test } from 'node:test';
import { presets } from '../server/config.ts';
import { discoverySources, sourcePathways, sourceRegistry } from '../server/discovery-sources.ts';

test('registry prioritizes research language, location and lane over caption language', () => {
  const brazil = presets.find(preset => preset.id === 'brazil')!;
  const options = { limit: 4, pathways: ['story-first'] as const, pillars: ['music', 'film', 'sport'] };
  const local = discoverySources(brazil, [], 'festas de bairro e música', options);
  assert.ok(local.length > 0 && local[0].languages.includes('pt-BR') && local[0].regions.includes('brazil'));
  assert.ok(local.every(source => source.pathway === 'story-first' && source.territories.some(territory => options.pillars.includes(territory))));
  assert.deepEqual(discoverySources({ ...brazil, language: 'en' }, [], 'festas de bairro e música', options), local);
  assert.equal(new Set(sourceRegistry.map(source => source.id)).size, sourceRegistry.length);
});

test('registry rotates recent origins and reports original channel usage separately from visual leads', () => {
  const preset = presets.find(candidate => candidate.id === 'art-design')!;
  const options = { limit: 4, pathways: ['creator-first'] as const, pillars: ['design'] };
  const first = discoverySources(preset, [], '', options);
  const history = first.flatMap(source => Array.from({ length: 3 }, (): { subject: string; source: string } => ({ subject: 'Fixture', source: source.host })));
  const next = discoverySources(preset, history, '', options);
  assert.ok(!first.some(source => source.id === next[0].id));
  assert.ok(discoverySources(preset, [], '', { ...options, exclude: new Set(first.map(source => source.id)) })
    .every(source => !first.some(earlier => earlier.id === source.id)));
  assert.deepEqual(sourcePathways([
    { pathway: 'collection-first', source: 'https://library.gamehistory.org/item/a', visualSource: 'https://library.gamehistory.org/view/a' },
    { pathway: 'collection-first', source: 'https://unsupported.example.org/item/b', visualSource: null },
  ]), [{ path: 'collection-first', leads: 2, imageLeads: 1, registered: 1 }]);
});
