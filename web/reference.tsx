import React, { useRef, useState, type FormEvent } from 'react';
import type { CreativeReference } from '../shared/domain.ts';
import { api, message } from './api.ts';

export function CreativeReferenceForm({ endpoint, screenshotEnabled }: { endpoint: string; screenshotEnabled: boolean }) {
  const [entry, setEntry] = useState<CreativeReference | null>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [screenshot, setScreenshot] = useState<File | null>(null);
  const [visualNote, setVisualNote] = useState('');
  const observation = useRef<HTMLTextAreaElement>(null);
  async function inspect() {
    if (!screenshot) return;
    setBusy(true); setError(''); setVisualNote('');
    try {
      const result = await api<{ observation: string }>(endpoint + '/screenshot', { method: 'POST', body: screenshot });
      setVisualNote(result.observation);
    } catch (error) { setError(message(error)); } finally { setBusy(false); }
  }
  async function load() {
    setError(''); setBusy(true);
    try { setEntry(await api<CreativeReference | null>(endpoint)); }
    catch (error) { setError(message(error)); } finally { setBusy(false); }
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(''); setNotice('');
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    try {
      const updated = await api<CreativeReference>(endpoint, { method: 'PUT',
        body: { ...fields, active: fields.active === 'on', revision: entry?.revision ?? 0 } });
      setEntry(updated); setNotice('Reference saved.');
    } catch (error) { setError(message(error)); } finally { setBusy(false); }
  }
  return <details className="sources sourced-story creative-reference" onToggle={event => {
    if (event.currentTarget.open && entry === undefined && !busy) void load();
  }}>
    <summary>Creative reference {entry?.active && <span>Active · v{entry.revision}</span>}</summary>
    <p className="reference-note">Record an observation from a Muse report, reference post, screenshot or V2 results. You can use its hypothesis in future discovery and caption requests.</p>
    {error && <p className="error" role="alert">{error} <button className="button quiet" type="button" onClick={load}>Reload reference</button></p>}
    {entry === undefined ? <p role="status">{busy ? 'Loading reference…' : ''}</p> : <form key={entry?.revision ?? 0} className="small-form" onSubmit={save}>
      <div className="form-columns"><label>Reference link or report name<input name="source" maxLength={240} required defaultValue={entry?.source} /></label>
        <label>Observation date<input name="observedOn" type="date" required defaultValue={entry?.observedOn} /></label></div>
      <label>Audience or niche<input name="audience" maxLength={180} required defaultValue={entry?.audience} /></label>
      <div className="form-columns"><label>What you observed<textarea ref={observation} name="observation" maxLength={700} rows={3} required defaultValue={entry?.observation} /></label>
        <label>Visible metrics, if any<textarea name="metrics" maxLength={300} rows={3} placeholder="Leave blank when unavailable" defaultValue={entry?.metrics} /></label></div>
      {screenshotEnabled && <details className="sources"><summary>Read a screenshot</summary>
        <label>Screenshot<input type="file" accept="image/jpeg,image/png,image/webp" onChange={event => {
          setScreenshot(event.target.files?.[0] || null); setVisualNote('');
        }} /></label>
        <p>The connected vision provider drafts observations for you to review. Studio keeps the notes you save.</p>
        <button type="button" className="button" disabled={!screenshot || busy} onClick={inspect}>Draft visual notes</button>
        {visualNote && <div className="suggestion"><p>{visualNote}</p><button type="button" className="button" onClick={() => {
          if (!observation.current) return;
          observation.current.value = [observation.current.value, visualNote].filter(Boolean).join('\n\n').slice(0, 700);
          setVisualNote('');
        }}>Add to observations</button></div>}
      </details>}
      <div className="form-columns"><label>Creative hypothesis<textarea name="hypothesis" maxLength={500} rows={3} required defaultValue={entry?.hypothesis} /></label>
        <label>Experiment to try<textarea name="experiment" maxLength={420} rows={3} required defaultValue={entry?.experiment} /></label></div>
      <div className="form-columns"><label>Confidence<select name="confidence" defaultValue={entry?.confidence || 'low'}>
        <option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select></label>
        <label className="reference-opt-in"><input name="active" type="checkbox" defaultChecked={entry?.active} /> Use this hypothesis in creative requests</label></div>
      <button className="button" disabled={busy}>Save reference</button>
    </form>}
    {notice && <p className="reference-note" role="status">{notice}</p>}
  </details>;
}
