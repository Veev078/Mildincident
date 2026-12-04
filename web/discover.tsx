import React, { useState, type FormEvent } from 'react';
import { ArrowDownRight, ArrowRight, BookOpen, Compass, ExternalLink, Sparkles, X, Image, LoaderCircle } from 'lucide-react';
import type { Bootstrap, Story, Workspace } from '../shared/domain.ts';
import { api, brandPath, message } from './api.ts';

export function Discover({ data, brand, stories, onIdeas, onUpdate, onOpen }: {
  data: Bootstrap; brand: string; stories: Story[];
  onIdeas: (stories: Story[]) => void; onUpdate: (story: Story) => void; onOpen: (id: string) => void;
}) {
  const [presetId, setPreset] = useState(data.presets[0].id);
  const [direction, setDirection] = useState('');
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [decision, setDecision] = useState('');
  const preset = data.presets.find(item => item.id === presetId)!;
  const ideas = stories.filter(story => story.presetId === presetId && story.status === 'candidate');
  const query = brandPath(brand);
  const activeStories = stories.filter(story => story.status === 'approved').slice(0, 4);

  async function discover(event: FormEvent) {
    event.preventDefault();
    setWorking(true); setError(''); setNotice('');
    try {
      const results = await api<Story[]>(query + '/discover', { method: 'POST', body: { presetId, direction } });
      onIdeas(results);
      setNotice(results.length ? results.length + (results.length === 1 ? ' idea added.' : ' ideas added.') : 'No new ideas for this brief. Try a more specific direction.');
    } catch (error) { setError(message(error)); } finally { setWorking(false); }
  }
  async function decide(story: Story, next: 'approved' | 'declined') {
    setDecision(story.id); setError('');
    try {
      const response = await api<Workspace>(query + '/stories/' + story.id + '/decision', { method: 'POST', body: { revision: story.revision, decision: next } });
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
      const story = await api<Story>(query + '/sourced-story', { method: 'POST', body: { ...fields, presetId, direction } });
      onIdeas([story]);
      setNotice('Your sourced story is ready to select.');
      form.reset();
    } catch (error) { setError(message(error)); } finally { setWorking(false); }
  }

  return <main className="page discover-page" id="main-content">
    <section className="discover-hero">
      <div className="hero-text"><span className="eyebrow"><Compass size={15} /> Story discovery</span>
        <h1>Find a story<br />worth <em>seeing.</em></h1>
        <p>Explore cultural stories with a point of view, reliable sources and an original photo trail.</p>
      </div>
      <form className="brief" onSubmit={discover}>
        <div className="brief-heading"><h2>Research brief</h2><ArrowDownRight size={23} aria-hidden="true" /></div>
        <fieldset disabled={working}><legend>Editorial preset</legend><div className="presets">
          {data.presets.map(item => <button key={item.id} type="button" className={'preset ' + (presetId === item.id ? 'selected' : '')}
            aria-pressed={presetId === item.id} onClick={() => { setPreset(item.id); setError(''); setNotice(''); }}>{item.name}</button>)}
        </div></fieldset>
        <label htmlFor="direction">Custom direction <span>optional</span></label>
        <textarea id="direction" placeholder="A place, an era, a scene…" value={direction} maxLength={500} onChange={event => setDirection(event.target.value)} rows={2} />
        <button className="button primary" disabled={working}>{working ? <LoaderCircle size={16} className="spin" /> : <Sparkles size={16} />}
          {working ? 'Researching stories' : ideas.length ? 'Generate more ideas' : 'Find stories'} <ArrowRight size={17} className="trailing" /></button>
      </form>
    </section>
    {error && <div className="error" role="alert">{error}</div>}
    {!data.providers.research && !error && <div className="inline-note" role="status">AI discovery needs an OpenAI connection. You can start with an original source below.</div>}
    {notice && <div className="inline-note" role="status">{notice}</div>}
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
    <section className="discover-results" aria-labelledby="ideas-heading">
      <div className="section-line"><div><h2 id="ideas-heading">Story ideas</h2><span>{preset.name}</span></div>{ideas.length > 0 && <span className="eyebrow">{ideas.length} {ideas.length === 1 ? 'idea' : 'ideas'}</span>}</div>
      {ideas.length === 0 ? <div className="empty discover-empty"><BookOpen size={23} /><div><h3>{working ? 'Checking sources and original photo leads' : 'Your brief is ready'}</h3><p>{working ? 'Ideas appear as soon as this research run finishes.' : 'Find stories to start a new editorial selection.'}</p></div></div>
        : <div className="idea-grid">{ideas.map(story => <IdeaCard key={story.id} story={story} brandPath={query} onEdit={onUpdate} busy={decision === story.id} decide={next => decide(story, next)} />)}</div>}
    </section>
    {activeStories.length > 0 && <section className="discover-results"><div className="section-line"><div><h2>In Studio</h2></div></div>
      <div className="studio-links">{activeStories.map(story => <button key={story.id} className="button" onClick={() => onOpen(story.id)}>{story.idea.title} <ArrowRight size={15} /></button>)}</div>
    </section>}
  </main>;
}

function IdeaCard({ story, brandPath, busy, decide, onEdit }: {
  story: Story; brandPath: string; busy: boolean; decide: (next: 'approved' | 'declined') => void; onEdit: (story: Story) => void;
}) {
  const [edit, setEdit] = useState(false);
  const [title, setTitle] = useState(story.idea.title);
  const [angle, setAngle] = useState(story.idea.angle);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  async function save(event: FormEvent) {
    event.preventDefault(); setSaving(true); setError('');
    try {
      const result = await api<Workspace>(brandPath + '/stories/' + story.id, { method: 'PATCH', body: { revision: story.revision, title, angle } });
      onEdit(result.story); setEdit(false);
    } catch (error) { setError(message(error)); } finally { setSaving(false); }
  }
  return <article className="idea-card">
    <div className="idea-meta"><span className="eyebrow">{story.idea.date}</span><span>{story.idea.place}</span></div>
    {edit ? <form className="small-form" onSubmit={save}>
      <label>Headline<input value={title} onChange={event => setTitle(event.target.value)} maxLength={170} required /></label>
      <label>Angle<textarea value={angle} onChange={event => setAngle(event.target.value)} maxLength={1100} rows={4} required /></label>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="button-row"><button className="button primary" disabled={saving}>Save idea</button><button className="button" type="button" onClick={() => setEdit(false)}>Cancel</button></div>
    </form> : <><h3>{story.idea.title}</h3><p>{story.idea.angle}</p></>}
    <div className="visual-lead"><Image size={16} /><div><strong>{story.idea.visuals.strength === 'strong' ? 'Strong photo leads' : story.idea.visuals.strength === 'promising' ? 'Promising photo leads' : 'Limited photo leads'}</strong>
      <p>{story.idea.visuals.note}</p></div></div>
    <details className="sources"><summary>Research sources <span>{story.idea.sources.length}</span></summary>
      {story.idea.sources.map(source => <p key={source.url}><a href={source.url} target="_blank" rel="noreferrer">{source.title} <ExternalLink size={12} /></a><span>{source.evidence}</span></p>)}
      {story.idea.visuals.leads.map(lead => <p key={lead.url}><a href={lead.url} target="_blank" rel="noreferrer">Original photo lead <ExternalLink size={12} /></a><span>{lead.note}</span></p>)}
    </details>
    <div className="card-actions">
      <button className="button primary" disabled={busy || edit} onClick={() => decide('approved')}>Open in Studio <ArrowRight size={15} /></button>
      <button className="button quiet" disabled={busy || edit} onClick={() => setEdit(true)}>Edit</button>
      <button className="button icon quiet" disabled={busy || edit} aria-label={'Decline ' + story.idea.title} title="Decline idea" onClick={() => decide('declined')}><X size={17} /></button>
    </div>
  </article>;
}
