import { EnglishReview } from './translation.tsx';
import React, { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ArrowLeft, ArrowRight, Camera, Check, ChevronLeft, ChevronRight, CircleAlert, ExternalLink, FileText, GripVertical, Image, Layers,
  LoaderCircle, Music2, Plus, RefreshCw, Scan, Send, Sparkles, Undo2, Upload, X,
} from 'lucide-react';
import { textSlide, contentLanguages, preparationActive, preparationBlocksHandoff, type Asset, type Bootstrap, type Brand, type Composition, type CaptionBasis, type CaptionOptions, type Media, type PermissionInput, type PrivatePermissionInput, type StepName, type Story, type Workspace } from '../shared/domain.ts';
import { distinctVisuals, musicCarouselKey, plannableVisual, rankedPhotoBoard, sequenceNotes, suggestedCovers, initialLayout, visualLibrarySection, type VisualLibrarySection } from '../shared/production.ts';
import { prepareCaption, slideCredit } from '../server/rights.ts';
import { api, brandPath, message, RequestError } from './api.ts';
import type { OperationCost, UsageOperation } from '../shared/api-usage.ts';
import { UsageFeedback } from './usage.tsx';
import { MusicFinishing, MusicPanel, type MusicEdit } from './music.tsx';
import { Feedback } from './feedback.tsx';
import { ComposeSlide, compositionDefaults, useCompositionPreview } from './composition.tsx';
import { AssetImage, hasPreview, PhotoInspection, photoPath, PhotoTile, PreviewCredit } from './photo-board.tsx';

type StudioProps = {
  id: string; brand: Bootstrap['brands'][number]; data: Bootstrap; publications?: Bootstrap['brands'];
  onBack: (reviewId?: string) => void; onUpdate: (story: Story) => void;
};
type Suggestion = { text: string; method: string; basis: CaptionBasis; range?: [number, number]; base: string; mode: CaptionOptions['mode'] };
type Edit<T> = { value: T; base: T };
type SavedStudioEdits = { caption: (Edit<string> & { basis: CaptionBasis }) | null; media: Edit<Media> | null };
type PermissionRequest = PermissionInput | PrivatePermissionInput;
const initMedia: Media = { frame: 'portrait', slides: [] };
const sameMedia = (a: Media, b: Media) => JSON.stringify(a) === JSON.stringify(b);
const stepLabels: Record<StepName, string> = { photos: 'Photography', caption: 'Caption', music: 'Music' };
const libraryLabels = { all: 'All', selected: 'Selected', ready: 'Ready to publish', permission: 'Permission needed' };
type PhotoFilter = keyof typeof libraryLabels;
const librarySections = Object.keys(libraryLabels) as PhotoFilter[];


export function Studio({ id, brand, data, publications = data.brands, onBack, onUpdate }: StudioProps) {
  const endpoint = brandPath(brand.id) + '/stories/' + id;
  const designDefaults = { ...compositionDefaults, contrast: brand.settings?.slideContrast || compositionDefaults.contrast,
    alignment: brand.settings?.slideAlignment || compositionDefaults.alignment };
  const draftKey = 'mi-studio-edits:' + brand.id + '/' + id;
  const [recovered] = useState<SavedStudioEdits>(() => {
    try { return JSON.parse(sessionStorage.getItem(draftKey) || 'null') || { caption: null, media: null }; }
    catch { return { caption: null, media: null }; }
  });
  const [bundle, setBundle] = useState<Workspace | null>(null);
  const [captionEdit, setCaptionEdit] = useState(recovered.caption);
  const [mediaEdit, setMediaEdit] = useState(recovered.media);
  const [length, setLength] = useState<NonNullable<CaptionOptions['length']>>('adaptive');
  const [copyDirection, setCopyDirection] = useState('');
  const [focusOn, setFocusOn] = useState(0);
  const [busy, setBusy] = useState<string[]>([]);
  const inFlight = useRef(new Set<string>());
  const [error, setError] = useState('');
  const [openError, setOpenError] = useState('');
  const [canReview, setCanReview] = useState(false);
  const [openAttempt, setOpenAttempt] = useState(0);
  const [syncError, setSyncError] = useState(false);
  const [notice, setNotice] = useState('');
  const [immediateCosts, setImmediateCosts] = useState<OperationCost[]>([]);
  const reportCost = (cost: OperationCost) => setImmediateCosts(current => [cost, ...current.filter(item => item.operation !== cost.operation)]);
  const costFor = (operation: UsageOperation) => immediateCosts.find(item => item.operation === operation)
    ?? bundle?.apiUsage?.find(item => item.operation === operation);
  const [suggestion, setSuggestion] = useState<Suggestion | null>(null);
  const [direction, setDirection] = useState('');
  const [refining, setRefining] = useState(false);
  const [manual, setManual] = useState(false);
  const [tab, setTab] = useState<PhotoFilter>('all');
  const [visibleLimit, setVisibleLimit] = useState(12);
  const [inspection, setInspection] = useState<string>();
  const [replacing, setReplacing] = useState<string>();
  const [history, setHistory] = useState<Array<{ media: Media; focus: number }>>([]);
  const dragging = useRef<string | undefined>(undefined);
  const [dropTarget, setDropTarget] = useState<string>();
  const [draftId, setDraftId] = useState('');
  const [cropOpen, setCropOpen] = useState(false);
  const textArea = useRef<HTMLTextAreaElement>(null);
  const library = useRef<HTMLElement>(null);
  useEffect(() => {
    const request = new AbortController();
    setOpenError('');
    setCanReview(false);
    api<Workspace>(endpoint, { signal: AbortSignal.any([request.signal, AbortSignal.timeout(18000)]) }).then(result => {
      if (request.signal.aborted) return;
      onUpdate(result.story);
      if (result.story.trashedAt) setOpenError('Restore this story from Archive.');
      else if (result.story.status === 'approved') setBundle(result);
      else {
        setCanReview(result.story.status === 'candidate');
        setOpenError(result.story.status === 'candidate' ? 'This idea is still in Discover.' : 'This story was skipped.');
      }
    }).catch(error => {
      if (!request.signal.aborted) setOpenError(error instanceof RequestError && error.status === 404
        ? 'This story is unavailable in this workspace.' : 'Studio couldn’t load this story. Check the saved workspace and try again.');
    });
    return () => request.abort();
  }, [endpoint, openAttempt]);

  const draft = bundle?.receipt;
  const locked = Boolean(draft && draft.state !== 'rejected');
  const caption = captionEdit?.value ?? bundle?.story.caption ?? '';
  const media = mediaEdit?.value ?? bundle?.story.media ?? initMedia;
  const dirty = Boolean(captionEdit || mediaEdit);
  useEffect(() => {
    try {
      if (dirty) sessionStorage.setItem(draftKey, JSON.stringify({ caption: captionEdit, media: mediaEdit }));
      else sessionStorage.removeItem(draftKey);
    } catch { /* Saving directly still works if storage is unavailable. */ }
  }, [draftKey, dirty, captionEdit, mediaEdit]);
  const preparation = bundle?.story.creative.preparation;
  const preparing = preparationActive(preparation);
  const photoResearch = bundle?.photoResearch;
  const feedback = photoResearch?.feedback;
  const photoSearching = busy.includes('photos') || photoResearch?.state === 'running';
  const changedElsewhere = Boolean(bundle && ((captionEdit && captionEdit.base !== bundle.story.caption)
    || (mediaEdit && !sameMedia(mediaEdit.base, bundle.story.media))));
  useEffect(() => {
    if (!preparing && !photoSearching) { setSyncError(false); return; }
    const request = new AbortController();
    let timeout: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const result = await api<Workspace>(endpoint, { signal: AbortSignal.any([request.signal, AbortSignal.timeout(12000)]) });
        if (request.signal.aborted) return;
        receive(result);
        setSyncError(false);
        if (preparationActive(result.story.creative.preparation) || result.photoResearch?.state === 'running' || inFlight.current.has('photos')) {
          timeout = setTimeout(poll, photoSearching ? 1500 : 800);
        }
      } catch {
        if (request.signal.aborted) return;
        setSyncError(true);
        timeout = setTimeout(poll, 2500);
      }
    };
    timeout = setTimeout(poll, photoSearching ? 900 : 550);
    return () => { request.abort(); clearTimeout(timeout); };
  }, [endpoint, preparing, preparation?.id, photoSearching]);
  const assets = bundle?.assets || [];
  const groups: Record<VisualLibrarySection | 'diagnostics', Asset[]> = { ready: [], permission: [], research: [], unavailable: [], diagnostics: [] };
  for (const asset of assets) groups[visualLibrarySection(asset)].push(asset);
  const relevanceOrder = { exact: 0, contextual: 1, uncertain: 2, rejected: 3 };
  for (const group of Object.values(groups)) group.sort((a, b) => relevanceOrder[a.relevance] - relevanceOrder[b.relevance] ||
    Number(hasPreview(b)) - Number(hasPreview(a)) || b.visualScore - a.visualScore);
  const ready = rankedPhotoBoard(groups.ready, bundle?.story.idea);
  const chosen = media.slides.flatMap(slide => assets.find(asset => asset.id === slide.id) || []);
  const board = rankedPhotoBoard(assets, bundle?.story.idea);
  const libraries = { all: board, selected: chosen, ready, permission: rankedPhotoBoard(groups.permission, bundle?.story.idea) };
  const libraryAssets = libraries[tab];
  const references = distinctVisuals(assets.filter(asset => !hasPreview(asset) && !asset.dismissed && plannableVisual(asset)));
  const otherLeads = assets.filter(asset => !board.includes(asset) && !references.includes(asset) && !asset.dismissed && asset.relevance !== 'rejected');
  const inspected = assets.find(asset => asset.id === inspection);
  const activeIndex = Math.min(focusOn, Math.max(0, media.slides.length - 1));
  const activeSlide = media.slides[activeIndex];
  const displayed = assets.find(asset => asset.id === activeSlide?.id);
  const composed = activeSlide?.composition;
  const compositionPreview = useCompositionPreview(endpoint, media.frame, composed && (textSlide(activeSlide) || displayed?.eligibility.edits) ? activeSlide : undefined);
  const stageReady = displayed?.hasImage && displayed.eligibility.status === 'ready';
  const stageHasPreview = Boolean(displayed && hasPreview(displayed));
  const stageCanCrop = Boolean(stageHasPreview && displayed?.eligibility.edits);
  const stageUrl = displayed ? photoPath(endpoint, displayed, stageReady ? media : undefined) : '';
  const [renderedStage, setRenderedStage] = useState('');
  useEffect(() => {
    const timeout = setTimeout(() => setRenderedStage(stageUrl), cropOpen ? 220 : 0);
    return () => clearTimeout(timeout);
  }, [stageUrl, cropOpen]);
  const blocker = chosen.find(asset => !asset.hasImage || asset.eligibility.status !== 'ready');
  const sequence = initialLayout(assets, media, bundle?.story.idea);
  const working = initialLayout(assets, media, bundle?.story.idea, 'working');
  const useWorkingGuide = (tab === 'permission' || tab !== 'ready' && !sequence.slides.length) &&
    working.slides.some(slide => !ready.some(asset => asset.id === slide.id));
  const guide = useWorkingGuide ? working : sequence;
  const recommended = sequenceNotes(guide, assets);
  const changesOrder = guide.slides.map(slide => slide.id).join('/') !== chosen.map(asset => asset.id).join('/');
  const sequenceFits = guide.slides.length + media.slides.filter(textSlide).length <= 10;
  const coverOptions = suggestedCovers(assets, media.frame, bundle?.story.idea, useWorkingGuide ? 'working' : 'ready');
  const replacement = sequence.slides.flatMap(slide => ready.find(asset => asset.id === slide.id) || [])
    .concat(ready).find(asset => !chosen.some(item => item.id === asset.id));
  const finalCaption = bundle?.approvedCaption ?? prepareCaption(caption,
    chosen.filter(asset => asset.eligibility.status === 'ready').map(asset => {
      const slide = media.slides.find(slide => slide.id === asset.id);
      return slideCredit(asset.eligibility.credit, Boolean(slide?.composition), asset.fileState === 'native', slide?.fit === 'contain');
    }), bundle?.story.preset.language);
  const captionLength = [...finalCaption].length;
  const provisional = (captionEdit?.basis ?? bundle?.story.creative.captionBasis) === 'provisional';
  const captionOutdated = Boolean(!captionEdit && caption.trim() && bundle?.story.creative.captionForCarousel &&
    bundle.story.creative.captionForCarousel !== musicCarouselKey(media));
  const oper = (name: string) => busy.includes(name);

  function setCaption(value: string, basis: CaptionBasis = 'manual') {
    if (!bundle) return;
    setCaptionEdit(edit => value === bundle.story.caption ? null : { base: edit?.base ?? bundle.story.caption, value, basis });
  }
  function setMedia(next: Media | ((media: Media) => Media)) {
    if (!bundle) return;
    setMediaEdit(edit => {
      const current = edit?.value ?? bundle.story.media;
      const value = typeof next === 'function' ? next(current) : next;
      return sameMedia(value, bundle.story.media) ? null : { base: edit?.base ?? bundle.story.media, value };
    });
  }
  async function action(name: string, run: () => Promise<void>) {
    if (inFlight.current.has(name)) return;
    inFlight.current.add(name);
    setError(''); setNotice('');
    setBusy(current => [...current, name]);
    try { await run(); }
    catch (error) { setError(message(error)); }
    finally {
      inFlight.current.delete(name);
      setBusy(current => current.filter(item => item !== name));
    }
  }
  function receive(result: Workspace) {
    if (result.apiUsage) setImmediateCosts([]);
    setBundle(current => current && current.story.revision > result.story.revision ? current : result);
    onUpdate(result.story);
  }
  async function save() {
    if (!bundle || changedElsewhere) return;
    await action('save', async () => {
      let result: Workspace;
      try {
        result = await api<Workspace>(endpoint, { method: 'PATCH', body: {
          revision: bundle.story.revision, ...(captionEdit ? { caption, captionBasis: captionEdit.basis } : {}), ...(mediaEdit ? { media } : {}),
        } });
      } catch (error) {
        if (error instanceof RequestError && [400, 401, 403, 404].includes(error.status)) throw error;
        const latest = await api<Workspace>(endpoint, { signal: AbortSignal.timeout(12000) });
        receive(latest);
        if ((captionEdit && (caption !== latest.story.caption || captionEdit.basis !== latest.story.creative.captionBasis))
          || (mediaEdit && !sameMedia(media, latest.story.media))) {
          throw new Error('We refreshed the saved story. Your edits are still open.');
        }
        result = latest;
      }
      setCaptionEdit(current => current === captionEdit ? null : current && { ...current, base: result.story.caption });
      setMediaEdit(current => current === mediaEdit ? null : current && { ...current, base: result.story.media });
      receive(result); setNotice('Caption and carousel saved.');
    });
  }
  async function prepare(retryPhotos = false) {
    if (!bundle || dirty) return;
    await action('prepare', async () => {
      try {
        receive(await api<Workspace>(endpoint + '/prepare', { method: 'POST', signal: AbortSignal.timeout(15000),
          body: { revision: bundle.story.revision, ...(retryPhotos ? { retryPhotos: true } : {}) } }));
      } catch (error) {
        const latest = await api<Workspace>(endpoint, { signal: AbortSignal.timeout(12000) }).catch(() => null);
        if (!latest) throw error;
        receive(latest);
        const saved = latest.story.creative.preparation;
        if (!saved || (!preparationActive(saved) && saved.id === preparation?.id)) throw error;
      }
    });
  }
  async function editMusic(edit: MusicEdit) {
    if (!bundle) return;
    await action('music', async () => {
      receive(await api<Workspace>(endpoint + '/music', { method: 'PUT', body: { ...edit, revision: bundle.story.revision } }));
    });
  }
  async function findPhotos(like?: string, visualDirection = direction, retry = false) {
    await action('photos', async () => {
      setTab('all'); setVisibleLimit(12);
      try {
        const result = await api<Workspace>(endpoint + '/photos', { method: 'POST', signal: AbortSignal.timeout(15000),
          body: { direction: visualDirection, background: true, ...(like ? { like } : {}), ...(retry ? { retry } : {}) } });
        receive(result); setRefining(false);
      } catch (error) {
        const latest = await api<Workspace>(endpoint, { signal: AbortSignal.timeout(12000) }).catch(() => null);
        if (latest) receive(latest);
        if (latest?.photoResearch?.state === 'running') {
          setRefining(false);
          return;
        }
        if (error instanceof RequestError && (error.status < 500 || error.code === 'media_busy')) throw error;
        throw new Error(latest?.photoResearch?.state === 'interrupted'
          ? 'Photo research was interrupted. Saved results are below. Search again when you’re ready.'
          : 'The photo search stopped responding. Check the current results before searching again.');
      }
    });
  }
  async function suggest(refine: boolean, mode: CaptionOptions['mode'] = 'draft') {
    const field = textArea.current;
    const range = field && field.selectionEnd > field.selectionStart ? [field.selectionStart, field.selectionEnd] as [number, number] : undefined;
    if (refine && !range) { setError('Highlight the passage you want to refine in the caption.'); field?.focus(); return; }
    const selection = range && refine ? caption.slice(...range) : undefined;
    const opening = mode === 'hook' && caption ? [0, caption.indexOf('\n\n') >= 0 ? caption.indexOf('\n\n') : caption.length] as [number, number] : undefined;
    await action('caption', async () => {
      const result = await api<Pick<Suggestion, 'text' | 'method' | 'basis'>>(endpoint + '/caption', { method: 'POST', onUsage: reportCost, body: {
        length, mode, current: caption, ...(mediaEdit ? { selectionMedia: media } : {}),
        ...(selection ? { selection } : {}), ...(copyDirection ? { direction: copyDirection } : {}),
      } });
      setSuggestion({ ...result, range: refine ? range : opening, mode, base: caption });
    });
  }
  function applySuggestion() {
    if (!suggestion) return;
    const { range, base, text } = suggestion;
    if (caption !== base) {
      setError('The caption changed after this proposal. Request a new version to keep your edits.');
      return;
    }
    const revised = range ? caption.slice(0, range[0]) + text + caption.slice(range[1]) : text;
    if (revised.length > 2200) { setError('This proposal would put the caption over 2,200 characters. Shorten it before applying.'); return; }
    setCaption(revised, range ? captionEdit?.basis ?? bundle?.story.creative.captionBasis ?? 'manual' : suggestion.basis);
    setSuggestion(null);
  }
  function changeSlides(slides: Media['slides'], focus: number, frame = media.frame) {
    const next = { frame, slides };
    if (sameMedia(media, next)) return;
    setHistory(current => [...current, { media, focus: activeIndex }].slice(-12));
    setMedia(next);
    setFocusOn(Math.max(0, focus));
  }
  function undoSelection() {
    const prior = history.at(-1);
    if (!prior) return;
    setMedia({ ...prior.media, slides: prior.media.slides.map(slide => media.slides.find(current => current.id === slide.id) || slide) });
    setFocusOn(prior.focus);
    setHistory(current => current.slice(0, -1));
    setReplacing(undefined);
  }
  function photoSlide(asset: Asset) {
    return media.slides.find(slide => slide.id === asset.id) || coverOptions.find(slide => slide.id === asset.id) ||
      { id: asset.id, x: 50, y: 50, fit: asset.eligibility.edits ? undefined : 'contain' as const };
  }
  function choosePhoto(asset: Asset) {
    if (locked) return;
    const index = media.slides.findIndex(slide => slide.id === asset.id);
    if (!replacing && index >= 0) return remove(index);
    if (!plannableVisual(asset)) return;
    if (replacing) {
      const target = media.slides.findIndex(slide => slide.id === replacing);
      setReplacing(undefined);
      if (target < 0 || index === target) return;
      const slides = [...media.slides];
      const original = slides[target];
      if (index >= 0) {
        [slides[index], slides[target]] = [original, slides[index]];
      } else {
        slides[target] = { ...photoSlide(asset), ...(asset.eligibility.edits && original.composition && !textSlide(original) ? { composition: original.composition } : {}) };
      }
      changeSlides(slides, target);
      return;
    }
    if (media.slides.length < 10) changeSlides([...media.slides, photoSlide(asset)], media.slides.length);
  }
  function setCover(asset: Asset) {
    if (!plannableVisual(asset) || locked || media.slides.length >= 10 && !chosen.some(photo => photo.id === asset.id)) return;
    changeSlides([photoSlide(asset), ...media.slides.filter(slide => slide.id !== asset.id)], 0);
  }
  function applySequence(next: Media) {
    if (!sequenceFits) return;
    const slides = next.slides.map(item => media.slides.find(slide => slide.id === item.id && !textSlide(slide)) || item);
    for (const [index, slide] of media.slides.entries()) if (textSlide(slide)) slides.splice(index, 0, slide);
    changeSlides(slides, 0, next.frame);
    setReplacing(undefined);
  }
  function addTextSlide() {
    if (!bundle || media.slides.length >= 10) return;
    const idea = bundle.story.idea;
    const composition: Composition = { ...designDefaults, position: 'center', style: 'text', headline: (idea.detail || idea.title).length <= 120
      ? idea.detail || idea.title : idea.title.slice(0, 120) };
    changeSlides([...media.slides, { id: crypto.randomUUID(), x: 50, y: 50, composition }], media.slides.length);
  }
  function editComposition(composition?: Composition) {
    setMedia(current => ({ ...current, slides: current.slides.map(slide => {
      if (slide.id !== activeSlide?.id) return slide;
      const { composition: _prior, ...photo } = slide;
      return composition ? { ...photo, composition } : photo;
    }) }));
  }
  function reorder(index: number, next: number) {
    const slides = [...media.slides];
    if (!slides[index] || !slides[next] || index === next) return;
    const [slide] = slides.splice(index, 1);
    slides.splice(next, 0, slide);
    changeSlides(slides, next);
  }
  function remove(index: number) {
    const slides = media.slides.filter((_, i) => i !== index);
    const focus = slides.findIndex(slide => slide.id === activeSlide?.id);
    changeSlides(slides, focus < 0 ? Math.min(index, slides.length - 1) : focus);
  }
  async function approve() {
    if (!bundle) return;
    await action('draft', async () => {
      receive(await api<Workspace>(endpoint + '/draft', { method: 'POST', body: { approve: true, revision: bundle.story.revision } }));
    });
  }
  async function reconcile(event: FormEvent) {
    event.preventDefault();
    await action('verify', async () => {
      receive(await api<Workspace>(endpoint + '/verify-draft', { method: 'POST', body: draftId.trim() ? { id: draftId.trim() } : {} }));
    });
  }
  const checkPermission = (asset: Asset, request: PermissionRequest) => action('permission', async () => {
    receive(await api<Workspace>(endpoint + '/assets/' + asset.id + '/permission', { method: 'POST', body: request }));
  });
  const markPermissionPending = (asset: Asset) => action('permission', async () => {
    receive(await api<Workspace>(endpoint + '/assets/' + asset.id + '/permission-pending', { method: 'POST', body: {} }));
  });
  const toggleBoard = (asset: Asset) => action('photo-board', async () => {
    receive(await api<Workspace>(endpoint + '/assets/' + asset.id + '/board', { method: 'PATCH', body: { dismissed: !asset.dismissed } }));
    setInspection(undefined);
  });
  function photoReplacement() {
    if (!replacement) {
      library.current?.scrollIntoView({ behavior: 'smooth' });
      void findPhotos();
      return;
    }
    changeSlides(media.slides.map(slide => slide.id === blocker?.id ? photoSlide(replacement) : slide),
      media.slides.findIndex(slide => slide.id === blocker?.id));
    setNotice('Replacement selected. Save to update the carousel.');
  }
  if (!bundle) return <main className="page secondary-page" id="main-content">
    <button className="button quiet" onClick={() => onBack()}><ArrowLeft size={15} /> Discover</button>
    {openError ? <div className="error" role="alert">{openError}
      {canReview ? <button className="button" onClick={() => onBack(id)}>Review idea</button>
        : <button className="button" onClick={() => setOpenAttempt(attempt => attempt + 1)}>Retry opening story</button>}</div>
      : <p className="inline-note" role="status"><LoaderCircle size={15} className="spin" /> Opening story…</p>}
  </main>;
  const { story } = bundle;
  const preset = story.preset;
  const configured = data.providers.draft && Boolean(brand.draftTarget);
  const canApprove = !locked && !dirty && !busy.length && !preparationBlocksHandoff(preparation) && configured && !provisional && caption.trim() && chosen.length && !blocker && captionLength <= 2200;
  const photoBusy = photoSearching || preparation?.steps.photos.status === 'running';
  const retryPhotography = preparation?.steps.photos.status === 'failed' &&
    preparation.steps.caption.status !== 'failed' && preparation.steps.music.status !== 'failed';
  const copyBusy = oper('caption') || preparation?.steps.caption.status === 'running';
  const musicBusy = oper('music') || preparation?.steps.music.status === 'running';
  return <main className="page studio-page" id="main-content">
    <div className="studio-top">
      <button className="button quiet back" onClick={() => onBack()}><ArrowLeft size={15} /> Discover</button>
      <nav className="studio-jump" aria-label="Post tools">
        <a href="#carousel-heading"><Image size={15} /> Photos</a><a href="#caption-heading"><FileText size={15} /> Caption</a><a href="#music-heading"><Music2 size={15} /> Music</a>
        <a href="#draft-heading"><Layers size={15} /> Package</a>
      </nav>
      <div className="save-controls"><span role="status" className={dirty ? 'unsaved' : 'saved'}>{dirty ? 'Unsaved changes' : <><Check size={14} /> All changes saved</>}</span>
        <button className="button" disabled={locked || !dirty || changedElsewhere || oper('save')} onClick={save}>{oper('save') ? 'Saving…' : 'Save changes'}</button>
      </div>
    </div>
    <header className="studio-heading">
      <div className="studio-title-row"><div>
        <p className="eyebrow">{[preset.name, contentLanguages[preset.language], story.idea.date, story.idea.place].filter(v=>v&&!/^(unknown|não informado)$/i.test(v)).join(' / ')}</p>
        <h1>{story.idea.title}</h1>
        {story.id.startsWith('vault-')?<details className="studio-brief"><summary>Research notes</summary>
          <p className="story-angle">{story.idea.angle}</p></details>:<p className="story-angle">{story.idea.angle}</p>}
        {story.idea.detail && story.idea.detail !== story.idea.angle && <p className="story-angle">{story.idea.detail}</p>}
      </div>{!locked && <button className="button primary prepare-button" disabled={dirty || preparing || photoBusy || oper('prepare')} onClick={() => prepare(retryPhotography)}>
        {preparing ? <LoaderCircle size={16} className="spin" /> : <Sparkles size={16} />}
        {preparing ? 'Preparing post…' : retryPhotography ? 'Retry photos' : preparation && Object.values(preparation.steps).some(step => step.status === 'failed') ? 'Retry missing steps' : 'Prepare post'}</button>}</div>
      <Feedback story={story} onSaved={updated => receive({ ...bundle, story: updated })} />
    </header>
    {preparation && <section className="production-status" aria-label="Preparation progress" aria-live="polite">
      {(Object.keys(stepLabels) as StepName[]).map(name => {
        const step = preparation.steps[name];
        return <div key={name} className={step.status}><span>{step.status === 'ready' || step.status === 'kept' ? <Check size={14} />
          : step.status === 'failed' ? <CircleAlert size={14} /> : step.status === 'running' ? <LoaderCircle size={14} className="spin" /> : null}
          <strong>{stepLabels[name]}</strong></span><p>{step.message}</p></div>;
      })}
    </section>}
    {changedElsewhere && <div className="inline-note" role="status">A saved version changed while you were editing. Your edits are still open.
      <button className="button quiet" onClick={() => {
        if (captionEdit) setCaptionEdit({ ...captionEdit, base: story.caption });
        if (mediaEdit) setMediaEdit({ ...mediaEdit, base: story.media });
      }}>Keep my edits</button></div>}
    {error && <div className="error" role="alert">{error}</div>}
    {syncError && <div className="inline-note" role="status">Updates paused. Reconnecting to the saved story…</div>}
    {notice && <div className="inline-note" role="status">{notice}</div>}
    <div className="usage-feedback studio-usage" role="status">
      {(['photos', 'caption', 'music', 'photo-intake', 'music-verify'] as const).map(operation => <UsageFeedback key={operation} cost={costFor(operation)} />)}
    </div>
    <div className="studio-grid">
      <div className="image-column">
        <section className="panel carousel" aria-labelledby="carousel-heading">
          <div className="panel-heading"><div><Layers size={17} /><h2 id="carousel-heading">Carousel</h2></div>
            <div>{blocker && <span className="pill attention">Working draft</span>}
              {media.slides.length > 0 && <span className="eyebrow" aria-live="polite">{activeIndex + 1} / {media.slides.length}</span>}</div></div>
          {activeSlide ? <>
            <div className={'stage ' + media.frame + (displayed && !stageHasPreview ? ' stage-link' : '')}>
              {composed && (textSlide(activeSlide) || displayed?.eligibility.edits) ? compositionPreview ? <AssetImage src={compositionPreview} alt={composed.headline} />
                : <span className="image-unavailable" role="status">{compositionPreview === '' ? 'Preview unavailable' : composed.headline.trim() ? 'Rendering slide…' : 'Enter slide text'}</span>
                : displayed && (stageReady ? <AssetImage key={displayed.id}
                  src={renderedStage.startsWith('/api' + endpoint + '/assets/' + displayed.id + '/') ? renderedStage : photoPath(endpoint, displayed)} alt={displayed.title} />
                  : stageHasPreview ? <div className="stage-working-preview"><AssetImage key={displayed.id} src={photoPath(endpoint, displayed)} alt={displayed.title} /></div>
                  : <div className="stage-source"><span className="eyebrow">Source reference · slide {activeIndex + 1}</span>
                    <span>{displayed.creator || displayed.sourceName}</span>
                    {displayed.source.startsWith('https://') && <a href={displayed.source} target="_blank" rel="noreferrer">Open original source <ExternalLink size={13} /></a>}</div>)}
              {media.slides.length > 1 && <>
                <button className="stage-nav prev" aria-label="Previous slide" disabled={activeIndex === 0} onClick={() => setFocusOn(activeIndex - 1)}><ChevronLeft size={21} /></button>
                <button className="stage-nav next" aria-label="Next slide" disabled={activeIndex === media.slides.length - 1} onClick={() => setFocusOn(activeIndex + 1)}><ChevronRight size={21} /></button>
              </>}
            </div>
            <div className="stage-caption"><span>{displayed?.title || 'Text slide'}
              {displayed && !stageReady && <small>{stageHasPreview ? 'Research preview' : 'Source reference'} · <PreviewCredit asset={displayed} /></small>}</span>
              <div className="button-row">
                {stageCanCrop && <button className="button quiet" aria-expanded={cropOpen} onClick={() => setCropOpen(!cropOpen)}><Scan size={15} /> Crop</button>}
                {!blocker && (compositionPreview || !composed && stageReady && stageUrl) && <a className="button quiet" href={compositionPreview || stageUrl}
                  download={'mildincident-slide-' + (activeIndex + 1) + '.jpg'}>Download slide</a>}
              </div></div>
            {displayed?.fileState === 'native' && <p className="note composition-controls">Native artifact · {displayed.width} × {displayed.height} pixels</p>}
            {cropOpen && stageCanCrop && <div className="crop-controls">
              <label>Frame <select value={media.frame} disabled={locked} onChange={event => setMedia({ ...media, frame: event.target.value as Media['frame'] })}>
                <option value="portrait">Portrait · 4:5</option><option value="square">Square · 1:1</option><option value="landscape">Landscape · 1.91:1</option>
              </select></label>
              {displayed?.fileState !== 'native' && <label>Image fit<select value={activeSlide.fit || 'fill'} disabled={locked}
                onChange={event => setMedia({ ...media, slides: media.slides.map((slide, i) => i === activeIndex
                  ? { ...slide, fit: event.target.value === 'contain' ? 'contain' : undefined } : slide) })}>
                <option value="fill">Fill frame</option><option value="contain">Show entire image</option>
              </select></label>}
              {displayed?.fileState !== 'native' && !activeSlide.fit && (['x', 'y'] as const).map(axis => <label key={axis}>{axis === 'x' ? 'Horizontal focus' : 'Vertical focus'}
                <input type="range" min={0} max={100} disabled={locked} value={activeSlide[axis]}
                  onChange={event => setMedia({ ...media, slides: media.slides.map((slide, i) => i === activeIndex ? { ...slide, [axis]: Number(event.target.value) } : slide) })} /></label>)}
            </div>}
            {(textSlide(activeSlide) || displayed?.eligibility.edits) &&
              <ComposeSlide slide={activeSlide} headline={story.idea.title} locked={locked} edit={editComposition} defaults={designDefaults} />}
            <div className="filmstrip" aria-label="Carousel order">{media.slides.map((slide, i) => {
              const asset = assets.find(item => item.id === slide.id);
              return <div data-slide-id={slide.id} className={'film-slide ' + (activeIndex === i ? 'current' : '') + (dropTarget === slide.id ? ' drop-target' : '')}
                key={slide.id} draggable={!locked && media.slides.length > 1} onDragStart={event => {
                  if (locked) { event.preventDefault(); return; }
                  dragging.current = slide.id;
                  event.dataTransfer.effectAllowed = 'move';
                  event.dataTransfer.setData('text/plain', slide.id);
                }} onDragOver={event => {
                  if (!dragging.current || locked) return;
                  event.preventDefault();
                  event.dataTransfer.dropEffect = 'move';
                  setDropTarget(slide.id);
                }} onDrop={event => {
                  if (!dragging.current || locked) return;
                  event.preventDefault();
                  reorder(media.slides.findIndex(item => item.id === dragging.current), i);
                  dragging.current = undefined; setDropTarget(undefined);
                }} onDragEnd={() => { dragging.current = undefined; setDropTarget(undefined); }}>
                <button className="film-image" aria-label={'View slide ' + (i + 1)} aria-pressed={activeIndex === i} onClick={() => setFocusOn(i)}>
                  {asset && hasPreview(asset) ? <AssetImage src={photoPath(endpoint, asset)} alt="" lazy />
                    : <span className="text-slide-mark" aria-hidden="true">{asset ? <ExternalLink size={16} /> : 'Aa'}</span>}
                  <span className="slide-index">{i === 0 ? 'Cover' : i + 1}</span>
                  {!locked && media.slides.length > 1 && <GripVertical className="film-grip" size={15} aria-hidden="true" />}
                </button>
                {!locked && <div className="reorder">
                  <button aria-label={'Move slide ' + (i + 1) + ' earlier'} disabled={i === 0} onClick={() => reorder(i, i - 1)}><ChevronLeft size={14} /></button>
                  <button aria-label={'Remove slide ' + (i + 1)} onClick={() => remove(i)}><X size={12} /></button>
                  <button aria-label={'Move slide ' + (i + 1) + ' later'} disabled={i === media.slides.length - 1} onClick={() => reorder(i, i + 1)}><ChevronRight size={14} /></button>
                </div>}
              </div>;
            })}</div>
            {!locked && <div className="carousel-actions">
              {history.length > 0 && <button className="button quiet" onClick={undoSelection}><Undo2 size={15} /> Undo selection</button>}
              {displayed && <button className="button quiet" onClick={() => {
                setReplacing(displayed.id); setTab('all'); library.current?.scrollIntoView({ block: 'nearest' });
              }}>Replace {activeIndex === 0 ? 'cover' : 'slide'}</button>}
              {media.slides.length < 10 && <button className="button quiet" onClick={addTextSlide}><Plus size={14} /> Add text slide</button>}
            </div>}
          </> : <div className="empty stage-empty"><Image size={35} /><h3>Build the carousel</h3>
            <p>{board.length ? 'Choose from the photo board.' : 'Find original photographs or add a documented source.'}</p>
            {!board.length && !photoResearch && <button className="button primary" disabled={photoBusy || locked} onClick={() => findPhotos()}>
              {photoBusy ? <LoaderCircle size={16} className="spin" /> : <Camera size={16} />} Find photos</button>}
            {!locked && history.length > 0 && <button className="button quiet" onClick={undoSelection}><Undo2 size={15} /> Undo selection</button>}
          </div>}
        </section>

        <section ref={library} className="panel photo-library" aria-labelledby="photos-heading">
          <div className="panel-heading photo-heading"><div><Camera size={18} /><h2 id="photos-heading">Photo board</h2></div>
            <button className="button quiet" aria-expanded={manual} disabled={locked} onClick={() => setManual(!manual)}><Upload size={15} /> Add photo</button>
          </div>
          {manual && <ManualPhoto disabled={oper('manual')} close={() => setManual(false)} onSubmit={form => action('manual', async () => {
            receive(await api<Workspace>(endpoint + '/manual-photo', { method: 'POST', onUsage: reportCost, body: form })); setManual(false);
          })} />}
          <div className="library-toolbar">
            <div className="tab-list" aria-label="Photo filters">
              {librarySections.map(section => <button key={section} aria-pressed={tab === section} onClick={() => { setTab(section); setVisibleLimit(12); }}>
                {libraryLabels[section]} <span>{libraries[section].length}</span></button>)}
            </div>
            <div className="button-row">
              {!retryPhotography && photoResearch && !ready.length && <button className="button quiet" disabled={locked || photoBusy} onClick={() => findPhotos(undefined, '', true)}><RefreshCw size={14} /> Retry photos</button>}
              <button className="button quiet" aria-expanded={refining} disabled={locked || photoBusy} onClick={() => setRefining(!refining)}><RefreshCw size={14} /> {board.length ? 'Find more photos' : 'Search by direction'}</button>
            </div>
          </div>
          {refining && <form className="refine-form" onSubmit={event => { event.preventDefault(); void findPhotos(); }}>
            <label htmlFor="photo-direction">Photo direction</label>
            <div className="button-row"><input id="photo-direction" value={direction} onChange={event => setDirection(event.target.value)} maxLength={500} placeholder="An original source link, photographer or different viewpoint" />
              <button className="button primary" disabled={oper('photos')}>Search <ArrowRight size={15} /></button></div>
          </form>}
          {photoBusy && <div className="board-progress" role="status"><p><LoaderCircle size={15} className="spin" />
            {photoResearch?.state === 'running' ? photoResearch.message : 'Checking original sources…'}</p>
            {photoResearch?.state === 'running' && photoResearch.total ?
              <progress aria-label="Photo research progress" max={photoResearch.total} value={photoResearch.completed} /> : null}</div>}
          {!photoBusy && photoResearch?.state === 'interrupted' && !error && <p className="research-note" role="status">{photoResearch.message}</p>}
          {replacing && <div className="replace-prompt" role="status"><span>Choose a replacement from the photo board.</span>
            <button type="button" className="button quiet" onClick={() => setReplacing(undefined)}>Cancel</button></div>}
          {recommended.length > 0 && <div className="board-recommendation">
            <span>{useWorkingGuide ? 'Working sequence' : 'Recommended sequence'} · {guide.slides.length} {guide.slides.length === 1 ? 'slide' : 'slides'} · {guide.frame}</span>
            {changesOrder && <div className="sequence-proof" aria-label="Proposed slide order">
              {recommended.map(({ id, role, title }, index) => {
                const photo = assets.find(item => item.id === id)!;
                return <button type="button" key={id} title={role + ' · ' + title} onClick={() => setInspection(id)}
                  aria-label={'View proposed slide ' + (index + 1) + ', ' + title}>
                  <AssetImage src={photoPath(endpoint, photo)} alt="" /><span>{index + 1}</span>
                </button>;
              })}
            </div>}
            {!locked && changesOrder && (sequenceFits
              ? <button type="button" className="button primary" onClick={() => applySequence(guide)}>{guide.slides.length === 1 ? 'Use as single-image post' : 'Apply recommended sequence'}</button>
              : <span>Keep up to ten slides. Remove a text slide or choose fewer photos.</span>)}
            {useWorkingGuide && <small>Private previews only. Clearance needed for export.</small>}
          </div>}
          {libraryAssets.length > 0 ? <>
            <div className="photo-grid">{libraryAssets.slice(0, visibleLimit).map(asset => {
              const selected = chosen.some(item => item.id === asset.id);
              return <PhotoTile key={asset.id} asset={asset} endpoint={endpoint} selected={selected}
                slot={selected ? media.slides.findIndex(slide => slide.id === asset.id) : undefined}
                disabled={locked || !replacing && !selected && media.slides.length >= 10}
                recommended={guide.slides[0]?.id === asset.id} replacing={Boolean(replacing)}
                toggle={() => choosePhoto(asset)} inspect={() => setInspection(asset.id)} />;
            })}</div>
            {libraryAssets.length > visibleLimit && <button className="button quiet board-more" onClick={() => setVisibleLimit(visibleLimit + 12)}>Show more photos</button>}
          </> : !photoBusy && <p className="research-note">{tab === 'selected' ? 'Photos you add to the carousel appear here.' : tab === 'ready'
            ? 'No cleared photos yet. Check Permission needed or search for eligible alternatives.' : tab === 'permission' ? 'No confirmed photos awaiting permission.' :
              feedback?.stages && !feedback.stages.records && feedback.unavailable.length ? 'Some sources were unavailable. Retry or add an original source.' :
                references.length ? 'Originals are available to inspect in Source references below.' :
                  assets.length || feedback ? 'No verified visuals found. Try a creator’s name, a missing visual role or an original source link.' : 'Original photos appear here after research.'}</p>}
          {recommended.length > 0 && <details className="research-details sequence-guide">
            <summary>Sequence notes{coverOptions.length > 1 && ' and alternative covers'}</summary>
            {useWorkingGuide && <p>This sequence uses research previews. Confirm reuse before exporting the selected images.</p>}
            {recommended.length === 1 && <p>One frame qualifies for the sequence. Inspect it at full size or look for another perspective.</p>}
            <ol>{recommended.map(({ id, title, role, reason, treatment, observation, edit }) => <li key={id}>
              <strong>{role} · {title}</strong><p>{reason} {observation} {edit || treatment}</p>
            </li>)}</ol>
            {coverOptions.length > 1 && !locked && <div className="alternate-covers"><strong>Alternative covers</strong>
              {coverOptions.slice(1).map(slide => {
                const asset = assets.find(photo => photo.id === slide.id)!;
                return <button className="button quiet" type="button" key={slide.id}
                  disabled={media.slides[0]?.id === slide.id || media.slides.length >= 10 && !chosen.includes(asset)}
                  onClick={() => setCover(asset)}><Image size={14} /> {asset.title}</button>;
              })}</div>}
            {!locked && <div className="button-row">
              <button type="button" className="button quiet" disabled={photoBusy} onClick={() => {
                setDirection('Find a complementary viewpoint or a missing visual role in this sequence.'); setRefining(true);
              }}>Find a missing visual</button>
            </div>}
          </details>}
          {references.length > 0 && <details className="research-details linked-photos" open={board.length ? undefined : true}>
            <summary>Source references · {references.length}</summary>
            <ul>{references.map(asset => <li key={asset.id}>
              <span><strong>{asset.creator || asset.sourceName}</strong><small>{asset.visualDetail || asset.title}</small></span>
              <a href={asset.source} target="_blank" rel="noreferrer">Original <ExternalLink size={12} /></a>
              <button type="button" className="button quiet" aria-label={'Inspect ' + asset.title} onClick={() => setInspection(asset.id)}>Details</button>
            </li>)}</ul>
          </details>}
          {feedback && <details className="research-details"><summary>Research run · {feedback.examined} source leads, {feedback.duplicates} duplicates</summary>
            {feedback.unavailable.length > 0 && <p>Unavailable during this run: {feedback.unavailable.join(', ')}.</p>}
            {feedback.stages && <><p>{feedback.stages.records} original records · {feedback.stages.downloaded} files decoded · {feedback.stages.exact} exact matches · {feedback.stages.contextual || 0} contextual matches
                {Boolean(feedback.stages.contextOnly) && ' · ' + feedback.stages.contextOnly + ' context only'}</p>
              <p>{feedback.stages.ready} cleared before deduplication · {feedback.stages.previews || 0} previews saved · {feedback.stages.reuseBlocked || 0} without confirmed reuse
                {Boolean(feedback.stages.previewWithheld) && ' · ' + feedback.stages.previewWithheld + ' previews withheld'}</p>
              <p>{(feedback.stages.undersized || 0) + (feedback.stages.skippedSmall || 0)} below resolution · {feedback.stages.rejected || 0} rejected matches · {feedback.stages.imageFailures} file errors
                {Boolean(feedback.stages.noOriginal) && ' · ' + feedback.stages.noOriginal + ' sources without files'}</p></>}
            {feedback.reused ? <p>{feedback.reused} verified originals reused from this publication.</p> : null}
            {feedback.indexes?.map((index, i) => <p key={index.provider + i}>{index.provider} · {index.pages} matching source leads · {index.ms} ms
              {index.outcome === 'ok' ? index.originals === undefined ? '' : ` · ${index.originals} additional originals, ${index.previews || 0} previews, ${index.eligible || 0} cleared`
                : ' · unavailable'}</p>)}
            {feedback.shots?.length ? <><strong>Shot list</strong><ul>{feedback.shots.map(shot => <li key={shot}>{shot}</li>)}</ul></> : null}
            <ul>{feedback.queries.map(query => <li key={query}>{query}</li>)}</ul>
          </details>}
          {groups.diagnostics.length > 0 && <details className="research-details">
            <summary>Excluded images · {groups.diagnostics.length}</summary>
            <ul>{groups.diagnostics.map(asset => <li key={asset.id}>
              {asset.dismissed ? <button type="button" className="button quiet" onClick={() => setInspection(asset.id)}>{asset.title} · Rejected</button> :
                asset.source.startsWith('https://') ? <a href={asset.source} target="_blank" rel="noreferrer">{asset.title}</a> : asset.title}
              {asset.matchNote && <p>{asset.matchNote}</p>}
            </li>)}</ul>
          </details>}
          {otherLeads.length > 0 && <details className="research-details"><summary>Other source leads · {otherLeads.length}</summary>
            <ul>{otherLeads.map(asset => <li key={asset.id}><button type="button" className="button quiet" onClick={() => setInspection(asset.id)}>{asset.title}</button></li>)}</ul>
          </details>}
        </section>
      </div>
      {inspected && <PhotoInspection key={inspected.id} asset={inspected} endpoint={endpoint} brand={brand.name}
        selected={chosen.includes(inspected)} disabled={!chosen.includes(inspected) && media.slides.length >= 10 || Boolean(replacing)}
        locked={locked} searching={photoBusy} close={() => setInspection(undefined)}
        toggle={() => choosePhoto(inspected)} cover={() => { setCover(inspected); setInspection(undefined); }}
        like={() => { setInspection(undefined); void findPhotos(inspected.id); }}
        alternatives={() => { setInspection(undefined); void findPhotos(inspected.id, 'Find a complementary original with documented attribution, public domain or explicit social reuse.'); }}
        comparisons={board.filter(photo => photo.id !== inspected.id).slice(0, 8)}
        compareCover={photo => { setCover(photo); setInspection(undefined); }} dismiss={() => { void toggleBoard(inspected); }}
        onPermission={request => checkPermission(inspected, request)} onPending={() => markPermissionPending(inspected)} />}
      <div className="edit-column">
        <section className="panel caption-panel" aria-labelledby="caption-heading">
          <div className="panel-heading"><div><h2 id="caption-heading">Caption</h2></div>
            <button className="button quiet" onClick={() => suggest(false)} disabled={locked || copyBusy}><Sparkles size={15} /> {copyBusy ? 'Writing…' : (provisional || captionOutdated) && chosen.length ? 'Refine for photos' : 'Generate caption'}</button>
          </div>
          <label className="sr-only" htmlFor="caption">Instagram caption</label>
          <textarea ref={textArea} id="caption" maxLength={2200} value={caption} onChange={event => setCaption(event.target.value)} readOnly={locked}
            placeholder="Start with the detail that makes this story worth sharing…" rows={8} />
          <div className="caption-tools">
            {captionOutdated && <span className="note">Photo order changed. Refine the caption for the current carousel.</span>}
            {(!chosen.length || provisional) && <span className="note">{chosen.length
              ? 'This draft was written before photos were selected.' : 'Copy is provisional until photos are selected.'}</span>}
            <span className={'eyebrow ' + (captionLength > 2200 ? 'over-limit' : '')}>{captionLength} / 2,200</span>
            <button className="button quiet" disabled={locked || copyBusy || !data.providers.caption || !caption} onClick={() => suggest(true)}><Sparkles size={13} /> Refine selection</button>
          </div>
          {!locked && data.providers.caption && <details className="sources caption-settings"><summary>Writing controls</summary>
            <div className="small-form">
              <label>Caption length<select value={length} onChange={event => setLength(event.target.value as typeof length)}>
                <option value="adaptive">Adapt to this post</option><option value="short">Short</option><option value="standard">Standard</option><option value="long">Long</option></select></label>
              <label>Creative feedback<textarea value={copyDirection} onChange={event => setCopyDirection(event.target.value)} maxLength={500} rows={2}
                placeholder="Make the opening quieter, or bring the second photograph into the story…" /></label>
              <div className="button-row"><button className="button" disabled={copyBusy} onClick={() => suggest(false, 'rewrite')}>Propose rewrite</button>
                <button className="button quiet" disabled={copyBusy} onClick={() => suggest(false, 'hook')}>Alternate opening</button></div>
            </div>
          </details>}
          {suggestion && <div className="suggestion"><span className="eyebrow">{suggestion.method}</span><p>{suggestion.text}</p>
            <div className="button-row"><button className="button primary" onClick={applySuggestion}>{suggestion.mode === 'hook' ? 'Use opening' : suggestion.range ? 'Apply refinement' : caption ? 'Replace caption' : 'Use caption'}</button>
              <button className="button quiet" onClick={() => setSuggestion(null)}>Dismiss</button></div></div>}
        </section>
        <MusicPanel choice={story.creative.music} tracks={story.creative.tracks} enabled={data.providers.music}
          fixture={data.fixture} locked={locked} busy={musicBusy} save={editMusic}
          carouselChanged={Boolean(media.slides.length || story.creative.musicForCarousel) && story.creative.musicForCarousel !== musicCarouselKey(media)}
          suggest={musicDirection => action('music', async () => {
            if (dirty) throw new Error('Save caption and carousel changes before suggesting music for them.');
            receive(await api<Workspace>(endpoint + '/music/suggestions', { method: 'POST', onUsage: reportCost, body: { direction: musicDirection } }));
          })}
          verify={() => action('music', async () => {
            receive(await api<Workspace>(endpoint + '/music/verify', { method: 'POST', onUsage: reportCost, body: { revision: story.revision } }));
          })} />
        <section className="panel handoff" aria-labelledby="draft-heading">
          <div className="panel-heading"><div><Send size={17} /><h2 id="draft-heading">Package</h2></div>
            <span className="pill">{data.fixture ? 'Fixture' : !blocker && chosen.length && caption.trim() && !provisional ? 'Review' : 'In progress'}</span></div>
          <div className="handoff-body">
            <div className="draft-target"><span>Instagram</span><strong>{brand.draftTarget ? '@' + brand.draftTarget.replace(/^@/, '') : 'Channel unbound'}</strong></div>
            {caption.trim() && <details className="final-copy"><summary>{blocker ? 'Caption draft and available credits' : 'Final caption and credits'}</summary><p>{finalCaption}</p></details>}
            <MusicFinishing choice={story.creative.music} />
            {blocker && !locked && <div className="draft-block"><CircleAlert size={16} /><div>
              <strong>Clearance needed before export</strong><p>{blocker.title} · {blocker.eligibility.reason}</p>
              <button className="button quiet" onClick={photoReplacement}>{replacement ? 'Replace with a ready photo' : 'Find a replacement'} <ArrowRight size={14} /></button></div></div>}
            {draft && <div className={'receipt ' + (draft.state === 'verified' ? 'verified' : 'pending')} role="status">
              {draft.state === 'verified' ? <Check size={17} /> : <CircleAlert size={17} />}
              <div><strong>{draft.state === 'verified' ? 'Verified unscheduled draft' : draft.state === 'rejected' ? 'Draft could not be created' : 'Draft verification pending'}</strong>
                <p>{draft.message}</p>{draft.postId && <code>{draft.postId}</code>}</div>
            </div>}
            {locked && draft?.state !== 'verified' && <form className="reconcile" onSubmit={reconcile}>
              {!draft?.postId && draft?.state !== 'preparing' && <label>Buffer draft ID<input value={draftId} required onChange={event => setDraftId(event.target.value)} /></label>}
              <button className="button" disabled={oper('verify')}><RefreshCw size={14} /> Check draft again</button>
            </form>}
            <button className="button" disabled={dirty || !!busy.length || !caption.trim() || !chosen.length || !!blocker || provisional || captionLength > 2200 || preparationBlocksHandoff(preparation)}
              onClick={()=>action('package',async()=>{
                const response=await fetch('/api'+endpoint+'/package',{method:'POST',headers:{'X-MI-Action':'1','Content-Type':'application/json'},body:JSON.stringify({revision:story.revision})});
                if(!response.ok)throw Error((await response.json()).message || 'Could not export this revision.');
                const link=document.createElement('a');
                link.href=URL.createObjectURL(await response.blob());
                link.download=story.brandId+'-'+story.id.slice(-8)+'.zip';
                link.click();setTimeout(()=>URL.revokeObjectURL(link.href),60000);
              })}>{oper('package')?'Preparing files…':'Download post ZIP'}</button>
            <p className="note">{dirty?'Save changes first. ':provisional?'Update the caption for this sequence. ':captionOutdated?'Photo order changed. Review the caption before sharing. ':!chosen.length?'Choose a photo. ':!caption.trim()?'Add a caption. ':captionLength>2200?'Shorten the caption and credits. ':'Ordered slides, caption, credits and notes. '}{!configured && 'Buffer delivery is disabled.'}</p>
            {!locked && configured && <button className="button primary send-button" disabled={!canApprove} onClick={approve}>
              {oper('draft') ? <LoaderCircle size={16} className="spin" /> : <Send size={16} />}
              {oper('draft') ? 'Preparing approved draft…' : 'Approve & send draft'} <ArrowRight size={16} className="trailing" />
            </button>}
          </div>
        </section>
        <section className="panel story-sources"><details className="sources">
          <summary>Story sources and visual direction <span>{story.idea.sources.length}</span></summary>
          {story.preset.language === 'pt-BR' && <EnglishReview endpoint={endpoint} copy={{ title: story.idea.title, pitch: story.idea.angle, caption: story.caption }} />}
          <p><strong>Visual direction</strong><span>{story.idea.commission?.cover || story.idea.visuals.note}</span></p>
          {story.idea.why && <p><strong>Editorial context</strong><span>{story.idea.why}</span></p>}
          {story.idea.sources.map(source => <p key={source.url}><a href={source.url} target="_blank" rel="noreferrer">{source.title} <ExternalLink size={13} /></a><span>{source.evidence}</span></p>)}
        </details></section>
        {publications.some(item => item.id !== brand.id) && <AdaptResearch story={story} publications={publications.filter(item => item.id !== brand.id)} />}
      </div>
    </div>
  </main>;
}

function AdaptResearch({ story, publications }: { story: Story; publications: Bootstrap['brands'] }) {
  const [target, setTarget] = useState('');
  const [presets, setPresets] = useState<Array<{ id: string; name: string }>>([]);
  const [presetId, setPreset] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    if (!target) return;
    const controller = new AbortController();
    setPresets([]); setPreset('');
    api<Array<{ id: string; name: string }>>(brandPath(target) + '/presets', { signal: controller.signal }).then(values => {
      setPresets(values); setPreset(values[0]?.id || '');
    }).catch(error => { if (!controller.signal.aborted) setNotice(message(error)); });
    return () => controller.abort();
  }, [target]);
  async function adapt(event: FormEvent) {
    event.preventDefault(); setBusy(true); setNotice('');
    try {
      await api(brandPath(target) + '/adapt-story', { method: 'POST', body: { fromPublication: story.brandId, storyId: story.id, presetId } });
      setNotice('Research added as a new idea in ' + publications.find(item => item.id === target)?.name + '.');
    } catch (error) { setNotice(message(error)); } finally { setBusy(false); }
  }
  return <section className="panel story-sources"><details className="sources">
    <summary>Adapt research for another publication</summary>
    <form className="small-form" onSubmit={adapt}>
      <label>Destination publication<select value={target} onChange={event => { setTarget(event.target.value); setNotice(''); }} disabled={busy}>
        <option value="">Choose publication</option>{publications.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      {presets.length > 0 && <label>Destination preset<select value={presetId} onChange={event => setPreset(event.target.value)} disabled={busy}>
        {presets.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
      <button className="button" disabled={busy || !target || !presetId}>Copy story research</button>
      {notice && <p className="note" role="status">{notice}</p>}
    </form>
  </details></section>;
}

function ManualPhoto({ disabled, close, onSubmit }: { disabled: boolean; close: () => void; onSubmit: (form: FormData) => Promise<void> }) {
  const [local, setLocal] = useState(false);
  const [owned, setOwned] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const file = form.get('file');
    const result = new FormData();
    if (file instanceof File && file.size) result.set('file', file);
    result.set('metadata', JSON.stringify({
      ...(form.get('source') ? { source: form.get('source') } : {}), title: form.get('title'), creator: form.get('creator'),
      date: form.get('date'), note: form.get('note'), exact: form.get('exact') === 'on',
      ...(form.get('imageUrl') ? { imageUrl: form.get('imageUrl') } : {}),
      ...(local && owned ? { owned: true } : {}),
    }));
    await onSubmit(result);
  }
  return <form className="manual-form small-form" onSubmit={submit}>
    <div className="form-columns"><label>Direct image URL<input name="imageUrl" type="url" placeholder="https://…" /></label>
      <label>Or upload a file<input type="file" name="file" accept="image/jpeg,image/png,image/webp"
        onChange={event => { setLocal(Boolean(event.target.files?.length)); setOwned(false); }} /></label></div>
    {local && <label className="check"><input type="checkbox" checked={owned} onChange={event => setOwned(event.target.checked)} />
      I own this photo and have the rights to edit and use it on our commercial social channels.</label>}
    <label>Original source page {owned && <span className="note">optional</span>}<input name="source" type="url" placeholder="https://…" required={!owned} /></label>
    <div className="form-columns"><label>Photo title<input name="title" required maxLength={230} /></label><label>Creator<input name="creator" maxLength={180} required={owned} /></label></div>
    <div className="form-columns"><label>Date<input name="date" maxLength={100} /></label><label>What the photo depicts<input name="note" maxLength={600} /></label></div>
    <label className="check"><input type="checkbox" name="exact" required={owned} /> I checked that this file depicts the exact subject.</label>
    <div className="button-row"><button className="button primary" disabled={disabled}>{disabled ? 'Checking source…' : 'Add photo'}</button><button type="button" className="button quiet" onClick={close}>Cancel</button></div>
  </form>;
}
