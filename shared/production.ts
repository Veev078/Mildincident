import type { Asset, Idea, Media, MusicChoice, PhotoEvidence } from './domain.ts';

export type VisualLibrarySection = 'ready' | 'permission' | 'research' | 'unavailable';

export function visibleVisual(asset: Asset) {
  return asset.hasPreview ?? (asset.hasImage && asset.eligibility.status === 'ready');
}

export function verifiedVisual(asset: Asset) {
  return (asset.relevance === 'exact' && (asset.vision || asset.hasImage)) ||
    (asset.relevance === 'contextual' && asset.vision);
}

export function plannableVisual(asset: Asset) {
  if (asset.relevance === 'rejected' || asset.visualRelation?.role === 'reference') return false;
  if (asset.hasImage && asset.eligibility.status === 'ready') return true;
  if (asset.pageContextOnly) return asset.fileState === 'source-only' && asset.source.startsWith('https://');
  return verifiedVisual(asset) && (Boolean(asset.hasPreview) || asset.source.startsWith('https://'));
}

export function visualLibrarySection(asset: Asset): VisualLibrarySection | 'diagnostics' {
  if (asset.relevance === 'rejected' || asset.dismissed) return 'diagnostics';
  if (asset.eligibility.status === 'ready' && asset.hasImage) return 'ready';
  if (asset.fileState === 'unavailable') return 'unavailable';
  const confirmed = verifiedVisual(asset) && (asset.relevance === 'exact' || Boolean(asset.verifiedContext));
  if (confirmed && (asset.fileState === 'verified' || asset.fileState === 'native' || asset.hasImage) &&
      asset.visualRelation?.role !== 'reference') return 'permission';
  return 'research';
}

function suggestedCrop(asset: Asset, frame: Media['frame']) {
  if (!asset.eligibility.edits) return { x: 50, y: 50, fit: 'contain' as const };
  if (asset.fileState !== 'native' && ['print', 'illustration', 'digital', 'social', 'evidence'].includes(asset.visualType || '')) {
    return { x: 50, y: 50, fit: 'contain' as const };
  }
  const focus = asset.vision && asset.medium !== 'digital-artifact' ? asset.visualFocus : undefined;
  if (!asset.width || !asset.height) return { x: 50, y: 50 };
  const target = frame === 'square' ? 1 : frame === 'landscape' ? 1080 / 566 : 4 / 5;
  const ratio = asset.width / asset.height;
  // A point of focus cannot recover the rest of a wide street scene.
  if (asset.viewpoint !== 'detail' && asset.viewpoint !== 'portrait' && Math.min(target / ratio, ratio / target) < (asset.viewpoint === 'establishing view' ? .70 : .55))
    return { x: 50, y: 50, fit: 'contain' as const };
  if (!focus) return { x: 50, y: 50 };
  const offset = (value: number, retained: number) =>
    retained >= 0.99 ? 50 : Math.round(Math.max(0, Math.min(100, (value - 50 * retained) / (1 - retained))));
  return ratio > target ? { x: offset(focus.x, target / ratio), y: 50 } : { x: 50, y: offset(focus.y, ratio / target) };
}

type SequenceKind = 'ready' | 'working';

export function visualRole(asset: PhotoEvidence) {
  const observation = (asset.vision ? asset.visualDetail || '' : '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const title = asset.title.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  if (/\b(press conference|media briefing|coletiva de imprensa|conferencia de (?:prensa|imprensa)|conference de presse)\b/.test(title + ' ' + observation)) return 'Briefing';
  if (asset.viewpoint === 'document' || ['print', 'illustration', 'campaign', 'digital', 'social', 'evidence'].includes(asset.visualType || '')) return 'Archive';
  if (/\b(white background|studio backdrop|studio product shot|plain background|isolated on|fundo branco|fundo neutro|recorte do produto)\b/.test(observation)) return 'Object study';
  if (/\b(hand(?:s)?|pour(?:s|ing)?|playing|danc(?:e|ing)|held by|maos?|servindo|jogando|dancando)\b/.test(observation)) return 'In use';
  if (asset.viewpoint === 'portrait') return 'Portrait';
  if (asset.viewpoint === 'establishing view' || /\b(bar counter|restaurant|cafe|table setting|street|balcao|restaurante|calcada|rua)\b/.test(observation)) return 'Setting';
  return asset.viewpoint === 'detail' ? 'Detail' : 'Another view';
}

function editorialScore(asset: Asset, idea?: Idea) {
  const role = visualRole(asset);
  const formIsStory = idea?.commission?.format === 'hidden-detail' || idea?.commission?.format === 'visual-mystery';
  // The same well-lit catalogue image can make a useful detail and a weak cultural cover.
  const adjustment = role === 'Briefing' ? -3 : role === 'Object study' && !formIsStory ? -2 : role === 'In use' ? 1.5 : role === 'Setting' ? 1 : 0;
  return asset.visualScore + adjustment + Number(asset.relevance === 'exact') * .5;
}

function repeatsFrame(existing: Asset, candidate: Asset) {
  if (existing.id === candidate.id || candidate.originalRecord && candidate.originalRecord === existing.originalRecord) return true;
  if (existing.creator && existing.creator === candidate.creator && visualRole(existing) === 'Briefing' && visualRole(candidate) === 'Briefing' &&
      existing.title.toLowerCase().trim() === candidate.title.toLowerCase().trim()) return true;
  const detail = (candidate.visualDetail || '').trim().toLowerCase();
  return detail.length >= 24 && detail === (existing.visualDetail || '').trim().toLowerCase() && existing.viewpoint === candidate.viewpoint &&
    !candidate.catalogueItem;
}

export function rankedPhotoBoard(assets: Asset[], idea?: Idea) {
  return distinctVisuals(assets.filter(asset => !asset.dismissed && asset.relevance !== 'rejected' && visibleVisual(asset))
    .sort((a, b) => editorialScore(b, idea) - editorialScore(a, idea)));
}

export function distinctVisuals(assets: Asset[]) {
  const distinct: Asset[] = [];
  for (const asset of assets) {
    const duplicate = distinct.findIndex(existing => repeatsFrame(existing, asset));
    if (duplicate < 0) distinct.push(asset);
    else if (asset.eligibility.status === 'ready' && distinct[duplicate].eligibility.status !== 'ready') distinct[duplicate] = asset;
  }
  return distinct;
}

function photoPool(assets: Asset[], idea: Idea | undefined, kind: SequenceKind) {
  const shortlisted = assets.filter(asset => asset.visualRelation?.role !== 'reference' && !asset.dismissed &&
    (kind === 'ready' ? asset.eligibility.status === 'ready' && asset.hasImage && (!asset.vision || asset.visualScore >= 5) :
      visibleVisual(asset) && plannableVisual(asset) && verifiedVisual(asset) && asset.visualScore >= 5) &&
    (asset.relevance === 'exact' || (kind === 'working' || Boolean(asset.verifiedContext)) && !idea?.commission?.items.length));
  shortlisted.sort((a, b) => editorialScore(b, idea) - editorialScore(a, idea));
  return distinctVisuals(shortlisted);
}

export function suggestedCovers(assets: Asset[], frame: Media['frame'], idea?: Idea, kind: SequenceKind = 'ready'): Media['slides'] {
  const ranked = photoPool(assets, idea, kind);
  if (!ranked.length) return [];
  const primary = ranked.filter(photo => photo.relevance === 'exact' && photo.visualRelation?.role !== 'supporting');
  const statesNamedWork = idea?.kind === 'artwork' || Boolean(idea?.commission?.items.length) || primary.some(photo => photo.visualType === 'film-still');
  const options = primary.length && statesNamedWork ? primary : ranked;
  const score = (asset: Asset) => editorialScore(asset, idea);
  const viewpoints = idea?.commission?.format === 'visual-mystery' || idea?.commission?.format === 'hidden-detail'
    ? ['detail', 'document'] : idea?.kind === 'place' ? ['establishing view'] : ['portrait', 'establishing view'];
  const cover = options.find(photo => viewpoints.includes(photo.viewpoint) && score(photo) >= score(options[0]) - 1) ?? options[0];
  const alternatives = ranked.filter(photo => photo.id !== cover.id && photo.visualScore >= 6 && score(photo) >= score(cover) - 3);
  alternatives.sort((a, b) => score(b) - score(a) + Number(visualRole(b) !== visualRole(cover)) - Number(visualRole(a) !== visualRole(cover)));
  return [cover, ...alternatives.slice(0, 2)].map(asset => ({ id: asset.id, ...suggestedCrop(asset, frame) }));
}

export function suggestedSequence(assets: Asset[], frame: Media['frame'], idea?: Idea, kind: SequenceKind = 'ready'): Media {
  const ranked = photoPool(assets, idea, kind);
  const lead = suggestedCovers(assets, frame, idea, kind)[0];
  const cover = ranked.find(photo => photo.id === lead?.id);
  if (!cover) return { frame, slides: [] };
  const sequence = [cover];
  const addsDetail = (photo: Asset) => {
    const words = (value: Asset) => new Set((value.visualDetail || '').toLowerCase().match(/[\p{L}\p{N}]{4,}/gu));
    const candidate = words(photo);
    return candidate.size >= 4 && sequence.every(existing => {
      const seen = words(existing);
      return [...candidate].filter(word => !seen.has(word)).length >= 3;
    });
  };
  const items = idea?.commission?.items || [];
  for (const item of items) {
    if (sequence.some(photo => photo.itemSubject === item.subject)) continue;
    const exact = ranked.find(photo => photo.itemSubject === item.subject);
    if (exact) sequence.push(exact);
  }
  if (items.length) return { frame, slides: sequence.map(asset => ({ id: asset.id, ...suggestedCrop(asset, frame) })) };
  for (const viewpoint of ['establishing view', 'portrait', 'alternate view', 'document', 'detail', 'other']) {
    if (sequence.some(photo => photo.viewpoint === viewpoint)) continue;
    const options = ranked.filter(photo => photo.viewpoint === viewpoint && !sequence.includes(photo) &&
      (visualRole(photo) !== 'Briefing' || visualRole(cover) === 'Briefing') &&
      (photo.visualScore >= Math.max(5, cover.visualScore - 3) || !photo.vision));
    const choice = options.find(photo => photo.visualScore >= (options[0]?.visualScore ?? 0) - 1
      && !sequence.some(existing => existing.sourceName === photo.sourceName)) ?? options[0];
    if (choice) sequence.push(choice);
  }
  const supporting = ranked.find(photo => !sequence.includes(photo) && photo.visualRelation?.role === 'supporting' &&
    photo.visualScore >= 6 && !sequence.some(selected => selected.visualType === photo.visualType));
  if (supporting && sequence.length < 5) sequence.splice(Math.min(2, sequence.length), 0, supporting);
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
    const alternate = ranked.find(photo => photo.id !== cover.id && photo.visualScore >= 6 &&
      (visualRole(photo) !== visualRole(cover) || photo.viewpoint !== cover.viewpoint ||
        photo.visualScore >= 7 && addsDetail(photo) && photo.visualFocus && cover.visualFocus &&
          Math.hypot(photo.visualFocus.x - cover.visualFocus.x, photo.visualFocus.y - cover.visualFocus.y) > 25 ||
        photo.documentedCollection === cover.documentedCollection &&
        Boolean(photo.catalogueItem && cover.catalogueItem && photo.catalogueItem !== cover.catalogueItem)));
    if (alternate) sequence.push(alternate);
  }
  // End on a specific visual observation where a stronger detail or closing frame exists.
  const limit = sequence.length >= 6 && sequence[5].visualScore >= 7 ? 6 : 5;
  const paced = sequence.slice(0, limit);
  const close = paced.findLastIndex((asset, index) => index > 1 && asset.viewpoint === 'detail' && editorialScore(asset, idea) >= 6);
  if (close > 1 && close < paced.length - 1) paced.push(...paced.splice(close, 1));
  return { frame, slides: paced.map(asset => ({ id: asset.id, ...suggestedCrop(asset, frame) })) };
}

// Choose an initial canvas from the actual sequence, not from unused search hits.
// Preserve an existing design, including a deliberately chosen empty non-default frame.
export function initialLayout(assets: Asset[], media: Media, idea?: Idea, kind: SequenceKind = 'ready'): Media {
  const proposed = suggestedSequence(assets, media.frame, idea, kind);
  if (media.slides.length || media.frame !== 'portrait' || !proposed.slides.length) return proposed;
  const photos = proposed.slides.map(slide => assets.find(item => item.id === slide.id)!);
  if (photos.some(photo => !photo.width || !photo.height || photo.fileState === 'native')) return proposed;
  // Favor taller layouts when similar. Count the lead twice and protect the
  // worst crop so a single panoramic image cannot dominate a portrait essay.
  const score = (ratio: number) => {
    const fits = photos.map(({ width, height }) => Math.min(width / height / ratio, ratio * height / width));
    return (fits.reduce((a, b) => a + b, 0) + fits[0] + Math.min(...fits)) / (fits.length + 2);
  };
  const square = score(1);
  const landscape = score(1080 / 566) - .09;
  if (Math.max(square, landscape) < score(.8) + .05) return proposed;
  return suggestedSequence(assets, landscape > square ? 'landscape' : 'square', idea, kind);
}

export function sequenceNotes(media: Media, assets: Asset[]) {
  return media.slides.flatMap((slide, index) => {
    const asset = assets.find(candidate => candidate.id === slide.id);
    if (!asset) return [];
    const isLead = index === 0;
    const isClose = !isLead && index === media.slides.length - 1;
    const role = isLead ? (media.slides.length === 1 ? 'Single-image lead' : 'Lead') : isClose ? 'Closing frame' : 'Supporting frame';
    const reason = asset.visualRelation?.role === 'supporting' ? asset.visualRelation.basis :
      asset.catalogueItem && asset.documentedCollection ? 'A distinct leaf from the original collection.' : asset.viewpoint === 'detail' ? 'Brings the specific detail up close.' :
      asset.viewpoint === 'document' ? 'Adds a photographed record or original artifact.' :
      asset.viewpoint === 'establishing view' ? 'Shows the subject in its wider setting.' :
      asset.viewpoint === 'portrait' ? 'Puts the person at the center of the sequence.' : asset.relevance === 'contextual'
        ? 'Shows surrounding context. The exact event or subject is unconfirmed.' : 'Offers another documented view of the subject.';
    const treatment = asset.medium === 'digital-artifact' || slide.fit === 'contain' ? 'Keep the full original frame visible.' :
      isLead && asset.visualScore >= 7 ? 'Try the image alone. Add a short headline if the subject needs naming.' :
      asset.viewpoint === 'document' ? 'A short label can identify the record and its date.' : '';
    return [{ id: asset.id, title: asset.title, role, reason, treatment, observation: asset.vision ? asset.visualDetail : undefined,
      edit: asset.eligibility.edits ? asset.visualEdit : undefined }];
  });
}

export const trackSearch = (music: Extract<MusicChoice, { kind: 'track' }>) => music.track.artist + ' — ' + music.track.title;
export const musicCarouselKey = (media: Media) => JSON.stringify([media.frame, media.slides.map(slide =>
  [slide.id, slide.x, slide.y, slide.fit, slide.composition?.style, slide.composition?.position])]);
