import React, { useState } from 'react';
import { api, message } from './api.ts';
import { UsageFeedback } from './usage.tsx';
import type { OperationCost } from '../shared/api-usage.ts';

export function EnglishReview({ endpoint, revision }: { endpoint: string; revision: number }) {
  const [version, setVersion] = useState<{ revision: number; title: string; pitch: string; caption: string }>();
  const [usage, setUsage] = useState<OperationCost>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function translate() {
    setBusy(true); setError(''); setUsage(undefined);
    try {
      const output = await api<{ title: string; pitch: string; caption: string }>(endpoint + '/english-review', { method: 'POST', onUsage: setUsage });
      setVersion({ ...output, revision });
    } catch (problem) { setError(message(problem)); } finally { setBusy(false); }
  }
  return <div className="private-translation">
    <button className="button quiet" type="button" disabled={busy} onClick={translate}>{busy ? 'Translating…' : 'English review'}</button>
    {version?.revision === revision && <div lang="en"><p><strong>{version.title}</strong></p><p>{version.pitch}</p>
      {version.caption && <p className="story-angle">{version.caption}</p>}<p className="note">Private review copy</p></div>}
    {error && <p className="error" role="alert">{error}</p>}
    <UsageFeedback cost={usage} />
  </div>;
}
