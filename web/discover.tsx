import React, { useEffect, useState, type FormEvent } from 'react';
import { ArrowRight, BookOpen, Bookmark, Compass, Copy, ExternalLink, Sparkles, X, Image, LoaderCircle, Plus, SlidersHorizontal } from 'lucide-react';
import { contentLanguages, storyFormats, type Bootstrap, type Idea, type Preset, type StoryFormat, type Story, type Workspace } from '../shared/domain.ts';
import { api, brandPath, message } from './api.ts';
import { CreativeReferenceForm } from './reference.tsx';
import { PresetEditor } from './presets.tsx';

type Brief = { language?: Preset['language']; direction?: string; format?: StoryFormat };
const readBriefs = (brand: string): Record<string, Brief> => {
  try { return JSON.parse(sessionStorage.getItem('mi-briefs:' + brand) || '{}'); } catch { return {}; }
};
const photoLabels: Record<NonNullable<Idea['visuals']['check']>, string> = {
  ready: 'Reusable cover verified', exact: 'Original image found', research: 'Original file needs verification', lead: 'Original lead to check',
  limited: 'Limited photo leads', unavailable: 'Source check unavailable',
};
function pitchFor(idea: Idea) {
  const pitch = idea.commission?.pitch || idea.angle;
  const words = pitch.split(/\s+/);
  return words.length > 65 ? words.slice(0, 65).join(' ') + '…' : pitch;
}

export function Discover({ data, brand, stories, onIdeas, onUpdate, onOpen }: {
  data: Bootstrap; brand: string; stories: Story[];
  onIdeas: (stories: Story[]) => void; onUpdate: (story: Story) => void; onOpen: (id: string) => void;
}) {
  const [presetId, setPreset] = useState(() => localStorage.getItem('mi-discover-preset:' + brand) || data.presets[0].id);
  const [presets, setPresets] = useState(data.presets);
  const [editor, setEditor] = useState<'new' | Preset | null>(null);
  const [briefs, setBriefs] = useState(() => readBriefs(brand));
  const [savedOnly, setSavedOnly] = useState(false);
  const [limit, setLimit] = useState(9);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [decision, setDecision] = useState('');
  const preset = presets.find(item => item.id === presetId) || presets[0];
  const candidates = stories.filter(story => story.presetId === preset.id && story.status === 'candidate');
  const { language, direction = '', format } = briefs[preset.id] || {};
  const batches = new Map<string, Story[]>();
  for (const story of [...candidates].sort((a, b) => b.createdAt.localeCompare(a.createdAt))) {
    const key = story.idea.batch || story.id;
    const batch = batches.get(key) || [];
    batch.push(story);
    batches.set(key, batch);
  }
  const ideas = [...batches.values()].flatMap(batch => batch.sort((a, b) => (a.idea.batchRank ?? 0) - (b.idea.batchRank ?? 0)))
    .filter(story => !savedOnly || story.creative.savedForLater);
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

  function pick(preset: Preset) { localStorage.setItem('mi-discover-preset:' + brand, preset.id); setPreset(preset.id); setSavedOnly(false); setLimit(9); setError(''); setNotice(''); }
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

  async function discover(event: FormEvent) {
    event.preventDefault();
    setWorking(true); setError(''); setNotice('');
    try {
      const results = await api<Story[]>(query + '/discover', { method: 'POST', body: { presetId: preset.id, direction, language: language || preset.language, ...(format ? { format } : {}) } });
      onIdeas(results);
      if (results.length) { setSavedOnly(false); setLimit(9); }
      setNotice(results.length ? results.length + (results.length === 1 ? ' idea added.' : ' ideas added.') : 'No new ideas for this brief. Try a more specific direction.');
    } catch (error) { setError(message(error)); } finally { setWorking(false); }
  }
  async function decide(story: Story, next: 'approved' | 'declined', reason?: string) {
    setDecision(story.id); setError('');
    try {
      const response = await api<Workspace>(query + '/stories/' + story.id + '/decision', {
        method: 'POST', body: { revision: story.revision, decision: next, ...(reason ? { reason } : {}) },
      });
      onUpdate(response.story);
      if (next === 'approved') onOpen(story.id);
    } catch (error) { setError(message(error)); } finally { setDecision(''); }
  }
  async function startFromSource(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = Object.fromEntries(new FormData(form));
    if (!fields.photoSource) delete fields.photoSource;
    setWorking(true); setError(''); setNotice('');
    try {
      const story = await api<Story>(query + '/sourced-story', { method: 'POST', body: { ...fields, presetId: preset.id, direction, language: language || preset.language } });
      onIdeas([story]);
      setNotice('Your sourced story is ready to select.');
      form.reset();
    } catch (error) { setError(message(error)); } finally { setWorking(false); }
  }

  return <main className="page discover-page" id="main-content">
    <section className="discover-hero">
      <div className="hero-text"><h1><Compass size={20} /> Discover<em>.</em></h1></div>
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
        <div className="brief-language"><label>Writing language
          <select aria-label="Writing language" value={language || preset.language} disabled={working} onChange={event => changeBrief({ language: event.target.value as Preset['language'] })}>
            {Object.entries(contentLanguages).map(([code, label]) => <option key={code} value={code}>{label}</option>)}
          </select></label>
          <label>Story format<select value={format || ''} disabled={working} onChange={event => changeBrief({ format: event.target.value as StoryFormat || undefined })}>
            <option value="">Automatic</option>{Object.entries(storyFormats).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select></label>
          <p className="note">Research in {preset.researchLanguages.map(code => contentLanguages[code]).join(', ') || 'languages appropriate to the subject'}</p>
        </div>
        <label htmlFor="direction">Custom direction <span>optional</span></label>
        <textarea id="direction" placeholder="A place, an era, a scene…" value={direction} maxLength={500} onChange={event => changeBrief({ direction: event.target.value })} rows={1} />
        <button className="button primary" disabled={working}>{working ? <LoaderCircle size={16} className="spin" /> : <Sparkles size={16} />}
          {working ? 'Researching stories' : ideas.length ? 'Generate more ideas' : 'Find stories'} <ArrowRight size={17} className="trailing" /></button>
      </form>
    </section>
    {editor && <PresetEditor key={editor === 'new' ? 'new' : editor.id} endpoint={presetsEndpoint} preset={editor === 'new' ? undefined : editor}
      close={() => setEditor(null)} saved={savedPreset} />}
    {error && <div className="error" role="alert">{error}</div>}
    {!data.providers.research && !error && <div className="inline-note" role="status">AI discovery needs an OpenAI connection. You can start with an original source below.</div>}
    <section className="discover-results" aria-labelledby="ideas-heading">
      <div className="section-line"><div><h2 id="ideas-heading">Story ideas</h2><span>{preset.name}</span>{notice && <span role="status">{notice}</span>}</div>
        {candidates.some(story => story.creative.savedForLater) && <button className="button quiet" aria-pressed={savedOnly} onClick={() => setSavedOnly(!savedOnly)}><Bookmark size={14} /> {savedOnly ? 'Show all ideas' : 'Saved for later'}</button>}</div>
      {ideas.length === 0 ? <div className="empty discover-empty"><BookOpen size={23} /><div><h3>{working ? 'Researching and reviewing pitches' : 'Your brief is ready'}</h3><p>{working ? 'Ideas appear as soon as this research run finishes.' : 'Find stories to start a new editorial selection.'}</p></div></div>
        : <div className="idea-grid">{ideas.slice(0, limit).map(story => <IdeaCard key={story.id} story={story} brandPath={query} onEdit={onUpdate} busy={decision === story.id} decide={(next, reason) => decide(story, next, reason)} />)}</div>}
      {ideas.length > limit && <button className="button quiet more-ideas" onClick={() => setLimit(limit + 9)}>Show earlier ideas ({ideas.length - limit})</button>}
    </section>
    <details className="sources sourced-story">
      <summary>Start from a source</summary>
      <form className="small-form" onSubmit={startFromSource}>
        <div className="form-columns"><label>Headline<input name="title" maxLength={170} required /></label>
          <label>Exact subject<input name="subject" maxLength={180} required /></label></div>
        <div className="form-columns"><label>Date or era<input name="date" maxLength={100} required /></label>
          <label>Location<input name="place" maxLength={140} required /></label></div>
        <div className="form-columns"><label>Subject type<select name="kind" defaultValue="event">
          <option value="event">Event</option><option value="artwork">Artwork</option><option value="person">Person</option>
          <option value="collection">Collection</option><option value="place">Place</option><option value="object">Object</option>
        </select></label><label>Source name<input name="sourceTitle" maxLength={220} required /></label></div>
        <div className="form-columns"><label>Source URL<input name="source" type="url" required /></label>
          <label>Original photo lead <span className="note">optional</span><input name="photoSource" type="url" /></label></div>
        <div className="form-columns"><label>What the source establishes<textarea name="evidence" maxLength={1600} rows={3} required /></label>
          <label>Editorial angle<textarea name="angle" maxLength={1100} rows={3} required /></label></div>
        <button className="button" disabled={working}>Add sourced story <ArrowRight size={15} /></button>
      </form>
    </details>
    <CreativeReferenceForm endpoint={query + '/creative-reference'} screenshotEnabled={data.providers.vision && !data.fixture} />
    {activeStories.length > 0 && <section className="discover-results"><div className="section-line"><div><h2>In Studio</h2></div></div>
      <div className="studio-links">{activeStories.map(story => <button key={story.id} className="button" onClick={() => onOpen(story.id)}>{story.idea.title} <ArrowRight size={15} /></button>)}</div>
    </section>}
  </main>;
}

function IdeaCard({ story, brandPath, busy, decide, onEdit }: {
  story: Story; brandPath: string; busy: boolean; decide: (next: 'approved' | 'declined', reason?: string) => void; onEdit: (story: Story) => void;
}) {
  const [edit, setEdit] = useState(false);
  const [title, setTitle] = useState(story.idea.title);
  const [angle, setAngle] = useState(story.idea.angle);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [skip, setSkip] = useState(false);
  const [reason, setReason] = useState('');
  async function toggleSaved() {
    setSaving(true); setError('');
    try {
      const result = await api<Workspace>(brandPath + '/stories/' + story.id, { method: 'PATCH',
        body: { revision: story.revision, savedForLater: !story.creative.savedForLater } });
      onEdit(result.story);
    } catch (error) { setError(message(error)); } finally { setSaving(false); }
  }
  async function save(event: FormEvent) {
    event.preventDefault(); setSaving(true); setError('');
    try {
      const result = await api<Workspace>(brandPath + '/stories/' + story.id, { method: 'PATCH', body: { revision: story.revision, title, angle } });
      onEdit(result.story); setEdit(false);
    } catch (error) { setError(message(error)); } finally { setSaving(false); }
  }
  return <article className="idea-card">
    {story.idea.visuals.hasPreview && <img className="idea-cover" loading="lazy" src={'/api' + brandPath + '/stories/' + story.id + '/cover'}
      alt={story.idea.visuals.previewAlt || story.idea.subject} />}
    <div className="idea-meta"><span className="eyebrow">{story.idea.commission ? storyFormats[story.idea.commission.format] : story.idea.date}</span><span>{story.idea.place}</span></div>
    {edit ? <form className="small-form" onSubmit={save}>
      <label>Headline<input value={title} onChange={event => setTitle(event.target.value)} maxLength={170} required /></label>
      <label>Angle<textarea value={angle} onChange={event => setAngle(event.target.value)} maxLength={1100} rows={4} required /></label>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="button-row"><button className="button primary" disabled={saving}>Save idea</button><button className="button" type="button" onClick={() => setEdit(false)}>Cancel</button></div>
    </form> : <><h3>{story.idea.title}</h3><p>{pitchFor(story.idea)}</p></>}
    <div className="visual-lead"><Image size={15} /><strong>{story.idea.visuals.check ? photoLabels[story.idea.visuals.check]
      : story.idea.visuals.strength === 'limited' ? 'Limited photo leads' : 'Photo leads to check'}</strong></div>
    <details className="sources"><summary>Research sources <span>{story.idea.sources.length}</span></summary>
      <p><span>{story.idea.date} · {story.idea.place}</span></p>
      {story.idea.detail && <p>{story.idea.detail}</p>}
      {story.idea.angle !== pitchFor(story.idea) && <p>{story.idea.angle}</p>}
      {story.idea.why && <p>{story.idea.why}</p>}
      {story.idea.commission?.cover && <p><strong>Cover concept</strong><span>{story.idea.commission.cover}</span></p>}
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
    {skip && <form className="small-form" onSubmit={event => { event.preventDefault(); decide('declined', reason); }}>
      <label>Reason to skip <span className="note">optional</span><input value={reason} onChange={event => setReason(event.target.value)} maxLength={500} /></label>
      <div className="button-row"><button className="button" disabled={busy}>Skip idea</button>
        <button type="button" className="button quiet" onClick={() => setSkip(false)}>Cancel</button></div>
    </form>}
    <div className="card-actions">
      <button className="button primary" disabled={busy || edit} onClick={() => decide('approved')}>Open in Studio <ArrowRight size={15} /></button>
      <button className="button quiet" disabled={busy || edit} onClick={() => setEdit(true)}>Edit</button>
      <button className="button icon quiet" disabled={busy || edit || saving} aria-label={story.creative.savedForLater ? 'Remove saved idea' : 'Save for later'}
        title={story.creative.savedForLater ? 'Remove saved idea' : 'Save for later'} onClick={toggleSaved}><Bookmark size={16} fill={story.creative.savedForLater ? 'currentColor' : 'none'} /></button>
      <button className="button icon quiet" disabled={busy || edit} aria-label={'Skip ' + story.idea.title} title="Skip idea" onClick={() => setSkip(!skip)}><X size={17} /></button>
    </div>
  </article>;
}
