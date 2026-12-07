import React, { useState, type FormEvent } from 'react';
import { ArrowRight } from 'lucide-react';
import type { Preset, Story } from '../shared/domain.ts';
import type { SourceDraft } from '../shared/intake.ts';
import type { OperationCost } from '../shared/api-usage.ts';
import { UsageFeedback } from './usage.tsx';
import { api, message } from './api.ts';
import { IntakeMaterial, requestDraft } from './intake-material.tsx';

const subjectTypes = ['event', 'artwork', 'person', 'collection', 'place', 'object'] as const;
const manualDraft: SourceDraft = { title: '', subject: '', kind: 'object', date: null, place: null,
  angle: '', evidence: '', photoSource: null, source: null, sourceTitle: '', basis: 'supplied material' };

export function SourceIntakeForm({ endpoint, preset, language, onAdd, screenshotEnabled }: {
  endpoint: string; preset: Preset; language: Preset['language']; onAdd: (story: Story) => void; screenshotEnabled: boolean;
}) {
  const [review, setReview] = useState<{ draft: SourceDraft; direction: string; id: string }>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [usage, setUsage] = useState<OperationCost | null>(null);
  const selection = { presetId: preset.id, language };
  const draft = review?.draft;
  function begin(draft: SourceDraft, direction: string) {
    setError('');
    setReview({ draft, direction, id: crypto.randomUUID() });
  }
  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!review) return;
    setError(''); setBusy(true);
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    if (!fields.photoSource) delete fields.photoSource;
    try {
      onAdd(await api<Story>(endpoint, { method: 'POST', body: { ...fields, ...selection, direction: review.direction,
        openingId: review.id, suppliedEvidence: review.draft.basis === 'supplied material' } }));
      setReview(undefined);
    } catch (problem) { setError(message(problem)); }
    finally { setBusy(false); }
  }
  return <details className="sources sourced-story">
    <summary>Start from a source</summary>
    <div hidden={Boolean(draft)}>
      <IntakeMaterial label="Source link or short description" placeholder="Paste a source link or describe the story."
        directionLabel="Creative direction" action="Research and draft" screenshotEnabled={screenshotEnabled} busy={busy}
        onDraft={async material => {
          setBusy(true);
          try { begin(await requestDraft<SourceDraft>(endpoint, material, selection, setUsage), material.direction); }
          finally { setBusy(false); }
        }} />
      <button className="button quiet" type="button" disabled={busy} onClick={() => begin(manualDraft, '')}>Enter details manually</button>
    </div>
    {usage && <p className="usage-feedback" role="status"><UsageFeedback cost={usage} /></p>}
    {draft && <form key={review?.id} className="small-form" onSubmit={add}>
      <p className="note">{draft.basis === 'public page' ? 'Drafted from the original page.' : draft.title ? 'Drafted from supplied material. Review the evidence before opening.' : 'Add a source and one fact it establishes.'}</p>
      <label>Headline<input name="title" maxLength={170} defaultValue={draft.title} required /></label>
      <label>Editorial angle<textarea name="angle" maxLength={1100} rows={2} defaultValue={draft.angle} required /></label>
      <label>Source URL<input name="source" type="url" defaultValue={draft.source || ''} required /></label>
      <details className="sources" open={!draft.subject || !draft.evidence || undefined}>
        <summary>Subject, evidence and photo lead</summary>
        <div className="form-columns"><label>Exact subject<input name="subject" maxLength={180} defaultValue={draft.subject} required /></label>
          <label>Subject type<select name="kind" defaultValue={draft.kind}>{subjectTypes.map(kind => <option key={kind} value={kind}>{kind[0].toUpperCase() + kind.slice(1)}</option>)}</select></label></div>
        <div className="form-columns"><label>Date or era<input name="date" maxLength={100} defaultValue={draft.date || ''} placeholder="Unknown" /></label>
          <label>Location<input name="place" maxLength={140} defaultValue={draft.place || ''} placeholder="Unknown" /></label></div>
        <label>Source name<input name="sourceTitle" maxLength={220} defaultValue={draft.sourceTitle} required /></label>
        <label>What the source establishes<textarea name="evidence" maxLength={1600} rows={2} defaultValue={draft.evidence} required /></label>
        <label>Original photo lead <span className="note">optional</span><input name="photoSource" type="url" defaultValue={draft.photoSource || ''} /></label>
      </details>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="button-row"><button className="button" disabled={busy}>Open sourced story in Studio <ArrowRight size={15} /></button>
        <button className="button quiet" type="button" disabled={busy} onClick={() => setReview(undefined)}>Back to source</button></div>
    </form>}
  </details>;
}
