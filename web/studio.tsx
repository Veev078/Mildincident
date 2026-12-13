import { EnglishReview } from './translation.tsx';
import React, { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ArrowLeft, ArrowRight, Camera, Check, ChevronLeft, ChevronRight, CircleAlert, ExternalLink, Image, Layers,
  LoaderCircle, Plus, RefreshCw, Scan, Send, Sparkles, Upload, X,
} from 'lucide-react';
import { textSlide, contentLanguages, preparationActive, preparationBlocksHandoff, visualMedia, type Asset, type Bootstrap, type Brand, type Composition, type CaptionBasis, type CaptionOptions, type Media, type PermissionInput, type PrivatePermissionInput, type StepName, type Story, type Workspace } from '../shared/domain.ts';
import { musicCarouselKey, plannableVisual, sequenceNotes, suggestedCovers, suggestedSequence, visualLibrarySection, type VisualLibrarySection } from '../shared/production.ts';
import { prepareCaption, slideCredit } from '../server/rights.ts';
import { api, brandPath, message, RequestError } from './api.ts';
import type { OperationCost, UsageOperation } from '../shared/api-usage.ts';
import { UsageFeedback } from './usage.tsx';
import { MusicFinishing, MusicPanel, type MusicEdit } from './music.tsx';
import { Feedback } from './feedback.tsx';
import { ComposeSlide, compositionDefaults, useCompositionPreview } from './composition.tsx';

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
const libraryLabels: Record<VisualLibrarySection, string> = { ready: 'Ready to use', permission: 'Permission needed', research: 'Research references', unavailable: 'Unavailable originals' };
const librarySections = Object.keys(libraryLabels) as VisualLibrarySection[];

export const photoPath = (endpoint: string, asset: Asset, media?: Media) => {
  const base = '/api' + endpoint + '/assets/' + asset.id;
  if (!media) return base + '/thumbnail';
  const slide = media.slides.find(slide => slide.id === asset.id);
  const query = new URLSearchParams({ frame: media.frame, x: String(slide?.x ?? 50), y: String(slide?.y ?? 50) });
  if (slide?.fit) query.set('fit', slide.fit);
  return base + '/preview?' + query;
};
const hasPreview = (asset: Asset) => asset.hasPreview ?? (asset.hasImage && ['exact', 'contextual'].includes(asset.relevance));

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
  const [tab, setTab] = useState<VisualLibrarySection | null>(null);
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
  const ready = groups.ready;
  const activeTab = tab ?? librarySections.find(section => groups[section].length) ?? 'ready';
  const libraryAssets = groups[activeTab];
  const chosen = media.slides.flatMap(slide => assets.find(asset => asset.id === slide.id) || []);
  const activeIndex = Math.min(focusOn, Math.max(0, media.slides.length - 1));
  const activeSlide = media.slides[activeIndex];
  const displayed = assets.find(asset => asset.id === activeSlide?.id);
  const composed = activeSlide?.composition;
  const compositionPreview = useCompositionPreview(endpoint, media.frame, composed && (textSlide(activeSlide) || displayed?.eligibility.edits) ? activeSlide : undefined);
  const stageReady = displayed?.hasImage && displayed.eligibility.status === 'ready';
  const stageHasPreview = Boolean(displayed && hasPreview(displayed));
  const stageUrl = displayed ? photoPath(endpoint, displayed, stageReady ? media : undefined) : '';
  const [renderedStage, setRenderedStage] = useState('');
  useEffect(() => {
    const timeout = setTimeout(() => setRenderedStage(stageUrl), cropOpen ? 220 : 0);
    return () => clearTimeout(timeout);
  }, [stageUrl, cropOpen]);
  const blocker = chosen.find(asset => !asset.hasImage || asset.eligibility.status !== 'ready');
  const sequence = suggestedSequence(assets, media.frame, bundle?.story.idea);
  const working = suggestedSequence(assets, media.frame, bundle?.story.idea, 'working');
  const workingAvailable = working.slides.some(slide => !ready.some(asset => asset.id === slide.id));
  const useWorkingGuide = workingAvailable && (!sequence.slides.length || activeTab === 'permission' || activeTab === 'research');
  const guide = useWorkingGuide ? working : sequence;
  const recommended = sequenceNotes(guide, assets);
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
      setTab(null);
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
  function addPhoto(asset: Asset) {
    if (!plannableVisual(asset) || chosen.some(item => item.id === asset.id) || media.slides.length >= 10) return;
    setMedia(current => ({ ...current, slides: [...current.slides, { id: asset.id, x: 50, y: 50 }] }));
    setFocusOn(media.slides.length);
  }
  function applySequence(next: Media) {
    setMedia(current => ({ ...next, slides: [...next.slides.map(idea =>
      current.slides.find(slide => slide.id === idea.id && !textSlide(slide)) || idea), ...current.slides.filter(textSlide)].slice(0, 10) }));
    setFocusOn(0);
  }
  function addTextSlide() {
    if (!bundle || media.slides.length >= 10) return;
    const idea = bundle.story.idea;
    const composition: Composition = { ...designDefaults, position: 'center', style: 'text', headline: (idea.detail || idea.title).length <= 120
      ? idea.detail || idea.title : idea.title.slice(0, 120) };
    setMedia(current => ({ ...current, slides: [...current.slides, { id: crypto.randomUUID(), x: 50, y: 50, composition }] }));
    setFocusOn(media.slides.length);
  }
  function editComposition(composition?: Composition) {
    setMedia(current => ({ ...current, slides: current.slides.map(slide => {
      if (slide.id !== activeSlide?.id) return slide;
      const { composition: _prior, ...photo } = slide;
      return composition ? { ...photo, composition } : photo;
    }) }));
  }
  function reorder(index: number, delta: number) {
    const slides = [...media.slides];
    const next = index + delta;
    if (!slides[next]) return;
    [slides[index], slides[next]] = [slides[next], slides[index]];
    setMedia({ ...media, slides });
    setFocusOn(next);
  }
  function remove(index: number) {
    setMedia({ ...media, slides: media.slides.filter((_, i) => i !== index) });
    setFocusOn(Math.max(0, index - 1));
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
  function photoReplacement() {
    if (!replacement) {
      library.current?.scrollIntoView({ behavior: 'smooth' });
      void findPhotos();
      return;
    }
    setMedia(current => ({ ...current, slides: current.slides.map(slide => slide.id === blocker?.id ? { id: replacement.id, x: 50, y: 50 } : slide) }));
    setFocusOn(media.slides.findIndex(slide => slide.id === blocker?.id));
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
  const canApprove = !locked && !dirty && !busy.length && !preparationBlocksHandoff(preparation) && configured && caption.trim() && chosen.length && !blocker && captionLength <= 2200;
  const photoBusy = photoSearching || preparation?.steps.photos.status === 'running';
  const retryPhotography = preparation?.steps.photos.status === 'failed' &&
    preparation.steps.caption.status !== 'failed' && preparation.steps.music.status !== 'failed';
  const copyBusy = oper('caption') || preparation?.steps.caption.status === 'running';
  const musicBusy = oper('music') || preparation?.steps.music.status === 'running';
  return <main className="page studio-page" id="main-content">
    <div className="studio-top">
      <button className="button quiet back" onClick={() => onBack()}><ArrowLeft size={15} /> Discover</button>
      <div className="save-controls"><span role="status" className={dirty ? 'unsaved' : 'saved'}>{dirty ? 'Unsaved changes' : <><Check size={14} /> All changes saved</>}</span>
        <button className="button" disabled={locked || !dirty || changedElsewhere || oper('save')} onClick={save}>{oper('save') ? 'Saving…' : 'Save changes'}</button>
      </div>
    </div>
    <header className="studio-heading">
      <div className="studio-title-row"><div>
        <p className="eyebrow">{[preset.name, contentLanguages[preset.language], story.idea.date, story.idea.place].join(' / ')}</p>
        <h1>{story.idea.title}</h1>
        <p className="story-angle">{story.idea.angle}</p>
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
            <div className={'stage ' + media.frame}>
              {composed && (textSlide(activeSlide) || displayed?.eligibility.edits) ? compositionPreview ? <AssetImage src={compositionPreview} alt={composed.headline} />
                : <span className="image-unavailable" role="status">{compositionPreview === '' ? 'Preview unavailable' : composed.headline.trim() ? 'Rendering slide…' : 'Enter slide text'}</span>
                : displayed && (stageReady ? <AssetImage key={displayed.id}
                  src={renderedStage.startsWith('/api' + endpoint + '/assets/' + displayed.id + '/') ? renderedStage : photoPath(endpoint, displayed)} alt={displayed.title} />
                  : stageHasPreview ? <div className="stage-working-preview"><AssetImage key={displayed.id} src={photoPath(endpoint, displayed)} alt={displayed.title}
                    style={{ objectFit: activeSlide.fit || displayed.fileState === 'native' ? 'contain' : 'cover', objectPosition: `${activeSlide.x}% ${activeSlide.y}%` }} /></div>
                  : <div className="stage-source"><Image size={31} aria-hidden="true" /><span className="eyebrow">Source placeholder</span>
                    <strong>{displayed.title}</strong><span>{displayed.creator || displayed.sourceName}</span>
                    {displayed.source.startsWith('https://') && <a href={displayed.source} target="_blank" rel="noreferrer">Open original source <ExternalLink size={13} /></a>}</div>)}
              {media.slides.length > 1 && <>
                <button className="stage-nav prev" aria-label="Previous slide" disabled={activeIndex === 0} onClick={() => setFocusOn(activeIndex - 1)}><ChevronLeft size={21} /></button>
                <button className="stage-nav next" aria-label="Next slide" disabled={activeIndex === media.slides.length - 1} onClick={() => setFocusOn(activeIndex + 1)}><ChevronRight size={21} /></button>
              </>}
            </div>
            <div className="stage-caption"><span>{displayed?.title || 'Text slide'}
              {displayed && !stageReady && <small>{stageHasPreview ? 'Private research preview' : 'Source placeholder'}{displayed.creator && ' · ' + displayed.creator}</small>}</span>
              <div className="button-row">
                {displayed && !stageReady && stageHasPreview && displayed.source.startsWith('https://') &&
                  <a href={displayed.source} target="_blank" rel="noreferrer">Source <ExternalLink size={11} /></a>}
                {displayed && !stageReady && displayed.rights.license.startsWith('https://') &&
                  <a href={displayed.rights.license} target="_blank" rel="noreferrer">Licence <ExternalLink size={11} /></a>}
                {stageHasPreview && <button className="button quiet" aria-expanded={cropOpen} onClick={() => setCropOpen(!cropOpen)}><Scan size={15} /> Crop</button>}
                {!blocker && (compositionPreview || !composed && stageReady && stageUrl) && <a className="button quiet" href={compositionPreview || stageUrl}
                  download={'mildincident-slide-' + (activeIndex + 1) + '.jpg'}>Download slide</a>}
              </div></div>
            {displayed?.fileState === 'native' && <p className="note composition-controls">Native artifact · {displayed.width} × {displayed.height} pixels</p>}
            {cropOpen && stageHasPreview && <div className="crop-controls">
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
              return <div className={'film-slide ' + (activeIndex === i ? 'current' : '')} key={slide.id}>
                <button className="film-image" aria-label={'View slide ' + (i + 1)} aria-pressed={activeIndex === i} onClick={() => setFocusOn(i)}>
                  {asset && hasPreview(asset) ? <AssetImage src={photoPath(endpoint, asset)} alt="" lazy />
                    : <span className="text-slide-mark" aria-hidden="true">{asset ? <ExternalLink size={16} /> : 'Aa'}</span>}
                  <span className="slide-index">{i + 1}</span>
                </button>
                {!locked && <div className="reorder">
                  <button aria-label={'Move slide ' + (i + 1) + ' earlier'} disabled={i === 0} onClick={() => reorder(i, -1)}><ChevronLeft size={14} /></button>
                  <button aria-label={'Remove slide ' + (i + 1)} onClick={() => remove(i)}><X size={12} /></button>
                  <button aria-label={'Move slide ' + (i + 1) + ' later'} disabled={i === media.slides.length - 1} onClick={() => reorder(i, 1)}><ChevronRight size={14} /></button>
                </div>}
              </div>;
            })}</div>
            {!locked && media.slides.length < 10 && <button className="button quiet add-text-slide" onClick={addTextSlide}><Plus size={14} /> Add text slide</button>}
          </> : <div className="empty stage-empty"><Image size={35} /><h3>{useWorkingGuide ? 'A working sequence is available' : 'Build the carousel'}</h3>
            {useWorkingGuide ? <><p>Plan with {working.slides.length === 1 ? 'one verified visual' : `${working.slides.length} verified visuals`}. Some slides still need clearance.</p>
              <button className="button primary" disabled={locked} onClick={() => applySequence(working)}><Plus size={16} /> Use working sequence</button></>
              : <><p>Find original photographs or add a documented source.</p>
                <button className="button primary" disabled={photoBusy || locked} onClick={() => findPhotos()}>{photoBusy ? <LoaderCircle size={16} className="spin" /> : <Camera size={16} />}{photoBusy ? 'Checking original sources…' : 'Find photos'}</button></>}
          </div>}
        </section>

        <section ref={library} className="panel photo-library" aria-labelledby="photos-heading">
          <div className="panel-heading photo-heading"><div><Camera size={18} /><h2 id="photos-heading">Photo research</h2></div>
            <button className="button quiet" aria-expanded={manual} disabled={locked} onClick={() => setManual(!manual)}><Upload size={15} /> Add photo</button>
          </div>
          {manual && <ManualPhoto disabled={oper('manual')} close={() => setManual(false)} onSubmit={form => action('manual', async () => {
            receive(await api<Workspace>(endpoint + '/manual-photo', { method: 'POST', onUsage: reportCost, body: form })); setManual(false);
          })} />}
          <div className="library-toolbar">
            <div className="tab-list" aria-label="Photo filters">
              {librarySections.map(section => <button key={section} aria-pressed={activeTab === section} onClick={() => setTab(section)}>
                {libraryLabels[section]} <span>{groups[section].length}</span></button>)}
            </div>
            <div className="button-row">
              {!retryPhotography && photoResearch && !ready.length && <button className="button quiet" disabled={locked || photoBusy} onClick={() => findPhotos(undefined, '', true)}><RefreshCw size={14} /> Retry photos</button>}
              <button className="button quiet" aria-expanded={refining} disabled={locked || photoBusy} onClick={() => setRefining(!refining)}><RefreshCw size={14} /> Find better photos</button>
            </div>
          </div>
          {refining && <form className="refine-form" onSubmit={event => { event.preventDefault(); void findPhotos(); }}>
            <label htmlFor="photo-direction">Photo direction</label>
            <div className="button-row"><input id="photo-direction" value={direction} onChange={event => setDirection(event.target.value)} maxLength={500} placeholder="An original source link, photographer or different viewpoint" />
              <button className="button primary" disabled={oper('photos')}>Search <ArrowRight size={15} /></button></div>
          </form>}
          {photoBusy && <p className="research-note" role="status"><LoaderCircle size={15} className="spin" />
            {photoResearch?.state === 'running' ? photoResearch.message : 'Checking original sources…'}
            {photoResearch?.state === 'running' && photoResearch.total ? <span>{photoResearch.completed} / {photoResearch.total}</span> : null}</p>}
          {!photoBusy && photoResearch?.state === 'interrupted' && !error && <p className="research-note" role="status">{photoResearch.message}</p>}
          {feedback && <details className="research-details"><summary>Research run · {feedback.examined} source leads, {feedback.duplicates} duplicates</summary>
            {feedback.unavailable.length > 0 && <p>Unavailable during this run: {feedback.unavailable.join(', ')}.</p>}
            {feedback.stages && <><p>{feedback.stages.records} original records · {feedback.stages.downloaded} files decoded · {feedback.stages.exact} exact matches · {feedback.stages.contextual || 0} contextual matches
                {Boolean(feedback.stages.contextOnly) && ' · ' + feedback.stages.contextOnly + ' context only'}</p>
              <p>{feedback.stages.ready} cleared before deduplication · {feedback.stages.previews || 0} previews saved · {feedback.stages.reuseBlocked || 0} without confirmed reuse
                {Boolean(feedback.stages.previewWithheld) && ' · ' + feedback.stages.previewWithheld + ' previews withheld'}</p>
              <p>{(feedback.stages.undersized || 0) + (feedback.stages.skippedSmall || 0)} below resolution · {feedback.stages.rejected || 0} rejected matches · {feedback.stages.imageFailures} file errors
                {Boolean(feedback.stages.noOriginal) && ' · ' + feedback.stages.noOriginal + ' sources without files'}</p></>}
            {feedback.indexes?.map((index, i) => <p key={index.provider + i}>{index.provider} · {index.pages} matching source leads · {index.ms} ms{index.outcome === 'ok' ? '' : ' · unavailable'}</p>)}
            {feedback.shots?.length ? <><strong>Shot list</strong><ul>{feedback.shots.map(shot => <li key={shot}>{shot}</li>)}</ul></> : null}
            <ul>{feedback.queries.map(query => <li key={query}>{query}</li>)}</ul>
          </details>}
          {groups.diagnostics.length > 0 && <details className="research-details">
            <summary>Excluded images · {groups.diagnostics.length}</summary>
            <ul>{groups.diagnostics.map(asset => <li key={asset.id}>
              {asset.source.startsWith('https://') ? <a href={asset.source} target="_blank" rel="noreferrer">{asset.title}</a> : asset.title}
              {asset.matchNote && <p>{asset.matchNote}</p>}
            </li>)}</ul>
          </details>}
          {recommended.length > 0 && (activeTab === 'ready' || useWorkingGuide) && <details className="research-details sequence-guide">
            <summary>{useWorkingGuide ? `Working sequence · ${recommended.length} ${recommended.length === 1 ? 'visual' : 'visuals'}` :
              recommended.length === 1 && ready.length === 1 ? 'Current lead · 1 cleared image' : `Recommended sequence · ${recommended.length} ${recommended.length === 1 ? 'image' : 'images'}`}</summary>
            {useWorkingGuide && <p>Based on verified visual evidence. Source placeholders stand in for images without a permitted preview.</p>}
            {!useWorkingGuide && recommended.length === 1 && ready.length === 1 && <p>Use this image on its own or look for additional cleared photographs.</p>}
            <ol>{recommended.map(({ id, title, role, reason, treatment, observation, edit }) => <li key={id}>
              <strong>{role} · {title}</strong><p>{reason} {observation} {edit || treatment}</p>
            </li>)}</ol>
            {coverOptions.length > 1 && !locked && <div className="alternate-covers"><strong>Alternative covers</strong>
              {coverOptions.slice(1).map(slide => {
                const asset = assets.find(photo => photo.id === slide.id)!;
                return <button className="button quiet" type="button" key={slide.id} title={asset.visualEdit || asset.visualDetail || asset.title}
                  disabled={media.slides[0]?.id === slide.id || (media.slides.length >= 10 && !media.slides.some(item => item.id === slide.id))} onClick={() => {
                    setMedia(current => ({ ...current, slides: [current.slides.find(item => item.id === slide.id) || slide,
                      ...current.slides.filter(item => item.id !== slide.id)].slice(0, 10) }));
                    setFocusOn(0);
                  }}><Image size={14} /> {asset.title}</button>;
              })}</div>}
          </details>}
          {sequence.slides.length > 0 && activeTab === 'ready' && !locked &&
            sequence.slides.map(slide => slide.id).join('/') !== chosen.map(asset => asset.id).join('/') && <button className="button quiet use-best"
            onClick={() => applySequence(sequence)}><Plus size={16} /> Use suggested sequence</button>}
          {useWorkingGuide && media.slides.length > 0 && !locked && working.slides.map(slide => slide.id).join('/') !== chosen.map(asset => asset.id).join('/') &&
            <button className="button quiet use-best" onClick={() => applySequence(working)}><Plus size={16} /> Use working sequence</button>}
          {!libraryAssets.length && !photoBusy
            ? <p className="research-note">{assets.length || feedback ? feedback?.stages && !feedback.stages.records && feedback.unavailable.length
              ? 'Some sources were unavailable. Retry, try a new direction or add a documented original.'
              : librarySections.some(section => groups[section].length) ? 'No visuals in this category.'
                : 'No verified visuals found. Try a creator’s name or an original source link.'
              : 'Visuals appear here after research.'}</p>
            : libraryAssets.length > 0 && <div className="photo-grid">{libraryAssets.map(asset => <PhotoCard key={asset.id} asset={asset} endpoint={endpoint} brand={brand.name}
              locked={locked} selected={chosen.some(item => item.id === asset.id)} full={media.slides.length >= 10}
              like={() => findPhotos(asset.id)} use={() => addPhoto(asset)} searching={photoBusy}
              alternatives={() => findPhotos(asset.id, 'Look for a complementary original with documented CC BY, public domain or explicit social reuse.')}
              onPermission={request => checkPermission(asset, request)} onPending={() => markPermissionPending(asset)} />)}</div>}
        </section>
      </div>
      <div className="edit-column">
        <section className="panel caption-panel" aria-labelledby="caption-heading">
          <div className="panel-heading"><div><h2 id="caption-heading">Caption</h2></div>
            <button className="button quiet" onClick={() => suggest(false)} disabled={locked || copyBusy}><Sparkles size={15} /> {copyBusy ? 'Writing…' : provisional && chosen.length ? 'Refine for photos' : 'Generate caption'}</button>
          </div>
          <label className="sr-only" htmlFor="caption">Instagram caption</label>
          <textarea ref={textArea} id="caption" maxLength={2200} value={caption} onChange={event => setCaption(event.target.value)} readOnly={locked}
            placeholder="Start with the detail that makes this story worth sharing…" rows={8} />
          <div className="caption-tools">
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
          <div className="panel-heading"><div><Send size={17} /><h2 id="draft-heading">Buffer draft</h2></div>
            <span className="pill">{data.fixture ? 'Fixture' : 'Unscheduled'}</span></div>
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
            {!configured && <p className="note">Draft delivery needs an enabled Buffer connection and a channel binding for this brand.</p>}
            {!locked && <button className="button primary send-button" disabled={!canApprove} onClick={approve}>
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

function AssetImage({ src, alt, lazy = false, style }: { src: string; alt: string; lazy?: boolean; style?: React.CSSProperties }) {
  const [failed, setFailed] = useState('');
  return failed === src ? <span className="image-unavailable"><Image size={17} /> Preview unavailable</span>
    : <img src={src} alt={alt} style={style} loading={lazy ? 'lazy' : 'eager'} decoding="async" onError={() => setFailed(src)} />;
}

function PhotoCard({ asset, endpoint, brand, locked, selected, full, searching, like, alternatives, use, onPermission, onPending }: {
  asset: Asset; endpoint: string; brand: string; locked: boolean; selected: boolean; full: boolean; searching: boolean;
  like: () => void; alternatives: () => void; use: () => void; onPermission: (input: PermissionRequest) => Promise<void>; onPending: () => Promise<void>;
}) {
  const section = visualLibrarySection(asset);
  const canUse = plannableVisual(asset);
  const preview = hasPreview(asset);
  const verified = asset.vision || asset.hasImage;
  const match = asset.relevance === 'uncertain' ? 'Unconfirmed match' : !verified ? 'Source-described candidate' :
    asset.visualRelation?.role === 'reference' ? 'Documented visual reference' : asset.visualRelation?.role === 'supporting' ? 'Supporting evidence' :
      asset.relevance === 'contextual' ? 'Contextual evidence' : 'Confirmed subject';
  const availableSize = asset.originalSize || asset;
  const dimensions = availableSize.width && availableSize.height ? availableSize.width + ' × ' + availableSize.height : '';
  return <article className="photo-card">
    {preview && <div className={'photo-image' + (asset.fileState === 'small' ? ' small-original' : '')}>
      <AssetImage src={photoPath(endpoint, asset)} alt={asset.title} lazy /></div>}
    <div className="photo-info"><span className={'pill ' + asset.eligibility.status}>{section === 'permission' ? 'Permission needed' : section === 'unavailable' ? 'Original unavailable' : asset.eligibility.label}</span>
      <h3>{asset.title}</h3>
      <p>{asset.fileState === 'source-only' ? 'Source reference' : match}{asset.visualType && ' · ' + visualMedia[asset.visualType]}</p>
      {asset.verifiedContext && <p>Context from {asset.verifiedContext}</p>}
      <p>{asset.source.startsWith('https://') ? <a className="original-source" href={asset.source} target="_blank" rel="noreferrer">{asset.sourceName} <ExternalLink size={11} /></a> : asset.sourceName}
        {asset.date ? ' · ' + asset.date : ''}{asset.creator ? ' · ' + (asset.creditRole === 'courtesy' ? 'Courtesy of ' : '') + asset.creator : ''}</p>
      {dimensions && <p>{verified ? dimensions : 'Reported size · ' + dimensions}{asset.fileState === 'small' && (asset.medium === 'digital-artifact' ? ' · Native file' : ' · Below export resolution')}</p>}
      {section !== 'ready' && <p>{asset.eligibility.reason}</p>}
      {section !== 'ready' && canUse && <p>{preview ? 'Private research preview' : 'Preview unavailable in Studio. Open the original source.'}</p>}
      {section !== 'ready' && canUse && asset.creatorContact && /^(https:\/\/|mailto:)/i.test(asset.creatorContact) &&
        <p><a href={asset.creatorContact} target="_blank" rel="noreferrer">Creator contact <ExternalLink size={11} /></a></p>}
      <div className="photo-actions">
        {canUse && <button className="button quiet use-photo" disabled={locked || selected || full} onClick={use}>{selected ? <Check size={14} /> : <Plus size={14} />}
          {selected ? 'In carousel' : section === 'ready' ? 'Use photo' : preview ? 'Preview in carousel' : 'Add source placeholder'}</button>}
        {section === 'ready' && !locked && <button className="button quiet" disabled={searching} onClick={like}><Sparkles size={13} /> More like this</button>}
        {canUse && section !== 'ready' && !locked && <button className="button quiet" disabled={searching} onClick={alternatives}><Sparkles size={13} /> Find eligible alternatives</button>}
      </div>
      {section === 'permission' && asset.imageUrl && !asset.pageContextOnly && !locked &&
        <DocumentedPermission asset={asset} brand={brand} onPermission={onPermission} onPending={onPending} />}
      <details className="sources photo-source"><summary>Evidence</summary>
        {asset.description && asset.description !== asset.title && asset.description !== asset.matchNote && <p>{asset.description}</p>}
        {asset.matchNote && <p>{asset.matchNote}</p>}
        {asset.visualEdit && <p>{asset.visualEdit}</p>}
        {asset.rights.privateGrant && <p><strong>Private {asset.rights.privateGrant.channel === 'email' ? 'email' : 'message'} grant</strong>
          <span>{asset.rights.privateGrant.use === 'organic' ? 'Organic Instagram use' : 'Organic and paid Instagram use'} · {asset.rights.privateGrant.holder}
            {asset.rights.privateGrant.expiresOn ? ' · Expires ' + asset.rights.privateGrant.expiresOn : ''}</span></p>}
        {asset.rights.statement && <p>{asset.rights.url.startsWith('https://') ? <a href={asset.rights.url} target="_blank" rel="noreferrer">Reuse evidence <ExternalLink size={12} /></a> : <strong>Reuse evidence</strong>}
          <span>{asset.rights.statement}</span><span>Checked {asset.rights.checkedAt.slice(0, 10)}</span></p>}
      </details>
    </div>
  </article>;
}

function DocumentedPermission({ asset, brand, onPermission, onPending }: {
  asset: Asset; brand: string; onPermission: (input: PermissionRequest) => Promise<void>; onPending: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [source, setSource] = useState(asset.imageUrl ? 'public' : 'email');
  const [submitting, setSubmitting] = useState(false);
  const [language, setLanguage] = useState<'en' | 'pt-BR'>('en');
  const [copyStatus, setCopyStatus] = useState('');
  const shareAlike = /\/licenses\/by-sa\//i.test(asset.rights.license);
  const draft = `Hello, could you grant ${brand} permission to crop and publish “${asset.title}” (${asset.imageUrl || asset.source}) in an organic Instagram post? Please confirm you hold the rights to this exact image, the public credit you want, and any expiry date. If you also permit paid Instagram promotion, please state that separately.` + (shareAlike
    ? ' Please also confirm that the grant covers Instagram’s transferable and sublicensable platform license for this use.' : '');
  const portuguese = 'Olá! Você autoriza ' + brand + ' a recortar e publicar a imagem “' + asset.title + '” (' +
    (asset.imageUrl || asset.source) + ') em uma publicação orgânica no Instagram? Confirme se detém os direitos sobre esta imagem e informe o crédito e a validade da autorização. Caso permita impulsionamento, indique isso separadamente.' +
    (shareAlike ? ' Confirme também se a autorização abrange a licença transferível e sublicenciável do Instagram para esse uso.' : '');
  const requestText = useRef<HTMLTextAreaElement>(null);
  async function record(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = new FormData(event.currentTarget);
    setSubmitting(true);
    const holder = String(body.get('holder'));
    const grant = String(body.get('grant'));
    try {
      if (source === 'public') await onPermission({ url: String(body.get('url')), holder, grant });
      else await onPermission({ kind: 'private', channel: source === 'email' ? 'email' : 'direct-message', holder, grant,
        attribution: String(body.get('attribution')), use: body.get('paid') ? 'organic-and-paid' : 'organic',
        receivedOn: String(body.get('receivedOn')), expiresOn: String(body.get('expiresOn') || '') || null, verifiedSender: true });
    }
    finally { setSubmitting(false); }
  }
  return <div className="photo-permission">
    <details className="sources"><summary>Draft a permission request</summary>
      <label>Request language<select value={language} onChange={event => { setLanguage(event.target.value as typeof language); setCopyStatus(''); }}>
        <option value="en">English</option><option value="pt-BR">Português brasileiro</option></select></label>
      <label>Editable request<textarea ref={requestText} key={language} rows={4} defaultValue={language === 'pt-BR' ? portuguese : draft} onChange={() => setCopyStatus('')} /></label>
      <div className="button-row"><button className="button quiet" type="button" onClick={async () => {
        if (!requestText.current) return;
        try { await navigator.clipboard.writeText(requestText.current.value); setCopyStatus('Request copied.'); }
        catch { requestText.current.select(); setCopyStatus('Request selected for copying.'); }
      }}>Copy request</button>
        {asset.permissionPendingAt ? <span className="note">Pending since {asset.permissionPendingAt.slice(0, 10)}</span>
          : <button className="button quiet" type="button" onClick={onPending}>Mark permission pending</button>}</div>
      {copyStatus && <span className="note" role="status">{copyStatus}</span>}
    </details>
    <button className="button quiet" aria-expanded={open} onClick={() => setOpen(!open)}>Add documented permission</button>
    {open && <form className="small-form" onSubmit={record}>
      <label>Permission source<select value={source} onChange={event => setSource(event.target.value)}>
        {asset.imageUrl && <option value="public">Public page</option>}<option value="email">Private email</option><option value="direct-message">Private message</option>
      </select></label>
      {source === 'public' && <label>Permission page<input name="url" type="url" required /></label>}
      <label>Rights holder<input name="holder" defaultValue={asset.creator} required maxLength={180} /></label>
      <label>Exact grant language<textarea name="grant" rows={3} required minLength={40} maxLength={source === 'public' ? 1100 : 3000} /></label>
      {source !== 'public' && <>
        <p className="note">Paste the rights holder’s reply naming this image, the brand and permitted use. The reply stays in Studio.</p>
        <label>Public credit<input name="attribution" required maxLength={230} /></label>
        <div className="form-columns"><label>Received<input name="receivedOn" type="date" required /></label>
          <label>Expires <span className="note">if applicable</span><input name="expiresOn" type="date" /></label></div>
        <label className="check"><input name="paid" type="checkbox" /> The grant expressly includes paid Instagram promotion</label>
        <label className="check"><input name="verifiedSender" type="checkbox" required /> I confirmed the sender controls the rights to this exact image.</label>
      </>}
      <button className="button" disabled={submitting}>Check permission</button>
    </form>}
  </div>;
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
