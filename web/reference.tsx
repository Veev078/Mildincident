import React, { useState, type FormEvent } from 'react';
import type { Preset } from '../shared/domain.ts';
import type { ReferenceDraft, ReferenceEntry } from '../shared/intake.ts';
import type { OperationCost } from '../shared/api-usage.ts';
import { UsageFeedback } from './usage.tsx';
import { api, message } from './api.ts';
import { IntakeMaterial, requestDraft } from './intake-material.tsx';
import { TasteEditor } from './taste.tsx';

export function CreativeReferenceForm({ endpoint, preset, screenshotEnabled }: {
  endpoint: string; preset: Preset; screenshotEnabled: boolean;
}) {
  const [entries, setEntries] = useState<ReferenceEntry[]>();
  const [draft, setDraft] = useState<ReferenceDraft>();
  const [busy, setBusy] = useState(false);
  const [usage, setUsage] = useState<OperationCost | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);
  const entriesPath = endpoint + '/entries';
  async function load() {
    setError('');
    try { setEntries(await api<ReferenceEntry[]>(entriesPath)); }
    catch (problem) { setError(message(problem)); }
  }
  function saved(entry: ReferenceEntry) {
    setEntries(previous => [entry, ...(previous || []).filter(item => item.id !== entry.id)]);
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft) return;
    setBusy(true); setError(''); setNotice('');
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    try {
      const entry = await api<ReferenceEntry>(entriesPath, { method: 'POST', body: {
        ...draft, ...fields, observedOn: fields.observedOn || null,
        active: fields.active === 'on', presetId: fields.presetId || null,
      } });
      saved(entry); setDraft(undefined); setVersion(current => current + 1);
      setNotice(entry.active ? 'Reference saved and applied.' : 'Reference saved.');
    } catch (problem) { setError(message(problem)); }
    finally { setBusy(false); }
  }
  async function apply(entry: ReferenceEntry) {
    setBusy(true); setError(''); setNotice('');
    try {
      saved(await api<ReferenceEntry>(entriesPath + '/' + entry.id, { method: 'PATCH', body: { revision: entry.revision, active: !entry.active } }));
      setNotice(entry.active ? 'Reference paused.' : 'Reference applied.');
    } catch (problem) { setError(message(problem)); }
    finally { setBusy(false); }
  }
  const applicable = entries?.filter(entry => !entry.presetId || entry.presetId === preset.id);
  const applied = applicable?.filter(entry => entry.active).length || 0;
  return <details className="sources sourced-story creative-reference" onToggle={event => {
    if (event.currentTarget.open && entries === undefined) void load();
  }}>
    <summary>Creative reference {applied > 0 && <span>{applied} active</span>}</summary>
    <div hidden={Boolean(draft)}>
      <IntakeMaterial key={version} label="Reference link or note" placeholder="Paste a post link or a creative observation."
        directionLabel="What you like" action="Draft creative guidance" screenshotEnabled={screenshotEnabled} busy={busy}
        onDraft={async material => {
          setBusy(true); setError(''); setNotice('');
          try { setDraft(await requestDraft<ReferenceDraft>(endpoint, material, { presetId: preset.id }, setUsage)); }
          finally { setBusy(false); }
        }} />
      <button className="button quiet" type="button" disabled={busy} onClick={() => {
        setError(''); setNotice(''); setDraft({ source: 'Editor note', audience: preset.audience, basis: 'editor note',
          observedOn: null, observation: '', hypothesis: '', experiment: '', metrics: '', confidence: 'low' });
      }}>Enter guidance manually</button>
    </div>
    {usage && <p className="usage-feedback" role="status"><UsageFeedback cost={usage} /></p>}
    {draft && <form className="small-form" onSubmit={save}>
      <label>Creative hypothesis<textarea name="hypothesis" rows={2} maxLength={500} defaultValue={draft.hypothesis} required /></label>
      <div className="form-columns"><label>Scope<select name="presetId" defaultValue={preset.id}>
        <option value={preset.id}>{preset.name}</option><option value="">Entire brand</option></select></label>
      <label className="reference-opt-in"><input name="active" type="checkbox" /> Apply to future ideas and captions</label></div>
      <details className="sources" open={!draft.observation || undefined}><summary>Observation, experiment and evidence</summary>
        <label>Observation<textarea name="observation" rows={2} maxLength={700} defaultValue={draft.observation} required /></label>
        <label>Experiment to try<textarea name="experiment" rows={2} maxLength={420} defaultValue={draft.experiment} required /></label>
        <label>Reference link or report name<input name="source" maxLength={240} defaultValue={draft.source} required /></label>
        <div className="form-columns"><label>Observation date<input name="observedOn" type="date" defaultValue={draft.observedOn || ''} /></label>
          <label>Audience or niche<input name="audience" maxLength={180} defaultValue={draft.audience} required /></label></div>
        <div className="form-columns"><label>Documented metrics<textarea name="metrics" rows={2} maxLength={300} defaultValue={draft.metrics} /></label>
          <label>Confidence<select name="confidence" defaultValue={draft.confidence}>
            <option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select></label></div>
      </details>
      <div className="button-row"><button className="button" disabled={busy}>Save reference</button>
        <button type="button" className="button quiet" onClick={() => { setDraft(undefined); setError(''); }} disabled={busy}>Back to reference</button></div>
    </form>}
    {error && <p className="error" role="alert">{error} <button className="button quiet" type="button" onClick={load}>Reload references</button></p>}
    {notice && <p className="reference-note" role="status">{notice}</p>}
    <TasteEditor endpoint={endpoint.replace(/\/creative-reference$/, '/taste')} preset={preset} />
    {applicable?.length ? <details className="sources">
      <summary>Saved for this preset and brand ({applicable.length})</summary>
      {applicable.map(entry => <details className="sources" key={entry.id}>
        <summary>{entry.source} · {entry.presetId ? preset.name : 'Entire brand'} · {entry.active ? 'Applied' : 'Saved'}</summary>
        <p>{entry.observation}</p><p className="reference-note">{entry.hypothesis}</p><p className="reference-note">{entry.experiment}</p>
        {entry.metrics && <p className="reference-note">Documented metrics · {entry.metrics}</p>}
        <button className="button quiet" disabled={busy} onClick={() => apply(entry)}>{entry.active ? 'Pause reference' : 'Apply reference'}</button>
      </details>)}
    </details> : null}
  </details>;
}
