import type { Asset, Idea, Media, MusicChoice } from './domain.ts';

export function suggestedSequence(assets: Asset[], frame: Media['frame'], idea?: Idea): Media {
  const eligible = assets.filter(asset => asset.eligibility.status === 'ready' && asset.hasImage &&
    (asset.relevance === 'exact' || Boolean(asset.verifiedContext) && !idea?.commission?.items.length));
  const ranked = eligible.sort((a, b) => Number(b.relevance === 'exact') - Number(a.relevance === 'exact') || b.visualScore - a.visualScore);
  if (!ranked.length) return { frame, slides: [] };
  const viewpoints = idea?.commission?.format === 'visual-mystery' || idea?.commission?.format === 'hidden-detail'
    ? ['detail', 'document'] : idea?.kind === 'place' ? ['establishing view'] : ['portrait', 'establishing view'];
  const cover = ranked.find(photo => viewpoints.includes(photo.viewpoint) && photo.visualScore >= ranked[0].visualScore - 1)
    ?? ranked[0];
  const sequence = [cover];
  const items = idea?.commission?.items || [];
  for (const item of items) {
    if (sequence.some(photo => photo.itemSubject === item.subject)) continue;
    const exact = ranked.find(photo => photo.itemSubject === item.subject);
    if (exact) sequence.push(exact);
  }
  if (items.length) return { frame, slides: sequence.map(asset => ({ id: asset.id, x: 50, y: 50 })) };
  for (const viewpoint of ['establishing view', 'portrait', 'alternate view', 'document', 'detail', 'other']) {
    if (sequence.some(photo => photo.viewpoint === viewpoint)) continue;
    const options = ranked.filter(photo => photo.viewpoint === viewpoint && !sequence.includes(photo));
    const choice = options.find(photo => photo.visualScore >= (options[0]?.visualScore ?? 0) - 1
      && !sequence.some(existing => existing.sourceName === photo.sourceName)) ?? options[0];
    if (choice) sequence.push(choice);
  }
  if (sequence.length === 1 && ranked.length > 1) {
    const alternate = ranked.find(photo => photo.id !== cover.id && photo.sourceName !== cover.sourceName);
    if (alternate) sequence.push(alternate);
  }
  return { frame, slides: sequence.slice(0, 5).map(asset => ({ id: asset.id, x: 50, y: 50 })) };
}

export const trackSearch = (music: Extract<MusicChoice, { kind: 'track' }>) => music.track.artist + ' — ' + music.track.title;
