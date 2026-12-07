import React, { useState } from 'react';
import type { Preset } from '../shared/domain.ts';
import type { TasteDirections, TasteRevision, TasteSignals } from '../shared/taste.ts';
import type { OperationCost } from '../shared/api-usage.ts';
import { UsageFeedback } from './usage.tsx';
import { api, message } from './api.ts';

type Profile = { profile: TasteRevision; history: TasteRevision[]; signals: TasteSignals };
const fields: Record<keyof TasteDirections, string> = { commissioning: 'Story taste', writing: 'Voice and captions', photography: 'Photography', music: 'Music' };

export function TasteEditor({ endpoint, preset }: { endpoint: string; preset: Preset }) {
  const [scope, selectScope] = useState('preset');
  const [loaded, setLoaded] = useState<Profile>();
  const [edit, setEdit] = useState<TasteRevision>();
  const [busy, setBusy] = useState(false);
  const [usage, setUsage] = useState<OperationCost | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const path = (segment = '', selected = scope) => endpoint + segment + '?' + new URLSearchParams({ scope: selected, presetId: preset.id });
  async function request(work: () => Promise<void>) {
    setBusy(true); setError(''); setNotice('');
    try { await work(); }
    catch (problem) { setError(message(problem)); }
    finally { setBusy(false); }
  }
  async function load(selected = scope) {
    selectScope(selected); setLoaded(undefined); setEdit(undefined);
    await request(async () => {
      const result = await api<Profile>(path('', selected));
      setLoaded(result); setEdit(result.profile);
    });
  }
  return <details className="sources taste-profile" onToggle={event => {
    if (event.currentTarget.open && !loaded && !busy) void load();
  }}>
    <summary>Creative profile</summary>
    <label>Guidance scope <select value={scope} disabled={busy} onChange={event => void load(event.target.value)}>
      <option value="preset">{preset.name}</option><option value="brand">Brand voice</option><option value="universal">Universal taste across presets</option>
    </select></label>
    {loaded && edit && <div className="small-form">
      <p className="note">{loaded.profile.revision ? 'Revision ' + loaded.profile.revision + (loaded.profile.active ? ' · Applied' : ' · Paused') : 'No saved profile'}
        {' · ' + loaded.signals.references + ' applied references · ' + loaded.signals.likes + ' likes · ' + loaded.signals.passes + ' passes'}</p>
      <button className="button quiet" type="button" disabled={busy} onClick={() => request(async () => {
        const suggested = await api<Omit<TasteRevision, 'savedAt'>>(path('/draft'), { method: 'POST', onUsage: setUsage });
        setEdit({ ...suggested, savedAt: '' }); setNotice('Review the suggested guidance before applying it.');
      })}>Distill saved learning</button>
      <label>Distill a research PDF <input type="file" accept="application/pdf,.pdf" disabled={busy}
        onChange={event => {
          const chosen = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (!chosen) return;
          void request(async () => {
            const file = new File([chosen], chosen.name, { type: 'application/pdf' });
            const suggested = await api<Omit<TasteRevision, 'savedAt'>>(path('/draft'), { method: 'POST', onUsage: setUsage, body: file });
            setEdit({ ...suggested, savedAt: '' });
            setNotice('Review the PDF findings and profile changes before saving.');
          });
        }} />
        <span className="note">Searchable PDF up to 6 MB and 120 pages. Studio saves the summary with your profile.</span>
      </label>
      {!!edit.reports?.length && <details className="sources"><summary>Research summaries</summary>
        {edit.reports.map(report => <article key={report.fingerprint}>
          <h3>{report.name} <small>{report.pages} {report.pages === 1 ? 'page' : 'pages'}</small></h3>
          <p><strong>Observation</strong> {report.observations}</p>
          <p><strong>Experiment</strong> {report.experiment}</p>
          <p><strong>Limits</strong> {report.limitations}</p>
        </article>)}
      </details>}
      <div className="form-columns">{Object.entries(fields).map(([key, title]) => {
        const field = key as keyof TasteDirections;
        return <label key={field}>{title}<textarea rows={2} maxLength={420} value={edit.directions[field]}
          onChange={event => setEdit({ ...edit, directions: { ...edit.directions, [field]: event.target.value } })} /></label>;
      })}</div>
      <label className="reference-opt-in"><input type="checkbox" checked={edit.active} onChange={event => setEdit({ ...edit, active: event.target.checked })} /> Apply this profile</label>
      <div className="button-row"><button className="button" disabled={busy} onClick={() => request(async () => {
        const { savedAt, ...update } = edit;
        const profile = await api<TasteRevision>(path(), { method: 'PUT', body: update });
        setLoaded({ ...loaded, profile, history: [profile, ...loaded.history].slice(0, 10) });
        setEdit(profile); setNotice(profile.active ? 'Creative profile applied.' : 'Creative profile saved.');
      })}>Save profile</button>
      <button className="button quiet" disabled={busy} onClick={() => void load()}>Reload</button></div>
      {(loaded.signals.craft.length || loaded.signals.mechanisms.length || loaded.signals.prefer.length || loaded.signals.avoid.length) > 0 &&
        <details className="sources"><summary>Observations informing this scope</summary>
          {loaded.signals.prefer.length > 0 && <p>Liked formats and mechanisms · {loaded.signals.prefer.join(', ')}</p>}
          {loaded.signals.avoid.length > 0 && <p>Passed formats and mechanisms · {loaded.signals.avoid.join(', ')}</p>}
          {[...loaded.signals.mechanisms, ...loaded.signals.craft].map(item => <p key={item}>{item}</p>)}
        </details>}
      {loaded.history.length > 1 && <details className="sources"><summary>Previous revisions</summary>
        {loaded.history.filter(previous => previous.revision !== loaded.profile.revision).map(previous =>
          <button className="button quiet" type="button" disabled={busy} key={previous.revision} onClick={() => {
            setEdit({ ...previous, revision: loaded.profile.revision }); setNotice('Review this earlier version before saving.');
          }}>Review revision {previous.revision}</button>)}
      </details>}
    </div>}
    {error && <p className="error" role="alert">{error} <button className="button quiet" onClick={() => void load()}>Retry</button></p>}
    {notice && <p className="note" role="status">{notice}</p>}
    {usage && <p className="usage-feedback" role="status"><UsageFeedback cost={usage} /></p>}
  </details>;
}
