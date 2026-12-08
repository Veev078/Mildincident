import type { Asset, Idea, Media, MusicChoice } from './domain.ts';

function suggestedCrop(asset: Asset, frame: Media['frame']) {
  const focus = asset.vision && asset.medium !== 'digital-artifact' ? asset.visualFocus : undefined;
  if (!focus || !asset.width || !asset.height) return { x: 50, y: 50 };
  const target = frame === 'square' ? 1 : frame === 'landscape' ? 1080 / 566 : 4 / 5;
  const ratio = asset.width / asset.height;
  const offset = (value: number, retained: number) =>
    retained >= 0.99 ? 50 : Math.round(Math.max(0, Math.min(100, (value - 50 * retained) / (1 - retained))));
  return ratio > target ? { x: offset(focus.x, target / ratio), y: 50 } : { x: 50, y: offset(focus.y, ratio / target) };
}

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
  if (items.length) return { frame, slides: sequence.map(asset => ({ id: asset.id, ...suggestedCrop(asset, frame) })) };
  for (const viewpoint of ['establishing view', 'portrait', 'alternate view', 'document', 'detail', 'other']) {
    if (sequence.some(photo => photo.viewpoint === viewpoint)) continue;
    const options = ranked.filter(photo => photo.viewpoint === viewpoint && !sequence.includes(photo));
    const choice = options.find(photo => photo.visualScore >= (options[0]?.visualScore ?? 0) - 1
      && !sequence.some(existing => existing.sourceName === photo.sourceName)) ?? options[0];
    if (choice) sequence.push(choice);
  }
  if (cover.documentedCollection && cover.catalogueItem) {
    const pages = new Set(sequence.map(asset => asset.catalogueItem));
    for (const page of ranked) {
      if (sequence.length >= 4) break;
      if (page.documentedCollection !== cover.documentedCollection || !page.catalogueItem || pages.has(page.catalogueItem)) continue;
      if (page.visualScore < 6 || page.visualScore < cover.visualScore - 2) continue;
      sequence.push(page);
      pages.add(page.catalogueItem);
    }
  }
  if (sequence.length === 1 && ranked.length > 1) {
    const alternate = ranked.find(photo => photo.id !== cover.id && photo.sourceName !== cover.sourceName);
    if (alternate) sequence.push(alternate);
  }
  return { frame, slides: sequence.slice(0, 5).map(asset => ({ id: asset.id, ...suggestedCrop(asset, frame) })) };
}

export function sequenceNotes(media: Media, assets: Asset[]) {
  return media.slides.flatMap((slide, index) => {
    const asset = assets.find(candidate => candidate.id === slide.id);
    if (!asset) return [];
    const isLead = index === 0;
    const isClose = !isLead && index === media.slides.length - 1;
    const role = isLead ? (media.slides.length === 1 ? 'Single-image lead' : 'Lead') : isClose ? 'Closing frame' : 'Supporting frame';
    const reason = asset.catalogueItem && asset.documentedCollection ? 'A distinct leaf from the original collection.' : asset.viewpoint === 'detail' ? 'Brings the specific detail up close.' :
      asset.viewpoint === 'document' ? 'Adds a photographed record or original artifact.' :
      asset.viewpoint === 'establishing view' ? 'Shows the subject in its wider setting.' :
      asset.viewpoint === 'portrait' ? 'Puts the person at the center of the sequence.' : 'Offers another documented view of the subject.';
    const treatment = asset.medium === 'digital-artifact' ? 'Keep the original graphic intact.' :
      isLead && asset.visualScore >= 7 ? 'Preview as photography only. Add a short headline if the subject needs naming.' :
      asset.viewpoint === 'document' ? 'A short label can identify the record and its date.' : '';
    return [{ id: asset.id, title: asset.title, role, reason, treatment, observation: asset.vision ? asset.visualDetail : undefined }];
  });
}

export const trackSearch = (music: Extract<MusicChoice, { kind: 'track' }>) => music.track.artist + ' — ' + music.track.title;
