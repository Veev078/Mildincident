import React, { useState } from 'react';
import type { Preset } from '../shared/domain.ts';
import type { ReportDraft, ResearchLibraryEntry, TasteDirections, TasteRevision, TasteSignals } from '../shared/taste.ts';
import type { OperationCost } from '../shared/api-usage.ts';
import { UsageFeedback } from './usage.tsx';
import { api, message } from './api.ts';

type Profile = { profile: TasteRevision; history: TasteRevision[]; signals: TasteSignals; library: ResearchLibraryEntry[] };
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
      <label>Distill a research PDF <input type="file" multiple accept="application/pdf,.pdf" disabled={busy}
        onChange={event => {
          const files = Array.from(event.currentTarget.files || []);
          event.currentTarget.value = '';
          if (!files.length) return;
          void request(async () => {
            if (files.length > 3 || files.some(file => file.size > 6 * 1024 * 1024) ||
              files.reduce((total, file) => total + file.size, 0) > 12 * 1024 * 1024) {
              throw new Error('Choose up to three PDFs, 6 MB each and 12 MB total.');
            }
            const normalized = files.map(file => new File([file], file.name, { type: 'application/pdf' }));
            const batch = new FormData();
            normalized.forEach(file => batch.append('reports', file));
            const suggested = await api<ReportDraft>(path('/draft'), { method: 'POST', body: files.length === 1 ? normalized[0] : batch, onUsage: setUsage });
            const { duplicates, skipped, ...draft } = suggested;
            const notes = [...(duplicates || []).map(name => 'Duplicate skipped · ' + name), ...(skipped || [])];
            if (draft.reports?.length !== loaded.profile.reports?.length) {
              setEdit({ ...draft, savedAt: '' });
              setNotice(['Review the PDF findings and profile changes before saving.', ...notes].join(' '));
            } else {
              setNotice(notes.join(' '));
            }
          });
        }} />
        <span className="note">Up to three searchable PDFs, 160 pages each. Longer reports are reviewed in page ranges.</span>
      </label>
      {!!edit.reports?.length && <details className="sources"><summary>Research summaries</summary>
        {edit.reports.map(report => <article key={report.fingerprint}>
          <h3>{report.name} <small>{report.pages} {report.pages === 1 ? 'page' : 'pages'}</small></h3>
          <p><strong>Observation</strong> {report.observations}</p>
          <p><strong>Experiment</strong> {report.experiment}</p>
          <p><strong>Limits</strong> {report.limitations}</p>
          {!!report.sections?.length && <details className="sources"><summary>Page-range findings ({report.sections.length})</summary>
            {report.sections.map((section, i) => <p key={i}><strong>Pages {section.first}–{section.last}</strong> {section.note}</p>)}
          </details>}
        </article>)}
      </details>}
      <details className="sources" open={edit.savedAt === '' ? true : undefined}><summary>Advanced guidance</summary><div className="form-columns">{Object.entries(fields).map(([key, title]) => {
        const field = key as keyof TasteDirections;
        return <label key={field}>{title}<textarea rows={2} maxLength={420} value={edit.directions[field]}
          onChange={event => setEdit({ ...edit, directions: { ...edit.directions, [field]: event.target.value } })} /></label>;
      })}</div></details>
      <label className="reference-opt-in"><input type="checkbox" checked={edit.active} onChange={event => setEdit({ ...edit, active: event.target.checked })} /> Apply this profile</label>
      <div className="button-row"><button className="button" disabled={busy} onClick={() => request(async () => {
        const { savedAt, ...update } = edit;
        const profile = await api<TasteRevision>(path(), { method: 'PUT', body: update });
        const refreshed = await api<Profile>(path()).catch(() => null);
        setLoaded(refreshed || { ...loaded, profile, history: [profile, ...loaded.history].slice(0, 10) });
        setEdit(profile); setNotice(profile.active ? 'Creative profile applied.' : 'Creative profile saved.');
      })}>Save profile</button>
      <button className="button quiet" disabled={busy} onClick={() => void load()}>Reload</button></div>
      {(loaded.signals.craft.length || loaded.signals.mechanisms.length || loaded.signals.prefer.length || loaded.signals.avoid.length) > 0 &&
        <details className="sources"><summary>Observations informing this scope</summary>
          {loaded.signals.prefer.length > 0 && <p>Liked formats and mechanisms · {loaded.signals.prefer.join(', ')}</p>}
          {loaded.signals.avoid.length > 0 && <p>Passed formats and mechanisms · {loaded.signals.avoid.join(', ')}</p>}
          {[...loaded.signals.mechanisms, ...loaded.signals.craft].map(item => <p key={item}>{item}</p>)}
        </details>}
      {loaded.library?.length > 0 && <details className="sources"><summary>Research library ({loaded.library.length})</summary>
        {loaded.library.map(report => <details className="sources" key={report.scope + report.fingerprint}>
          <summary>{report.name} · {report.scope === 'universal' ? 'Universal' : report.scope === 'brand' ? 'Brand' : report.scope === 'preset/' + preset.id ? preset.name : report.scope.slice(7)} · {report.applied ? 'Applied' : 'Saved'}</summary>
          <p>{report.importedAt?.slice(0, 10)} · {report.pages} {report.pages === 1 ? 'page' : 'pages'}</p>
          <p>{report.observations}</p><p>{report.experiment}</p><p>{report.limitations}</p>
        </details>)}
      </details>}
      {loaded.history.length > 1 && <details className="sources"><summary>Previous revisions</summary>
        {loaded.history.filter(previous => previous.revision !== loaded.profile.revision).map(previous =>
          <button className="button quiet" type="button" disabled={busy} key={previous.revision} onClick={() => {
            setEdit({ ...previous, savedAt: '', revision: loaded.profile.revision }); setNotice('Review this earlier version before saving.');
          }}>Review revision {previous.revision}</button>)}
      </details>}
    </div>}
    {error && <p className="error" role="alert">{error} <button className="button quiet" onClick={() => void load()}>Retry</button></p>}
    {notice && <p className="note" role="status">{notice}</p>}
    {usage && <p className="usage-feedback" role="status"><UsageFeedback cost={usage} /></p>}
  </details>;
}
