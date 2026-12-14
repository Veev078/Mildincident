import type { DiscoveryRequest, Idea, PhotoEvidence } from '../../shared/domain.ts';
import { imageRights } from '../rights.ts';
import { normalized } from './sources.ts';

// Catalogue terms name a scene or object. Creative directions use the actual
// records, since adding imagined composition to the query hides usable originals.
const territories = [
  [/music|sound|record|nightlife|concert|musica/, 'music', 'record shop', '"loja de discos" Brasil'],
  [/music|sound|record|nightlife|concert|musica/, 'music', 'street sound system', '"equipe de som" baile'],
  [/street|fashion|style|clothes|moda/, 'fashion', 'fashion show backstage', 'moda de rua Brasil'],
  [/sport|movement|fan|esport|futebol/, 'sport', 'football supporter banners', '"futebol de várzea" Brasil'],
  [/game|online|technology|digital|tecnologia/, 'technology', 'portable radio', 'rádio portátil Brasil'],
  [/game|online|technology|digital|tecnologia/, 'digital-life', 'internet cafe', '"lan house" Brasil'],
  [/film|screen|performance|cinema/, 'film', 'cinema marquee', '"cinema de rua" Brasil'],
  [/design|art|creative|objects|arte/, 'design', 'vintage packaging', 'embalagem antiga Brasil'],
  [/design|art|creative|objects|arte/, 'art', 'screenprinted poster', 'cartaz serigrafia Brasil'],
  [/food|everyday|work|ritual|cotidian|rua/, 'everyday-life', 'street food stall', '"comida de rua" Brasil'],
  [/food|everyday|work|ritual|street|cotidian|rua/, 'street-culture', 'street games', '"brincadeiras de rua" Brasil'],
] as const;

export function visualTerritories(request: DiscoveryRequest) {
  const { preset, direction, history } = request;
  if (direction.trim()) return [direction.trim().slice(0, 125)];
  const local = preset.researchLanguages.includes('pt-BR') && /brasil|brazil/i.test(preset.geography);
  const topics = normalized([preset.niche, ...preset.topics].join(' '));
  const applicable = territories.filter(([pattern]) => pattern.test(topics));
  if (!applicable.length) return preset.topics.slice(0, 2).map(item => [item, preset.geography.split(',')[0]].filter(Boolean).join(' ').slice(0, 125));
  const recent = normalized(history?.[0]?.subject || request.previous[0] || '');
  const offset = [...recent].reduce((sum, letter) => sum + letter.codePointAt(0)!, 0) % applicable.length;
  const rotated = [...applicable.slice(offset), ...applicable.slice(0, offset)];
  const recentPillars = history?.slice(0, 6).flatMap(item => item.pillar || []) || [];
  const counts = (pillar: string) => recentPillars.filter(beat => beat === pillar).length;
  rotated.sort((a, b) => counts(a[1]) - counts(b[1]));
  const distinct = rotated.filter((item, index) => rotated.findIndex(other => other[1] === item[1]) === index);
  return [...distinct, ...rotated.filter(item => !distinct.includes(item))].slice(0, 3)
    .map(([, , international, br]) => local ? br : [international, preset.geography.split(',')[0]].filter(Boolean).join(' '));
}

export function viableFrame(record: PhotoEvidence) {
  return Boolean(record.imageUrl && !record.pageContextOnly && imageRights({ ...record, relevance: 'exact' }, true).status === 'ready');
}

export function frameSubject(record: PhotoEvidence): Idea {
  return { title: record.title, subject: record.title, kind: 'object', aliases: [],
    date: record.date, place: '', context: [],
    angle: record.description || record.title, sources: [],
    visuals: { note: 'A distinctive visual detail visible in the original catalogue frame.', leads: [], strength: 'limited' } };
}
