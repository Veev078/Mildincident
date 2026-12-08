import type { DiscoveryRequest, Idea, PhotoEvidence } from '../../shared/domain.ts';
import { imageRights } from '../rights.ts';
import { normalized } from './sources.ts';

// Search vocabulary for subject territories. Actual story subjects come from the returned item records.
const territories = [
  [/music|sound|record|nightlife|concert/, 'record shop vinyl', '"loja de discos" Brasil'],
  [/street|fashion|style|clothes/, 'street fashion market', 'moda de rua Brasil'],
  [/sport|movement|fan/, 'amateur football pitch', '"futebol de várzea" Brasil'],
  [/game|online|technology|digital/, 'arcade game cabinet', 'fliperama Brasil'],
  [/film|screen|performance/, 'cinema marquee street', 'cinema fachada Brasil'],
  [/design|art|creative|objects/, 'industrial design appliance', 'design brasileiro objeto'],
  [/food|everyday|work|ritual/, 'street vendor market', '"feira livre" Brasil'],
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
  return [...applicable.slice(offset), ...applicable.slice(0, offset)].slice(0, 2)
    .map(([, international, br]) => local ? br : [international, preset.geography.split(',')[0]].filter(Boolean).join(' '));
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
