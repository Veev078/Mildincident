import React, { useRef, useState, type FormEvent } from 'react';
import { Paperclip, Sparkles } from 'lucide-react';
import type { OperationCost } from '../shared/api-usage.ts';
import { api, message } from './api.ts';

type Material = { input: string; excerpt: string; direction: string; file?: File };

export async function requestDraft<T>(endpoint: string, { file, ...material }: Material, selection: { presetId: string; language?: string }, onUsage: (cost: OperationCost) => void) {
  if (!file) return api<T>(endpoint + '/draft', { method: 'POST', onUsage, body: { ...material, ...selection } });
  const body = new FormData();
  body.set('metadata', JSON.stringify({ ...material, ...selection }));
  body.set('file', file);
  return api<T>(endpoint + '/draft', { method: 'POST', onUsage, body });
}

export function IntakeMaterial({ label, placeholder, directionLabel, action, screenshotEnabled, busy, onDraft }: {
  label: string; placeholder: string; directionLabel: string; action: string; screenshotEnabled: boolean;
  busy: boolean; onDraft: (material: Material) => Promise<void>;
}) {
  const [input, setInput] = useState('');
  const [excerpt, setExcerpt] = useState('');
  const [error, setError] = useState('');
  const [file, setFile] = useState<File>();
  const evidence = useRef<HTMLDetailsElement>(null);
  async function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    const fields = new FormData(event.currentTarget);
    try {
      await onDraft({ input, excerpt, direction: String(fields.get('direction') || ''), file });
    } catch (problem) {
      setError(message(problem));
      if (evidence.current && /excerpt or screenshot/i.test(message(problem))) evidence.current.open = true;
    }
  }
  return <form className="small-form" onSubmit={prepare}>
    <label>{label}<textarea name="input" rows={2} value={input} placeholder={placeholder} maxLength={1800} onChange={event => setInput(event.target.value)} /></label>
    <label>{directionLabel} <span className="note">optional</span><input name="direction" maxLength={500} /></label>
    <details className="sources" ref={evidence}>
      <summary><Paperclip size={14} /> {screenshotEnabled ? 'Attach a screenshot or excerpt' : 'Add an excerpt'}</summary>
      <label>Research excerpt<textarea name="excerpt" rows={4} value={excerpt} maxLength={16_000} onChange={event => setExcerpt(event.target.value)} /></label>
      <label>Load a text file <span className="note">up to 16 KB</span><input type="file" accept=".txt,.md,text/plain,text/markdown" onChange={async event => {
        const selected = event.target.files?.[0];
        if (selected && selected.size <= 16_000) {
          try { setExcerpt(await selected.text()); setError(''); }
          catch { setError('The text file could not be read. Paste the relevant excerpt.'); }
        } else if (selected) setError('Choose a text file under 16 KB or paste a short excerpt.');
      }} /></label>
      {screenshotEnabled && <label>Screenshot <span className="note">JPEG, PNG or WebP up to 6 MB</span><input type="file" accept="image/jpeg,image/png,image/webp" onChange={event => {
        const selected = event.target.files?.[0];
        if (selected && selected.size > 6 * 1024 * 1024) { setFile(undefined); setError('Choose a screenshot under 6 MB.'); }
        else { setFile(selected); setError(''); }
      }} /></label>}
    </details>
    {error && <p className="error" role="alert">{error}</p>}
    <button className="button" disabled={busy || (!input.trim() && !excerpt.trim() && !file)}><Sparkles size={15} /> {busy ? 'Preparing…' : action}</button>
  </form>;
}
