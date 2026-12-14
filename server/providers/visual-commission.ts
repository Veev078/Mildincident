import type { DiscoveryRequest, Idea, PhotoEvidence } from '../../shared/domain.ts';
import { imageRights } from '../rights.ts';
import { normalized } from './sources.ts';

// Search vocabulary for subject territories. Actual story subjects come from the returned item records.
const territories = [
  [/music|sound|record|nightlife|concert|m[uú]sica/, 'music', 'independent record shop listening booth', '"loja de discos" Brasil'],
  [/music|sound|record|nightlife|concert|m[uú]sica/, 'music', 'street sound system dance photographs', '"equipe de som" baile Brasil fotografia'],
  [/street|fashion|style|clothes|moda/, 'fashion', 'independent fashion show backstage streetwear', 'moda de rua Brasil bastidores'],
  [/sport|movement|fan|esport|futebol/, 'sport', 'amateur football supporters handmade banners', '"futebol de várzea" torcida bandeira'],
  [/game|online|technology|digital|tecnologia/, 'technology', 'portable electronics original photographs in use', 'eletrônicos portáteis exposição Brasil'],
  [/game|online|technology|digital|tecnologia/, 'digital-life', 'early web design personal pages home computer archive', 'internet brasileira lan house arquivo fotografia'],
  [/film|screen|performance|cinema/, 'film', 'neighborhood cinema marquee ticket booth', 'cinema de rua fachada bilheteria Brasil'],
  [/design|art|creative|objects|arte/, 'design', 'everyday industrial design original packaging', 'design brasileiro embalagens acervo'],
  [/design|art|creative|objects|arte/, 'art', 'artist edition street posters screenprints', 'serigrafia cartaz de rua acervo Brasil'],
  [/food|everyday|work|ritual|cotidian|rua/, 'everyday-life', 'street food counter serving photographs', 'balcão comida de rua fotografia Brasil'],
  [/food|everyday|work|ritual|street|cotidian|rua/, 'street-culture', 'street games and rituals photographs', 'brincadeiras de rua acervo fotográfico Brasil'],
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
