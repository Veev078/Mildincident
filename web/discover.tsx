import { PhotoShelf } from './photo-shelf.tsx';
import { EnglishReview } from './translation.tsx';
import React, { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowRight, BookOpen, Bookmark, Compass, Copy, ExternalLink, Sparkles, X, Image, LoaderCircle, Plus, SlidersHorizontal } from 'lucide-react';
import { contentLanguages, storyFormats, type Bootstrap, type Idea, type Preset, type StoryFormat, type Story, type Workspace } from '../shared/domain.ts';
import type { OperationCost } from '../shared/api-usage.ts';
import { UsageFeedback } from './usage.tsx';
import { api, brandPath, message, RequestError } from './api.ts';
import { CreativeReferenceForm } from './reference.tsx';
import { PresetEditor } from './presets.tsx';
import { SourceIntakeForm } from './source-intake.tsx';
import { Feedback } from './feedback.tsx';
import { StoryThumbnail, storyPitch } from './story-preview.tsx';

type Brief = { preference?: import('../shared/domain.ts').DiscoveryPreference; language?: Preset['language']; direction?: string; format?: StoryFormat };
const readBriefs = (brand: string): Record<string, Brief> => {
  try { return JSON.parse(sessionStorage.getItem('mi-briefs:' + brand) || '{}'); } catch { return {}; }
};
const photoLabels: Record<NonNullable<Idea['visuals']['check']>, string> = {
  ready: 'Reusable cover verified', exact: 'Original image found', research: 'Original file needs verification', lead: 'Original lead to check',
  limited: 'Limited photo leads', unavailable: 'Source check unavailable',
};
export function Discover({ data, publication, brand, stories, reviewing, onIdeas, onUpdate, onOpen }: {
  data: Bootstrap; publication?: Bootstrap['brands'][number]; brand: string; stories: Story[];
  reviewing: string | null;
  onIdeas: (stories: Story[]) => void; onUpdate: (story: Story) => void; onOpen: (id: string) => void;
}) {
  const [custom,setCustom] = useState(()=>sessionStorage.getItem('mi-custom-open')==='yes');
  function toggleBrief(open:boolean) {
    setCustom(open);sessionStorage.setItem('mi-custom-open',open?'yes':'no');
  }
  const [presetId, setPreset] = useState(() => localStorage.getItem('mi-discover-preset:' + brand) || data.presets[0].id);
  const [presets, setPresets] = useState(() => {
    if (brand !== 'mildincident-brasil') return data.presets;
    return data.presets.filter(item => item.id === 'brazil').map(item => ({ ...item, name: 'Cultura brasileira', language: 'pt-BR' as const }));
  });
  const [editor, setEditor] = useState<'new' | Preset | null>(null);
  const [briefs, setBriefs] = useState(() => readBriefs(brand));
  const [savedOnly, setSavedOnly] = useState(false);
  const [withPhotos, setWithPhotos] = useState(false);
  const [limit, setLimit] = useState(9);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [usage, setUsage] = useState<OperationCost | null>(null);
  const review = stories.find(story => story.id === reviewing && story.status === 'candidate');
  const reviewPreset = review?.presetId;
  const preset = presets.find(item => item.id === presetId) || presets[0];
  const candidates = stories.filter(story => story.presetId === preset.id && story.status === 'candidate');
  const { language, direction = '', format, preference = 'automatic' } = briefs[preset.id] || {};
  const batches = new Map<string, Story[]>();
  for (const story of [...candidates].sort((a, b) => b.createdAt.localeCompare(a.createdAt))) {
    const key = story.idea.batch || story.id;
    const batch = batches.get(key) || [];
    batch.push(story);
    batches.set(key, batch);
  }
  const clearedCount = candidates.filter(story => story.idea.visuals.readyCount).length;
  const ideas = [...batches.values()].flatMap(batch => batch.sort((a, b) => (a.idea.batchRank ?? 0) - (b.idea.batchRank ?? 0)))
    .filter(story => (!savedOnly || story.creative.savedForLater) &&
      (!withPhotos || !clearedCount || story.idea.visuals.readyCount));
  const target = ideas.find(story => story.id === reviewing);
  const featured = target && !ideas.slice(0, limit).includes(target)
    ? [target, ...ideas.filter(story => story.id !== reviewing).slice(0, limit - 1)]
    : ideas.slice(0, limit);
  useEffect(() => {
    if (!reviewPreset) return;
    localStorage.setItem('mi-discover-preset:' + brand, reviewPreset);
    setPreset(reviewPreset);
    setSavedOnly(false); setWithPhotos(false);
  }, [brand, reviewing, reviewPreset]);
  useEffect(() => {
    if (reviewPreset !== preset.id || !target) return;
    document.getElementById('idea-' + target.id)?.focus();
  }, [reviewPreset, preset.id, target?.id]);
  function changeBrief(edit: Brief) {
    const next = { ...briefs, [preset.id]: { ...briefs[preset.id], ...edit } };
    setBriefs(next);
    sessionStorage.setItem('mi-briefs:' + brand, JSON.stringify(next));
  }
  const query = brandPath(brand);
  const presetsEndpoint = query + '/presets';
  const activeStories = stories.filter(story => story.status === 'approved').slice(0, 4);
  useEffect(() => {
    let active = true;
    api<Preset[]>(presetsEndpoint).then(values => { if (active) setPresets(values); })
      .catch(error => { if (active) setError(message(error)); });
    return () => { active = false; };
  }, [presetsEndpoint]);

  function pick(preset: Preset) { localStorage.setItem('mi-discover-preset:' + brand, preset.id); setPreset(preset.id); setSavedOnly(false); setWithPhotos(false); setLimit(9); setError(''); setNotice(''); setUsage(null); }
  function savedPreset(saved: Preset) {
    setPresets(items => items.some(item => item.id === saved.id)
      ? items.map(item => item.id === saved.id ? saved : item) : [...items, saved]);
    pick(saved); setEditor(null); setNotice('Editorial preset saved.');
  }
  async function duplicate() {
    setWorking(true);
    try { savedPreset(await api<Preset>(presetsEndpoint + '/' + preset.id + '/duplicate', { method: 'POST', body: {} })); }
    catch (error) { setError(message(error)); } finally { setWorking(false); }
  }

  function useAngle(brief:string) {
    if(direction.trim()&&direction!==brief&&!window.confirm('Replace the current research direction with this angle?'))return;
    changeBrief({direction:brief,preference:'visual-first'});
    toggleBrief(true);
    requestAnimationFrame(()=>{
      const input=document.querySelector<HTMLTextAreaElement>('#direction');
      if(input){input.focus();input.scrollIntoView({block:'center'});}
    });
  }
  async function discover(event: FormEvent) {
    event.preventDefault();
    setWorking(true); setError(''); setNotice(''); setUsage(null);
    try {
      const results = await api<Story[]>(query + '/discover', { method: 'POST', onUsage: setUsage, body: { presetId: preset.id, direction, language: language || preset.language, preference, ...(format ? { format } : {}) } });
      onIdeas(results);
      if (results.length) { requestAnimationFrame(()=>document.getElementById('ideas-heading')?.scrollIntoView({block:'start'})); setSavedOnly(false); setWithPhotos(false); setLimit(9); }
      setNotice(results.length ? results.length + (results.length === 1 ? ' idea added.' : ' ideas added.') : 'No new ideas for this brief. Try a more specific direction.');
    } catch (error) { setError(message(error)); } finally { setWorking(false); }
  }
  return <main className="page discover-page" id="main-content">
    <section className="discover-hero">
      <div className="hero-text">{publication && <p className="eyebrow publication-title">{publication.name}</p>}<h1><Compass size={20} /> Discover<em>.</em></h1></div>
      {(brand === 'mildincident' || brand === 'mildincident-brasil') &&
        <PhotoShelf key={brand} choose={useAngle} busy={working} compact={candidates.length > 0} edition={brand === 'mildincident' ? 'Global' : 'Brasil'} />}
      <details className="research-controls" open={custom} onToggle={event=>toggleBrief(event.currentTarget.open)}><summary>Custom research brief</summary>
      <form className="brief" onSubmit={discover} aria-label="Research brief">
        <fieldset disabled={working}><legend>Editorial preset</legend><div className="presets">
          {presets.map(item => <button key={item.id} type="button" className={'preset ' + (preset.id === item.id ? 'selected' : '')}
            aria-pressed={preset.id === item.id} onClick={() => pick(item)}>{item.name}</button>)}
        </div></fieldset>
        <div className="preset-actions button-row">
          <button className="button quiet" type="button" disabled={working} onClick={() => setEditor(preset)}><SlidersHorizontal size={14} /> Edit preset</button>
          <button className="button quiet" type="button" disabled={working} onClick={duplicate}><Copy size={14} /> Duplicate</button>
          <button className="button quiet" type="button" disabled={working} onClick={() => setEditor('new')}><Plus size={14} /> New preset</button>
        </div>
        <div className="brief-language"><label>Discovery preference
          <select aria-label="Discovery preference" value={preference} disabled={working} onChange={event => changeBrief({ preference: event.target.value as Brief['preference'] })}>
            <option value="automatic">Automatic</option><option value="visual-first">Visual-first</option><option value="story-first">Story-first</option>
          </select>
        </label>
        <label>Writing language
          <select aria-label="Writing language" value={language || preset.language} disabled={working} onChange={event => changeBrief({ language: event.target.value as Preset['language'] })}>
            {Object.entries(contentLanguages).map(([code, label]) => <option key={code} value={code}>{label}</option>)}
          </select></label>
          <label>Story format<select value={format || ''} disabled={working} onChange={event => changeBrief({ format: event.target.value as StoryFormat || undefined })}>
            <option value="">Automatic</option>{Object.entries(storyFormats).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select></label>
          <p className="note">Research in {preset.researchLanguages.map(code => contentLanguages[code]).join(', ') || 'languages appropriate to the subject'}</p>
        </div>
        <label htmlFor="direction">Custom direction <span>optional</span></label>
        <textarea id="direction" placeholder="What detail should we investigate? A look, a gesture, a rumor to verify…" value={direction} maxLength={500} onChange={event => changeBrief({ direction: event.target.value })} rows={direction.length>90?4:1} />
        <button className="button primary" disabled={working}>{working ? <LoaderCircle size={16} className="spin" /> : <Sparkles size={16} />}
          {working ? 'Researching stories' : ideas.length ? 'Generate more ideas' : 'Find stories'} <ArrowRight size={17} className="trailing" /></button>
      </form></details>
    </section>
    {editor && <PresetEditor key={editor === 'new' ? 'new' : editor.id} endpoint={presetsEndpoint} preset={editor === 'new' ? undefined : editor} publication={publication?.settings}
      close={() => setEditor(null)} saved={savedPreset} />}
    {error && <div className="error" role="alert">{error}</div>}
    {!data.providers.research && !error && <div className="inline-note" role="status">AI discovery needs an OpenAI connection. You can start with an original source below.</div>}
    {usage && <p className="usage-feedback" role="status"><UsageFeedback cost={usage} /></p>}
    {(working || candidates.length > 0) && <section className="discover-results" aria-labelledby="ideas-heading">
      <div className="section-line"><div><h2 id="ideas-heading">Story ideas</h2><span>{preset.name}</span>{notice && <span role="status">{notice}</span>}</div>
        <div className="button-row">
        {clearedCount > 0 && <button type="button" className="button quiet" aria-pressed={withPhotos}
          onClick={() => { setWithPhotos(!withPhotos); setSavedOnly(false); setLimit(9); }}>
          <Image size={14} /> {withPhotos ? 'Show all ideas' : 'With cleared photos (' + clearedCount + ')'}</button>}
        {candidates.some(story => story.creative.savedForLater) && <button className="button quiet" aria-pressed={savedOnly} onClick={() => { setSavedOnly(!savedOnly); setWithPhotos(false); }}><Bookmark size={14} /> {savedOnly ? 'Show all ideas' : 'Saved for later'}</button>}</div></div>
      {ideas.length === 0 ? <div className="empty discover-empty"><BookOpen size={23} /><div><h3>{working ? 'Researching and reviewing pitches' : 'Your brief is ready'}</h3><p>{working ? 'Ideas appear as soon as this research run finishes.' : 'Find stories to start a new editorial selection.'}</p></div></div>
        : <div className="idea-grid">{featured.map(story => <IdeaCard key={story.id} story={story} brandPath={query} onEdit={onUpdate} onOpen={onOpen} />)}</div>}
      {ideas.length > limit && <button className="button quiet more-ideas" onClick={() => setLimit(limit + 9)}>Show earlier ideas ({ideas.length - limit})</button>}
    </section>}
    <SourceIntakeForm key={'source' + query + preset.id} endpoint={query + '/sourced-story'} preset={preset} language={language || preset.language}
      screenshotEnabled={data.providers.vision} onAdd={story => { onIdeas([story]); onOpen(story.id); }} />
    <CreativeReferenceForm key={'reference' + query + preset.id} endpoint={query + '/creative-reference'} preset={preset} screenshotEnabled={data.providers.vision} />
    {activeStories.length > 0 && <section className="discover-results"><div className="section-line"><div><h2>In Studio</h2></div></div>
      <div className="studio-links">{activeStories.map(story => <button key={story.id} className="button" onClick={() => onOpen(story.id)}>{story.idea.title} <ArrowRight size={15} /></button>)}</div>
    </section>}
  </main>;
}

type Decision = 'approved' | 'declined';

function IdeaCard({ story, brandPath, onEdit, onOpen }: {
  story: Story; brandPath: string; onEdit: (story: Story) => void; onOpen: (id: string) => void;
}) {
  const [edit, setEdit] = useState(false);
  const [title, setTitle] = useState(story.idea.title);
  const [angle, setAngle] = useState(story.idea.angle);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [decisionError, setDecisionError] = useState('');
  const [busy, setBusy] = useState<Decision | null>(null);
  const [checkSaved, setCheckSaved] = useState<Decision | null>(null);
  const deciding = useRef(false);
  const mounted = useRef(true);
  const [skip, setSkip] = useState(false);
  const [reason, setReason] = useState('');
  const endpoint = brandPath + '/stories/' + story.id;
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  async function reconcile(next: Decision) {
    try {
      const latest = (await api<Workspace>(endpoint, { signal: AbortSignal.timeout(12000) })).story;
      onEdit(latest);
      setCheckSaved(null);
      if (next === 'approved' && latest.status === 'approved' && mounted.current) onOpen(latest.id);
      if (latest.status === 'candidate') {
        setDecisionError(latest.revision === story.revision
          ? 'This idea is still in Discover. Try again when you’re ready.'
          : 'This idea changed while you were viewing it. Review the updated card and try again.');
      }
    } catch (error) {
      if (error instanceof RequestError && error.status === 404) {
        setCheckSaved(null);
        setDecisionError('This idea is unavailable. Reload Discover to refresh your saved stories.');
      } else {
        setCheckSaved(next);
        setDecisionError('We couldn’t check whether this was saved. Check the saved story to continue.');
      }
    }
  }
  async function decide(next: Decision, reason?: string) {
    if (deciding.current || saving) return;
    deciding.current = true;
    setBusy(next); setDecisionError('');
    try {
      if (checkSaved) {
        await reconcile(checkSaved);
      } else {
        const response = await api<Workspace>(endpoint + '/decision', {
          method: 'POST', signal: AbortSignal.timeout(15000),
          body: { revision: story.revision, decision: next, ...(reason ? { reason } : {}) },
        });
        onEdit(response.story);
        if (next === 'approved' && mounted.current) onOpen(story.id);
      }
    } catch (error) {
      if (error instanceof RequestError && [400, 401, 403].includes(error.status)) setDecisionError(message(error));
      else await reconcile(next);
    } finally {
      deciding.current = false;
      setBusy(null);
    }
  }
  async function toggleSaved() {
    setSaving(true); setError('');
    try {
      const result = await api<Workspace>(endpoint, { method: 'PATCH',
        body: { revision: story.revision, savedForLater: !story.creative.savedForLater } });
      onEdit(result.story);
    } catch (error) { setError(message(error)); } finally { setSaving(false); }
  }
  async function save(event: FormEvent) {
    event.preventDefault(); setSaving(true); setError('');
    try {
      const result = await api<Workspace>(endpoint, { method: 'PATCH', body: { revision: story.revision, title, angle } });
      onEdit(result.story); setEdit(false);
    } catch (error) { setError(message(error)); } finally { setSaving(false); }
  }
  return <article className="idea-card" id={'idea-' + story.id} tabIndex={-1} aria-busy={Boolean(busy)}>
    <StoryThumbnail story={story} className="idea-cover" />
    <div className="idea-meta"><span className="eyebrow">{story.idea.commission ? storyFormats[story.idea.commission.format] : story.idea.date}</span><span>{story.idea.place}</span></div>
    {edit ? <form className="small-form" onSubmit={save}>
      <label>Headline<input value={title} onChange={event => setTitle(event.target.value)} maxLength={170} required /></label>
      <label>Angle<textarea value={angle} onChange={event => setAngle(event.target.value)} maxLength={1100} rows={4} required /></label>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="button-row"><button className="button primary" disabled={saving}>Save idea</button><button className="button" type="button" onClick={() => setEdit(false)}>Cancel</button></div>
    </form> : <><h3>{story.idea.title}</h3><p>{storyPitch(story.idea)}</p>
      <p className="eyebrow">{[story.idea.date, story.idea.place].filter(Boolean).join(' · ')}</p></>}
    <div className="visual-lead"><Image size={15} /><strong>{story.idea.visuals.readyCount && story.idea.visuals.readyCount > 1
      ? `${story.idea.visuals.readyCount} reusable images verified`
      : story.idea.visuals.hasPreview && story.idea.visuals.check !== 'ready' ? 'Research preview · reuse unconfirmed'
      : story.idea.visuals.check ? photoLabels[story.idea.visuals.check]
      : story.idea.visuals.strength === 'limited' ? 'Limited photo leads' : 'Photo leads to check'}</strong></div>
    <details className="sources"><summary>Full pitch and visual direction</summary>
      <p>{story.idea.angle}</p>
      {story.idea.detail && story.idea.detail !== story.idea.angle && <p>{story.idea.detail}</p>}
      {story.idea.why && <p><strong>Editorial context</strong><span>{story.idea.why}</span></p>}
      {story.preset.language === 'pt-BR' && <EnglishReview endpoint={brandPath + '/stories/' + story.id} copy={{ title: story.idea.title, pitch: story.idea.angle, caption: story.caption }} />}
      <p><strong>Visual direction</strong><span>{story.idea.commission?.cover || story.idea.visuals.note}</span></p>
    </details>
    <details className="sources"><summary>Research sources <span>{story.idea.sources.length}</span></summary>
      <p>{story.idea.visuals.note}</p>
      {story.idea.visuals.coverSource && <p><a href={story.idea.visuals.coverSource} target="_blank" rel="noreferrer">{story.idea.visuals.check === 'research' ? 'Original image page' : 'Verified cover source'} <ExternalLink size={12} /></a>
        <span>{story.idea.visuals.coverCredit}</span></p>}
      {story.idea.commission?.items.map(item => <p key={item.subject}><strong>{item.subject}</strong><span>{item.date} · {item.place}</span>
        {item.evidenceUrls.map((url, index) => <a href={url} key={url} target="_blank" rel="noreferrer">Item source {index + 1} <ExternalLink size={12} /></a>)}</p>)}
      {story.idea.sources.map(source => <p key={source.url}><a href={source.url} target="_blank" rel="noreferrer">{source.title} <ExternalLink size={12} /></a><span>{source.evidence}</span></p>)}
      {story.idea.visuals.leads.map(lead => <p key={lead.url}><a href={lead.url} target="_blank" rel="noreferrer">Original photo lead <ExternalLink size={12} /></a><span>{lead.note}</span></p>)}
    </details>
    {story.creative.savedForLater && <span className="pill"><Bookmark size={12} /> Saved for later</span>}
    {error && !edit && <p className="error" role="alert">{error}</p>}
    {decisionError && <p className="error" role="alert">{decisionError}</p>}
    {skip && <form className="small-form" onSubmit={event => { event.preventDefault(); decide('declined', reason); }}>
      <label>Reason to skip <span className="note">optional</span><input value={reason} onChange={event => setReason(event.target.value)} maxLength={500} /></label>
      <div className="button-row"><button className="button" disabled={Boolean(busy || checkSaved)}>Skip idea</button>
        <button type="button" className="button quiet" onClick={() => setSkip(false)}>Cancel</button></div>
    </form>}
    <div className="card-actions">
      <button className="button primary" disabled={Boolean(busy || edit || saving)} onClick={() => decide('approved')}>
        {busy ? 'Checking story…' : checkSaved ? 'Check saved story' : 'Open in Studio'} {busy ? <LoaderCircle size={15} className="spin" /> : <ArrowRight size={15} />}</button>
      <button className="button quiet" disabled={Boolean(busy || edit || checkSaved)} onClick={() => { setTitle(story.idea.title); setAngle(story.idea.angle); setEdit(true); }}>Edit</button>
      <button className="button icon quiet" disabled={Boolean(busy || edit || saving || checkSaved)} aria-label={story.creative.savedForLater ? 'Remove saved idea' : 'Save for later'}
        title={story.creative.savedForLater ? 'Remove saved idea' : 'Save for later'} onClick={toggleSaved}><Bookmark size={16} fill={story.creative.savedForLater ? 'currentColor' : 'none'} /></button>
      <button className="button icon quiet" disabled={Boolean(busy || edit || checkSaved)} aria-label={'Skip ' + story.idea.title} title="Skip idea" onClick={() => setSkip(!skip)}><X size={17} /></button>
    </div>
    <Feedback story={story} onSaved={onEdit} />
  </article>;
}
