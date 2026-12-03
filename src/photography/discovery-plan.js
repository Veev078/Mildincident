import {createHash} from 'node:crypto';
import {safePhotoReference} from '../n8n/photo-url-guard.js';
import {requireThat} from '../errors.js';
import {automaticPhotoPlan, supportedProjectPage} from './project-sources.js';
import {namesPhoto, photoWords, sourcePageKey, websiteGraphic} from './project-identity.js';
import {PHOTO_DIRECTIONS} from './story-intelligence.js';

export const photoHash = value => createHash('sha256').update(value).digest('hex');
const stop = new Set('about after also and are behind been before by containing could for found frame frames from have her here his how image images including into its look made making more original photo photographs photography project search series show some story than that the their them then there these this those through under used using video was were what when where which while who why will with would'.split(' '));
const words = value => [...new Set(photoWords(value).split(' ').filter(word => word.length >= 3 && !stop.has(word) && !/^\d+$/.test(word)))];
const text = (value, max) => String(value || '').replace(/\s+/g, ' ').trim().slice(0, max);

export function discoveryPlan(story, {direction='best', custom='', assetId=null}) {
  requireThat(Object.hasOwn(PHOTO_DIRECTIONS, direction) && typeof custom === 'string' && custom.length <= 300 &&
    (direction !== 'custom' || custom.trim().length >= 2), 'INVALID_PHOTO_QUERY', 'Choose a photographic direction or enter a search of at least two characters.');
  const anchor = assetId === null ? null : story.media?.find(asset => asset.id === assetId);
  requireThat(assetId === null || anchor?.localPreview, 'INVALID_PHOTO_TARGET', 'Choose a saved image on this story for search context.');
  const base = automaticPhotoPlan(story, {direction, custom});
  const {identity} = base;
  const subject = text(story.subject || story.title, 240);
  const draft = story.localDraft?.stale ? null : story.localDraft;
  const title = text(draft?.title ?? story.title, 160);
  const context = [subject, title, text(draft?.hook ?? story.hook, 200), text(story.researchDirection?.prompt, 240)];
  const quoted = context.slice(0,2).flatMap(value => [...value.matchAll(/[“"‘]([^”"’]{3,90})[”"’]/gu)].map(m => m[1]));
  const maker = identity.maker || identity.photographer;
  const phrases = [identity.project, identity.series, ...quoted].filter(Boolean);
  const years = [...new Set((subject.match(/\b(?:18|19|20)\d{2}\b/g)||context.slice(1).join(' ').match(/\b(?:18|19|20)\d{2}\b/g)||[]))].slice(0,4);
  const primaryTerms = words(subject).slice(0, 12);
  const namedQuery = [maker, phrases[0]].filter(Boolean).join(' ');
  const shortSubject = primaryTerms.slice(0, 6).join(' ');
  const imageName = anchor?.localPreview?.originalName?.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ');
  const imageTerms = words([anchor?.creator, anchor?.sourceCaption, anchor?.title, imageName].filter(Boolean).join(' ')).slice(0,5).join(' ');
  const qualifier = {
    archive:'archive contact sheet', candid:'candid documentary', striking:'close up', behind:'behind the scenes',
    surprise:'outtakes alternate frames', context:'historical context', custom:custom.trim(),
  }[direction];
  const notes = draft?.creativeBrief?.notes;
  const extra = [qualifier, imageTerms || words(notes).slice(0,4).join(' '), years[0]].filter(Boolean).join(' ');
  const searchSubject = namedQuery || shortSubject || subject || title;
  const queries = [extra && [searchSubject, extra].join(' '), searchSubject, primaryTerms.slice(0,3).join(' ') || title]
    .map(q => text(q, 220)).filter(q => q.length >= 2);
  const queryVariants = [...new Map(queries.map(q => [photoWords(q), q])).values()].slice(0,3);
  if (!queryVariants.length) queryVariants.push(subject || title || 'photography');

  const pages = new Map();
  const add = (url, label) => {
    const safe = safePhotoReference(url);
    const key = sourcePageKey(safe);
    if (key && !pages.has(key)) pages.set(key, {url:safe, title:text(label, 240) || new URL(safe).hostname, readable:supportedProjectPage(safe)});
  };
  add(anchor?.sourceUrl, anchor?.title);
  add(story.researchDirection?.sourceUrl, 'Source from the story brief');
  for (const url of base.sourceCandidates) {
    const record = [...(story.recordedProjectLinks || []), ...(story.research || [])].find(link => link.url === url);
    add(url, record?.label || record?.title);
  }
  const recorded = [...pages.values()].slice(0, 16);
  const references = (story.media || []).filter(a => !a.localPreview && !a.galleryPhoto)
    .map(a => ({id:a.id, sourceUrl:safePhotoReference(a.sourceUrl), fileUrl:safePhotoReference(a.sourceImageUrl || a.fileUrl),
      previewUrl:safePhotoReference(a.sourcePreviewUrl || a.previewUrl)})).filter(a => a.sourceUrl).slice(0, 80);
  const sources = recorded.map(record => record.url).join(' ');
  const retainedContext=(story.research||[]).slice(0,12).map(row=>text(row.claim||row.capturedTextExcerpt,250)).join(' ');
  const archiveIdList=value=>[...new Set([...value.matchAll(/\bPIA\d{5}\b/gi)].map(m=>m[0].toUpperCase()))];
  const requestedArchiveIds=archiveIdList(direction==='custom'?custom:'');
  const archiveIds = [...new Set([...requestedArchiveIds,...archiveIdList(context.join(' ')+' '+sources+' '+retainedContext)])].slice(0,6);
  return {
    direction, custom:direction === 'custom' ? custom.trim() : '', queries:queryVariants, recorded, references, archiveIds, requestedArchiveIds,
    subject, identity, primaryTerms, titleTerms:words(title).slice(0,8), imageTerms:words(imageTerms),
    contextTerms:words(context.slice(2).join(' ')).slice(0,12), phrases, years,
    searchTerms:words(qualifier), contextBasis:anchor ? 'story_and_saved_image_metadata' : 'story_metadata',
  };
}

// Only item-level metadata enters the score. A matching page, decoded file or
// image credit alone cannot establish what the image depicts.
export function candidateMatch(photo, plan) {
  const caption = [photo.title, photo.sourceCaption || photo.description, photo.series].filter(Boolean).join(' ');
  const corpus = new Set(words(caption));
  const hits = (terms, tokens=corpus) => terms.filter(term => tokens.has(term)).length;
  const graphic = websiteGraphic(photo) || photo.sourceRelation === 'page_cover' ||
    ['page_cover','publication_cover','publication_spread','design_documentation'].includes(photo.materialType) ||
    /\b(?:site banner|press logo|social preview)\b/i.test(caption);
  const title = new Set(words(photo.title));
  const subjectHits = hits(plan.primaryTerms), titleHits = hits(plan.titleTerms);
  const named = plan.phrases.some(phrase => namesPhoto(caption, phrase));
  const maker = namesPhoto(caption, plan.identity.maker || plan.identity.photographer);
  const exactId = plan.archiveIds.includes(photo.providerId);
  const yearMatches = plan.years.some(year => new RegExp('\\b'+year+'\\b').test(photo.date || caption));
  const yearConflict = plan.years.length === 1 && /^\d{4}/.test(photo.date || '') && !yearMatches &&
    Boolean(['capture','archive_record_date'].includes(photo.dateBasis) || photo.sourceYears?.length && photo.dateContext === 'different_year_context');
  const direct = !graphic && !yearConflict && (exactId || photo.sourceRelation === 'subject_caption_match' ||
    (named && (maker || subjectHits >= 2)) || (plan.primaryTerms.length >= 2 && subjectHits >= Math.max(2, Math.ceil(plan.primaryTerms.length * 0.6))) ||
    (plan.primaryTerms.length === 1 && plan.primaryTerms[0].length >= 5 && hits(plan.primaryTerms, title) === 1));
  const score = (direct ? 50 : 0) + subjectHits*6 + titleHits*4 + (named ? 20 : 0) + (maker ? 8 : 0) +
    hits(plan.primaryTerms, title)*5 + hits(plan.contextTerms) + hits(plan.imageTerms)*2 + hits(plan.searchTerms)*3 +
    (yearMatches ? 7 : 0) - (yearConflict ? 12 : 0);
  return {direct, score:graphic ? -100 : score, graphic, yearConflict};
}

export function itemKeys(photo) {
  const values = [photo.fileUrl, photo.sourceImageUrl, photo.previewUrl, ...(photo.referenceVariants || [])];
  const pia = photo.providerId?.match(/^PIA\d{5}$/);
  // PIA IDs distinguish the archive records. Derivatives (annotated, cropped,
  // differently coloured) remain separate unless their resource IDs match.
  const keys = pia && photo.provider === 'nasa' ? ['nasa:'+pia[0].toUpperCase()] : [];
  for (const value of values) {
    if (!safePhotoReference(value)) continue;
    const url = new URL(value);
    url.hash = '';
    for (const key of [...url.searchParams.keys()]) if (/^utm_|^(?:fbclid|gclid)$/i.test(key)) url.searchParams.delete(key);
    url.searchParams.sort();
    keys.push(url.href);
  }
  return [...new Set(keys)];
}
