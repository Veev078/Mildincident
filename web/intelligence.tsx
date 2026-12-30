import React, { useEffect, useState, type FormEvent } from 'react';
import { BookOpen, Plus } from 'lucide-react';
import { contentLanguages, type Bootstrap, type Preset } from '../shared/domain.ts';
import { knowledgeUses, type KnowledgeEntry, type KnowledgeInput } from '../shared/knowledge.ts';
import { globalPublication, publicationDefaults, type PublicationProfile, type PublicationSettings } from '../shared/publications.ts';
import { CreativeReferenceForm } from './reference.tsx';
import { api, brandPath, message } from './api.ts';

type Publication = Bootstrap['brands'][number];

export function Intelligence({ publication, vision, buffer, updated, created, bound }: {
  publication: Publication; vision: boolean; buffer: boolean; bound: (handle: string) => void;
  updated: (value: PublicationSettings) => void; created: (value: Publication) => void;
}) {
  const [presets, setPresets] = useState<Preset[]>([]);
  const [presetId, setPreset] = useState('');
  const [notes, setNotes] = useState<KnowledgeEntry[]>([]);
  const [error, setError] = useState('');
  const route = brandPath(publication.id);
  const preset = presets.find(item => item.id === presetId) || presets[0];
  useEffect(() => {
    const controller = new AbortController();
    api<Preset[]>(route + '/presets', { signal: controller.signal }).then(setPresets)
      .catch(error => { if (!controller.signal.aborted) setError(message(error)); });
    return () => controller.abort();
  }, [route]);
  const notePath = route + '/knowledge' + (preset ? '?' + new URLSearchParams({ presetId: preset.id }) : '');
  useEffect(() => {
    const controller = new AbortController();
    api<KnowledgeEntry[]>(notePath, { signal: controller.signal }).then(setNotes)
      .catch(error => { if (!controller.signal.aborted) setError(message(error)); });
    return () => controller.abort();
  }, [notePath]);
  const [editing, setEditing] = useState<'profile' | 'new'>();
  const [adding, setAdding] = useState(false);
  const [filter, setFilter] = useState('all');
  const [busy, setBusy] = useState(false);
  async function addNote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setError('');
    const fields = new FormData(event.currentTarget);
    const { scope, ...entry } = Object.fromEntries(fields) as Record<string, string>;
    try {
      const result = await api<KnowledgeEntry>(route + '/knowledge', { method: 'POST', body: { scope, presetId: preset?.id,
        entry: { ...entry, uses: fields.getAll('uses'), tags: (entry.tags || '').split(',').map(tag => tag.trim()).filter(Boolean) } } });
      setNotes(current => [result, ...current]);
      setFilter('all'); setAdding(false);
    } catch (problem) { setError(message(problem)); } finally { setBusy(false); }
  }
  async function bind(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setError('');
    try {
      const result = await api<{ draftTarget: string }>(route + '/publication/destination', {
        method: 'POST', body: Object.fromEntries(new FormData(event.currentTarget)),
      });
      bound(result.draftTarget);
    } catch (problem) { setError(message(problem)); } finally { setBusy(false); }
  }
  const scopeLabel = (scope: string) => scope === 'universal' ? 'Universal' : scope.startsWith('preset/') ? 'Preset' : publication.name;
  const matching = notes.filter(item => filter === 'all' || item.uses.includes(filter as KnowledgeInput['uses'][number]));
  return <main className="page secondary-page intelligence-page" id="main-content">
    <div className="page-heading"><div><p className="eyebrow">{publication.name}</p><h1>Intelligence<span>.</span></h1><p className="section-guide">Set the editorial voice and save references for this publication.</p></div>
      <button className="button" onClick={() => setEditing('new')}><Plus size={16} /> New publication</button></div>
    <div className="intelligence-grid">
      <section className="intelligence-panel">
        <div className="section-line"><h2>Publication</h2><button className="button quiet" onClick={() => setEditing('profile')}>Edit settings</button></div>
        <p>{publication.settings?.identity}</p>
        <dl className="publication-facts">
          <dt>Writing</dt><dd>{contentLanguages[publication.settings?.language || 'en']}</dd>
          <dt>Research</dt><dd>{(publication.settings?.researchLanguages || ['en']).map(language => contentLanguages[language]).join(', ')}</dd>
          <dt>Destination</dt><dd>{publication.draftTarget ? '@' + publication.draftTarget.replace(/^@/, '') : 'No publishing destination'}</dd>
        </dl>
        {buffer && publication.id !== globalPublication && !publication.draftTarget && <details className="sources">
          <summary>Set a Buffer destination</summary>
          <form className="small-form" onSubmit={bind}>
            <p className="note">Choose an Instagram channel already connected to Buffer. Studio verifies it before binding it to this publication.</p>
            <label>Organization ID<input name="organizationId" required maxLength={100} /></label>
            <label>Channel ID<input name="channelId" required maxLength={100} /></label>
            <label>Instagram handle<input name="handle" required maxLength={100} /></label>
            <button className="button" disabled={busy}>Verify and bind channel</button>
          </form>
        </details>}
        {!!presets.length && <label>Research preset<select value={preset?.id || ''} onChange={event => setPreset(event.target.value)}>
          {presets.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
        {preset && <CreativeReferenceForm key={preset.id} endpoint={route + '/creative-reference'} preset={preset} screenshotEnabled={vision} />}
      </section>
      <section className="intelligence-panel">
        <div className="section-line"><h2><BookOpen size={18} /> Field notes</h2><button className="button quiet" onClick={() => setAdding(!adding)}><Plus size={15} /> Add note</button></div>
        <label>Used for<select value={filter} onChange={event => setFilter(event.target.value)}>
          <option value="all">All editorial work</option>{knowledgeUses.map(use => <option key={use}>{use}</option>)}</select></label>
        {error && <p className="error" role="alert">{error}</p>}
        {adding && <form className="small-form" onSubmit={addNote}>
          <label>Title<input name="title" maxLength={100} required /></label>
          <label>Note<textarea name="note" maxLength={720} required /></label>
          <div className="form-columns">
            <label>Scope<select name="scope" defaultValue="publication"><option value="publication">This publication</option><option value="preset" disabled={!preset}>This preset</option><option value="universal">All publications</option></select></label>
            <label>Kind<select name="kind">{['mechanism', 'evidence', 'example', 'source', 'experiment', 'language'].map(kind => <option key={kind}>{kind}</option>)}</select></label>
            <label>Basis<select name="basis">{['editorial guidance', 'documented evidence', 'hypothesis'].map(basis => <option key={basis}>{basis}</option>)}</select></label>
            <label>Confidence<select name="confidence" defaultValue="medium"><option>low</option><option>medium</option><option>high</option></select></label>
          </div>
          <label>Source or provenance<input name="provenance" maxLength={220} required /></label>
          <label>Limitations<input name="limitations" maxLength={300} /></label>
          <label>Tags, separated by commas<input name="tags" maxLength={300} /></label>
          <fieldset><legend>Apply to</legend><div className="button-row">{knowledgeUses.map(use =>
            <label key={use} className="reference-opt-in"><input type="checkbox" name="uses" value={use} defaultChecked={use === 'discovery'} />{use}</label>)}</div></fieldset>
          <button className="button primary" disabled={busy}>Save note</button>
        </form>}
        {matching.map(entry => <details className="sources field-note" key={entry.scope + entry.id}>
          <summary>{entry.title} <span>{scopeLabel(entry.scope)}</span></summary>
          <p>{entry.note}</p><p className="note">{entry.basis} · {entry.confidence} confidence · {entry.provenance}</p>
          {entry.limitations && <p className="note">{entry.limitations}</p>}
        </details>)}
        {!matching.length && <p className="note">No notes for this view.</p>}
      </section>
    </div>
    {editing && <PublicationEditor key={editing} initial={editing === 'profile' ? publication.settings : undefined}
      lockedName={editing === 'profile' && publication.id === globalPublication} endpoint={route + '/publication'} close={() => setEditing(undefined)} saved={value => {
        if ('id' in value) created(value); else updated(value);
        setEditing(undefined);
      }} />}
  </main>;
}

function PublicationEditor({ initial, endpoint, close, saved, lockedName }: {
  initial?: PublicationSettings; endpoint: string; lockedName: boolean; close: () => void; saved: (value: PublicationSettings | Publication) => void;
}) {
  const [form, setForm] = useState<PublicationProfile>(initial || publicationDefaults('', ''));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = <K extends keyof PublicationProfile>(key: K, value: PublicationProfile[K]) => setForm(prior => ({ ...prior, [key]: value }));
  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError('');
    const { revision: _revision, ...profile } = form as PublicationSettings;
    try {
      saved(initial ? await api<PublicationSettings>(endpoint, { method: 'PUT', body: { revision: initial.revision, profile } })
        : await api<Publication>('/publications', { method: 'POST', body: profile }));
    } catch (problem) { setError(message(problem)); } finally { setBusy(false); }
  }
  return <section className="intelligence-panel publication-editor" aria-label={initial ? 'Publication settings' : 'New publication'}>
    <h2>{initial ? 'Publication settings' : 'New publication'}</h2>
    <form className="small-form" onSubmit={submit}>
      <label>Workspace name<input required readOnly={lockedName} value={form.name} maxLength={70} onChange={e => set('name', e.target.value)} /></label>
      <p className="note">Defaults apply when you create a preset.</p>
      <div className="form-columns">
        <label>Writing language<select value={form.language} onChange={e => set('language', e.target.value as PublicationProfile['language'])}>
          {Object.entries(contentLanguages).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <label>Primary research language<select value={form.researchLanguages[0]} onChange={e => {
          const language = e.target.value as PublicationProfile['language'];
          set('researchLanguages', [...new Set([language, ...form.researchLanguages])].slice(0, 4));
        }}>{Object.entries(contentLanguages).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      </div>
      <label>Audience<textarea value={form.audience} maxLength={360} onChange={e => set('audience', e.target.value)} /></label>
      <label>Editorial identity<textarea value={form.identity} maxLength={500} onChange={e => set('identity', e.target.value)} /></label>
      <label>Music direction<input value={form.music} maxLength={420} onChange={e => set('music', e.target.value)} /></label>
      <div className="form-columns">
        <label>Workspace accent<select value={form.accent} onChange={e => set('accent', e.target.value as PublicationProfile['accent'])}>{['oxblood', 'copper', 'olive', 'indigo'].map(value => <option key={value}>{value}</option>)}</select></label>
        <label>Slide contrast<select value={form.slideContrast} onChange={e => set('slideContrast', e.target.value as PublicationProfile['slideContrast'])}><option>paper</option><option>ink</option></select></label>
        <label>Slide alignment<select value={form.slideAlignment} onChange={e => set('slideAlignment', e.target.value as PublicationProfile['slideAlignment'])}><option>left</option><option>center</option><option>right</option></select></label>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="button-row"><button className="button primary" disabled={busy}>{initial ? 'Save settings' : 'Create publication'}</button><button type="button" className="button quiet" disabled={busy} onClick={close}>Cancel</button></div>
    </form>
  </section>;
}
