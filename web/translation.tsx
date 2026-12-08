import React, { useState } from 'react';
import { api, message } from './api.ts';
import { UsageFeedback } from './usage.tsx';
import type { OperationCost } from '../shared/api-usage.ts';

type ReviewCopy = { title: string; pitch: string; caption: string };

export function EnglishReview({ endpoint, copy }: { endpoint: string; copy: ReviewCopy }) {
  const fingerprint = JSON.stringify(copy);
  const [language, setLanguage] = useState<'pt-BR' | 'en'>('pt-BR');
  const [version, setVersion] = useState<{ fingerprint: string; copy: ReviewCopy }>();
  const [usage, setUsage] = useState<OperationCost>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const translation = version?.fingerprint === fingerprint ? version.copy : undefined;
  async function showEnglish() {
    setLanguage('en');
    if (translation) return;
    setBusy(true); setError(''); setUsage(undefined);
    try {
      const output = await api<ReviewCopy>(endpoint + '/english-review', { method: 'POST', onUsage: setUsage });
      setVersion({ copy: output, fingerprint });
    } catch (problem) { setError(message(problem)); } finally { setBusy(false); }
  }
  return <div className="private-translation">
    <div className="button-row" role="group" aria-label="Private review language">
      <button className="button quiet" type="button" aria-pressed={language === 'pt-BR'} onClick={() => setLanguage('pt-BR')}>Português</button>
      <button className="button quiet" type="button" aria-pressed={language === 'en'} disabled={busy} onClick={showEnglish}>{busy ? 'Translating…' : 'English'}</button>
      <span className="note">Publication copy · Português (Brasil)</span>
    </div>
    {language === 'en' && translation && <div lang="en"><p><strong>{translation.title}</strong></p><p>{translation.pitch}</p>
      {translation.caption && <p className="story-angle">{translation.caption}</p>}</div>}
    {language === 'en' && !translation && !busy && !error && <p className="note">Select English to review the revised saved copy.</p>}
    {language === 'en' && error && <p className="error" role="alert">{error}</p>}
    {language === 'en' && <UsageFeedback cost={usage} />}
  </div>;
}
