import React, { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ArrowLeft, ArrowRight, Camera, Check, ChevronLeft, ChevronRight, CircleAlert, ExternalLink, Image, Layers,
  LoaderCircle, Plus, RefreshCw, Scan, Send, Sparkles, Upload, X,
} from 'lucide-react';
import type { Asset, Bootstrap, Brand, Media, ResearchFeedback, Story, Workspace } from '../shared/domain.ts';
import { prepareCaption } from '../server/rights.ts';
import { api, brandPath, message } from './api.ts';

type StudioProps = {
  id: string; brand: Brand & { draftTarget: string | null }; data: Bootstrap;
  onBack: () => void; onUpdate: (story: Story) => void;
};
type Suggestion = { text: string; method: string; range?: [number, number]; selection?: string; base: string };
const initMedia: Media = { frame: 'portrait', slides: [] };

function bestPhotos(assets: Asset[]) {
  const ready = assets.filter(asset => asset.eligibility.status === 'ready');
  const selected: Asset[] = [];
  for (const asset of ready) if (!selected.some(item => item.viewpoint === asset.viewpoint)) selected.push(asset);
  return [...selected, ...ready.filter(asset => !selected.includes(asset))].slice(0, 3);
}

export const photoPath = (endpoint: string, asset: Asset, media?: Media) => {
  const base = '/api' + endpoint + '/assets/' + asset.id;
  if (!media) return base + '/original';
  const slide = media.slides.find(slide => slide.id === asset.id);
  const query = new URLSearchParams({ frame: media.frame, x: String(slide?.x ?? 50), y: String(slide?.y ?? 50) });
  return base + '/preview?' + query;
};

export function Studio({ id, brand, data, onBack, onUpdate }: StudioProps) {
  const endpoint = brandPath(brand.id) + '/stories/' + id;
  const [bundle, setBundle] = useState<Workspace | null>(null);
  const [caption, setCaption] = useState('');
  const [media, setMedia] = useState<Media>(initMedia);
  const [focusOn, setFocusOn] = useState(0);
  const [busy, setBusy] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [suggestion, setSuggestion] = useState<Suggestion | null>(null);
  const [feedback, setFeedback] = useState<ResearchFeedback | null>(null);
  const [direction, setDirection] = useState('');
  const [refining, setRefining] = useState(false);
  const [manual, setManual] = useState(false);
  const [tab, setTab] = useState<'ready' | 'research'>('ready');
  const [draftId, setDraftId] = useState('');
  const [cropOpen, setCropOpen] = useState(false);
  const textArea = useRef<HTMLTextAreaElement>(null);
  const library = useRef<HTMLElement>(null);
  useEffect(() => {
    let active = true;
    api<Workspace>(endpoint).then(result => {
      if (active) { setBundle(result); setCaption(result.story.caption); setMedia(result.story.media); }
    }).catch(error => { if (active) setError(message(error)); });
    return () => { active = false; };
  }, [endpoint]);

  const draft = bundle?.receipt;
  const locked = Boolean(draft && draft.state !== 'rejected');
  const dirty = Boolean(bundle && (bundle.story.caption !== caption || JSON.stringify(bundle.story.media) !== JSON.stringify(media)));
  const assets = bundle?.assets || [];
  const ready = assets.filter(asset => asset.eligibility.status === 'ready');
  const research = assets.filter(asset => asset.eligibility.status !== 'ready');
  const chosen = media.slides.flatMap(slide => assets.find(asset => asset.id === slide.id) || []);
  const activeIndex = Math.min(focusOn, Math.max(0, chosen.length - 1));
  const displayed = chosen[activeIndex];
  const badIndex = chosen.findIndex(asset => asset.eligibility.status !== 'ready');
  const blocker = chosen[badIndex];
  const replacement = bestPhotos(assets).find(asset => !chosen.some(item => item.id === asset.id))
    || ready.find(asset => !chosen.some(item => item.id === asset.id));
  const finalCaption = prepareCaption(caption, chosen.filter(asset => asset.eligibility.status === 'ready').map(asset => asset.eligibility.credit));
  const captionLength = [...finalCaption].length;
  const oper = (name: string) => busy.includes(name);

  async function action(name: string, run: () => Promise<void>) {
    setError(''); setNotice('');
    setBusy(current => [...current, name]);
    try { await run(); }
    catch (error) { setError(message(error)); }
    finally { setBusy(current => current.filter(item => item !== name)); }
  }
  function receive(result: Workspace) {
    setBundle(current => current && current.story.revision > result.story.revision
      ? { ...result, story: current.story } : result);
    onUpdate(result.story);
  }
  async function save() {
    if (!bundle) return;
    await action('save', async () => {
      const result = await api<Workspace>(endpoint, { method: 'PATCH', body: { revision: bundle.story.revision, caption, media } });
      receive(result); setNotice('Caption and carousel saved.');
    });
  }
  async function findPhotos(like?: string) {
    await action('photos', async () => {
      const result = await api<Workspace & { feedback: ResearchFeedback }>(endpoint + '/photos', { method: 'POST', body: { direction, ...(like ? { like } : {}) } });
      receive(result); setFeedback(result.feedback);
      if (result.assets.some(asset => asset.eligibility.status === 'ready')) setTab('ready');
      else if (result.assets.length) setTab('research');
      setRefining(false);
    });
  }
  async function suggest(refine: boolean) {
    const field = textArea.current;
    const range = field && field.selectionEnd > field.selectionStart ? [field.selectionStart, field.selectionEnd] as [number, number] : undefined;
    if (refine && !range) { setError('Highlight the passage you want to refine in the caption.'); field?.focus(); return; }
    const selection = range && refine ? caption.slice(...range) : undefined;
    await action('caption', async () => {
      const result = await api<{ text: string; method: string }>(endpoint + '/caption', { method: 'POST', body: selection ? { selection } : {} });
      setSuggestion({ ...result, range: refine ? range : undefined, selection, base: caption });
    });
  }
  function applySuggestion() {
    if (!suggestion) return;
    const { range, base, text } = suggestion;
    if (range && caption !== base) {
      setError('The caption changed after the refinement request. Highlight the passage again.');
      return;
    }
    setCaption(range ? caption.slice(0, range[0]) + text + caption.slice(range[1]) : text);
    setSuggestion(null);
  }
  function addPhoto(asset: Asset) {
    if (chosen.some(item => item.id === asset.id) || chosen.length >= 10) return;
    setMedia(current => ({ ...current, slides: [...current.slides, { id: asset.id, x: 50, y: 50 }] }));
    setFocusOn(chosen.length);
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
  function photoReplacement() {
    if (!replacement) {
      library.current?.scrollIntoView({ behavior: 'smooth' });
      void findPhotos();
      return;
    }
    setMedia(current => ({ ...current, slides: current.slides.map((slide, i) => i === badIndex ? { id: replacement.id, x: 50, y: 50 } : slide) }));
    setFocusOn(badIndex);
    setNotice('Replacement selected. Save to update the carousel.');
  }
  if (!bundle) return <main className="page secondary-page" id="main-content">
    <button className="button quiet" onClick={onBack}><ArrowLeft size={15} /> Discover</button>
    {error ? <p className="error" role="alert">{error}</p> : <p role="status">Opening story…</p>}
  </main>;
  const { story } = bundle;
  const preset = data.presets.find(item => item.id === story.presetId)?.name;
  const configured = data.providers.draft && Boolean(brand.draftTarget);
  const canApprove = !locked && !dirty && !busy.length && configured && caption.trim() && chosen.length && !blocker && captionLength <= 2200;
  return <main className="page studio-page" id="main-content">
    <div className="studio-top">
      <button className="button quiet back" onClick={onBack}><ArrowLeft size={15} /> Discover</button>
      <div className="save-controls"><span role="status" className={dirty ? 'unsaved' : 'saved'}>{dirty ? 'Unsaved changes' : <><Check size={14} /> All changes saved</>}</span>
        <button className="button" disabled={locked || !dirty || Boolean(busy.length)} onClick={save}>{oper('save') ? 'Saving…' : 'Save changes'}</button>
      </div>
    </div>
    <header className="studio-heading">
      <p className="eyebrow">{[preset, story.idea.date, story.idea.place].filter(Boolean).join(' / ')}</p>
      <h1>{story.idea.title}</h1>
      <p className="story-angle">{story.idea.angle}</p>
    </header>
    {error && <div className="error" role="alert">{error}</div>}
    {notice && <div className="inline-note" role="status">{notice}</div>}
    <div className="studio-grid">
      <div className="image-column">
        <section className="panel carousel" aria-labelledby="carousel-heading">
          <div className="panel-heading"><div><Layers size={17} /><h2 id="carousel-heading">Carousel</h2></div>
            {chosen.length > 0 && <span className="eyebrow" aria-live="polite">{activeIndex + 1} / {chosen.length}</span>}</div>
          {displayed ? <>
            <div className={'stage ' + media.frame}>
              <img src={photoPath(endpoint, displayed, media)} alt={displayed.title} />
              {chosen.length > 1 && <>
                <button className="stage-nav prev" aria-label="Previous slide" disabled={activeIndex === 0} onClick={() => setFocusOn(activeIndex - 1)}><ChevronLeft size={21} /></button>
                <button className="stage-nav next" aria-label="Next slide" disabled={activeIndex === chosen.length - 1} onClick={() => setFocusOn(activeIndex + 1)}><ChevronRight size={21} /></button>
              </>}
            </div>
            <div className="stage-caption"><span>{displayed.title}</span><button className="button quiet" aria-expanded={cropOpen} onClick={() => setCropOpen(!cropOpen)}><Scan size={15} /> Crop</button></div>
            {cropOpen && <div className="crop-controls">
              <label>Frame <select value={media.frame} disabled={locked} onChange={event => setMedia({ ...media, frame: event.target.value as Media['frame'] })}>
                <option value="portrait">Portrait · 4:5</option><option value="square">Square · 1:1</option><option value="landscape">Landscape · 1.91:1</option>
              </select></label>
              {(['x', 'y'] as const).map(axis => <label key={axis}>{axis === 'x' ? 'Horizontal focus' : 'Vertical focus'}
                <input type="range" min={0} max={100} disabled={locked} value={media.slides[activeIndex][axis]}
                  onChange={event => setMedia({ ...media, slides: media.slides.map((slide, i) => i === activeIndex ? { ...slide, [axis]: Number(event.target.value) } : slide) })} /></label>)}
            </div>}
            <div className="filmstrip" aria-label="Carousel order">{chosen.map((asset, i) => <div className={'film-slide ' + (activeIndex === i ? 'current' : '')} key={asset.id}>
              <button className="film-image" aria-label={'View slide ' + (i + 1)} aria-pressed={activeIndex === i} onClick={() => setFocusOn(i)}>
                <img src={photoPath(endpoint, asset, media)} alt="" /><span>{i + 1}</span>
              </button>
              {!locked && <div className="reorder">
                <button aria-label={'Move slide ' + (i + 1) + ' earlier'} disabled={i === 0} onClick={() => reorder(i, -1)}><ChevronLeft size={14} /></button>
                <button aria-label={'Remove slide ' + (i + 1)} onClick={() => remove(i)}><X size={12} /></button>
                <button aria-label={'Move slide ' + (i + 1) + ' later'} disabled={i === chosen.length - 1} onClick={() => reorder(i, 1)}><ChevronRight size={14} /></button>
              </div>}
            </div>)}</div>
          </> : <div className="empty stage-empty"><Image size={35} /><h3>Build the carousel</h3><p>Find original photographs or add a documented source.</p>
            <button className="button primary" disabled={oper('photos') || locked} onClick={() => findPhotos()}>{oper('photos') ? <LoaderCircle size={16} className="spin" /> : <Camera size={16} />}{oper('photos') ? 'Checking original sources…' : 'Find photos'}</button>
          </div>}
        </section>

        <section ref={library} className="panel photo-library" aria-labelledby="photos-heading">
          <div className="panel-heading photo-heading"><div><Camera size={18} /><h2 id="photos-heading">Photo research</h2></div>
            <button className="button quiet" aria-expanded={manual} disabled={locked} onClick={() => setManual(!manual)}><Upload size={15} /> Add photo</button>
          </div>
          {manual && <ManualPhoto disabled={oper('manual')} close={() => setManual(false)} onSubmit={form => action('manual', async () => {
            receive(await api<Workspace>(endpoint + '/manual-photo', { method: 'POST', body: form })); setManual(false);
          })} />}
          <div className="library-toolbar">
            <div className="tab-list" aria-label="Photo filters">
              <button aria-pressed={tab === 'ready'} onClick={() => setTab('ready')}>Ready to use <span>{ready.length}</span></button>
              <button aria-pressed={tab === 'research'} onClick={() => setTab('research')}>Research <span>{research.length}</span></button>
            </div>
            <button className="button quiet" aria-expanded={refining} disabled={locked || oper('photos')} onClick={() => setRefining(!refining)}><RefreshCw size={14} /> Find better photos</button>
          </div>
          {refining && <form className="refine-form" onSubmit={event => { event.preventDefault(); void findPhotos(); }}>
            <label htmlFor="photo-direction">Photo direction</label>
            <div className="button-row"><input id="photo-direction" value={direction} onChange={event => setDirection(event.target.value)} maxLength={500} placeholder="A photographer, original archive or different viewpoint" />
              <button className="button primary" disabled={oper('photos')}>Search <ArrowRight size={15} /></button></div>
          </form>}
          {oper('photos') && <p className="research-note" role="status"><LoaderCircle size={15} className="spin" /> Finding sources, inspecting originals and checking reuse evidence…</p>}
          {feedback && <details className="research-details"><summary>Research run · {feedback.examined} source leads, {feedback.duplicates} duplicates</summary>
            {feedback.unavailable.length > 0 && <p>Unavailable during this run: {feedback.unavailable.join(', ')}.</p>}
            <ul>{feedback.queries.map(query => <li key={query}>{query}</li>)}</ul>
          </details>}
          {ready.length > 0 && tab === 'ready' && !chosen.length && !locked && <button className="button quiet use-best" onClick={() => setMedia({ ...media, slides: bestPhotos(assets).map(asset => ({ id: asset.id, x: 50, y: 50 })) })}><Plus size={16} /> Use suggested sequence</button>}
          {(tab === 'ready' ? ready : research).length === 0 && !oper('photos')
            ? <p className="research-note">{feedback ? 'No verified photos in this view. Try a different photo direction, original source or story angle.' : 'Verified photographs and reuse evidence will appear here.'}</p>
            : <div className="photo-grid">{(tab === 'ready' ? ready : research).map(asset => <PhotoCard key={asset.id} asset={asset} endpoint={endpoint}
              locked={locked} selected={chosen.some(item => item.id === asset.id)} full={chosen.length >= 10}
              like={() => findPhotos(asset.id)} use={() => addPhoto(asset)} searching={oper('photos')}
              onPermission={request => action('permission', async () => {
                receive(await api<Workspace>(endpoint + '/assets/' + asset.id + '/permission', { method: 'POST', body: request }));
              })} />)}</div>}
        </section>
      </div>
      <div className="edit-column">
        <section className="panel caption-panel" aria-labelledby="caption-heading">
          <div className="panel-heading"><div><h2 id="caption-heading">Caption</h2></div>
            <button className="button quiet" onClick={() => suggest(false)} disabled={locked || oper('caption')}><Sparkles size={15} /> {oper('caption') ? 'Writing…' : 'Generate caption'}</button>
          </div>
          <label className="sr-only" htmlFor="caption">Instagram caption</label>
          <textarea ref={textArea} id="caption" maxLength={2200} value={caption} onChange={event => setCaption(event.target.value)} readOnly={locked}
            placeholder="Start with the detail that makes this story worth sharing…" rows={8} />
          <div className="caption-tools">
            <span className={'eyebrow ' + (captionLength > 2200 ? 'over-limit' : '')}>{captionLength} / 2,200</span>
            <button className="button quiet" disabled={locked || oper('caption') || !data.providers.caption || !caption} onClick={() => suggest(true)}><Sparkles size={13} /> Refine selection</button>
          </div>
          {suggestion && <div className="suggestion"><span className="eyebrow">{suggestion.method}</span><p>{suggestion.text}</p>
            <div className="button-row"><button className="button primary" onClick={applySuggestion}>{suggestion.range ? 'Apply refinement' : caption ? 'Replace caption' : 'Use caption'}</button>
              <button className="button quiet" onClick={() => setSuggestion(null)}>Dismiss</button></div></div>}
        </section>
        <section className="panel handoff" aria-labelledby="draft-heading">
          <div className="panel-heading"><div><Send size={17} /><h2 id="draft-heading">Buffer draft</h2></div>
            <span className="pill">{data.fixture ? 'Fixture' : 'Unscheduled'}</span></div>
          <div className="handoff-body">
            <div className="draft-target"><span>Instagram</span><strong>{brand.draftTarget ? '@' + brand.draftTarget.replace(/^@/, '') : 'Channel unbound'}</strong></div>
            {caption.trim() && <details className="final-copy"><summary>Final caption and credits</summary><p>{finalCaption}</p></details>}
            {blocker && !locked && <div className="draft-block"><CircleAlert size={16} /><div>
              <strong>{blocker.title}</strong><p>{blocker.eligibility.reason}</p>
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
          <summary>Story sources <span>{story.idea.sources.length}</span></summary>
          {story.idea.sources.map(source => <p key={source.url}><a href={source.url} target="_blank" rel="noreferrer">{source.title} <ExternalLink size={13} /></a><span>{source.evidence}</span></p>)}
        </details></section>
      </div>
    </div>
  </main>;
}

function PhotoCard({ asset, endpoint, locked, selected, full, searching, like, use, onPermission }: {
  asset: Asset; endpoint: string; locked: boolean; selected: boolean; full: boolean; searching: boolean;
  like: () => void; use: () => void; onPermission: (input: { url: string; holder: string; grant: string }) => Promise<void>;
}) {
  const preview = asset.hasImage && !['uncertain', 'rejected'].includes(asset.relevance);
  const [permission, setPermission] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  async function record(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = new FormData(event.currentTarget);
    setSubmitting(true);
    try { await onPermission({ url: String(body.get('url')), holder: String(body.get('holder')), grant: String(body.get('grant')) }); }
    finally { setSubmitting(false); }
  }
  return <article className="photo-card">
    {preview && <div className="photo-image"><img src={photoPath(endpoint, asset)} alt={asset.title} loading="lazy" /></div>}
    <div className="photo-info"><span className={'pill ' + asset.eligibility.status}>{asset.eligibility.label}</span>
      <h3>{asset.title}</h3><p>{asset.sourceName}{asset.date ? ' · ' + asset.date : ''}</p>
      {asset.eligibility.status !== 'ready' && <p>{asset.eligibility.reason}</p>}
      {preview && <button className="button quiet use-photo" disabled={locked || selected || full} onClick={use}>{selected ? <Check size={14} /> : <Plus size={14} />}{selected ? 'In carousel' : asset.eligibility.status === 'ready' ? 'Use photo' : 'Preview in carousel'}</button>}
      <details className="sources photo-source"><summary>Image evidence</summary>
        <p><a href={asset.source} target="_blank" rel="noreferrer">Original record <ExternalLink size={12} /></a>
          <span>{asset.creator || 'Creator unverified'}{asset.width ? ' · ' + asset.width + ' × ' + asset.height : ''}</span>
          <span>{asset.relevance} · {asset.matchNote}</span></p>
        {asset.rights.statement && <p><a href={asset.rights.url} target="_blank" rel="noreferrer">Reuse evidence <ExternalLink size={12} /></a><span>{asset.rights.statement}</span><span>Checked {asset.rights.checkedAt.slice(0, 10)}</span></p>}
        {preview && <button className="button quiet" disabled={locked || searching} onClick={like}><Sparkles size={13} /> More like this</button>}
        {preview && asset.relevance === 'exact' && asset.imageUrl && asset.eligibility.status !== 'ready' && !locked && <>
          <button className="button quiet" onClick={() => setPermission(!permission)}>Add documented permission</button>
          {permission && <form className="small-form" onSubmit={record}>
            <label>Permission page<input name="url" type="url" required /></label>
            <label>Rights holder<input name="holder" required maxLength={180} /></label>
            <label>Exact grant language<textarea name="grant" rows={3} required minLength={40} maxLength={1100} /></label>
            <button className="button" disabled={submitting}>Check permission</button>
          </form>}
        </>}
      </details>
    </div>
  </article>;
}

function ManualPhoto({ disabled, close, onSubmit }: { disabled: boolean; close: () => void; onSubmit: (form: FormData) => Promise<void> }) {
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const file = form.get('file');
    const result = new FormData();
    if (file instanceof File && file.size) result.set('file', file);
    result.set('metadata', JSON.stringify({
      source: form.get('source'), title: form.get('title'), creator: form.get('creator'),
      date: form.get('date'), note: form.get('note'), exact: form.get('exact') === 'on',
      ...(form.get('imageUrl') ? { imageUrl: form.get('imageUrl') } : {}),
    }));
    await onSubmit(result);
  }
  return <form className="manual-form small-form" onSubmit={submit}>
    <label>Original source page<input name="source" type="url" placeholder="https://…" required /></label>
    <div className="form-columns"><label>Direct image URL<input name="imageUrl" type="url" placeholder="https://…" /></label>
      <label>Or upload a file<input type="file" name="file" accept="image/jpeg,image/png,image/webp" /></label></div>
    <div className="form-columns"><label>Photo title<input name="title" required maxLength={230} /></label><label>Creator<input name="creator" maxLength={180} /></label></div>
    <div className="form-columns"><label>Date<input name="date" maxLength={100} /></label><label>What the photo depicts<input name="note" maxLength={600} /></label></div>
    <label className="check"><input type="checkbox" name="exact" /> I checked that this file depicts the exact subject.</label>
    <div className="button-row"><button className="button primary" disabled={disabled}>{disabled ? 'Checking source…' : 'Add photo'}</button><button type="button" className="button quiet" onClick={close}>Cancel</button></div>
  </form>;
}
