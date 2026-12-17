import React, { useState } from 'react';
import { ThumbsDown, ThumbsUp } from 'lucide-react';
import type { Story } from '../shared/domain.ts';
import type { Reaction } from '../shared/taste.ts';
import { api, brandPath, message } from './api.ts';

export function Feedback({ story, onSaved }: { story: Story; onSaved: (story: Story) => void }) {
  const [note, setNote] = useState(story.feedback?.note || '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  async function save(reaction: Reaction['reaction']) {
    setBusy(true); setError(''); setSaved(false);
    try {
      onSaved(await api<Story>(brandPath(story.brandId) + '/stories/' + story.id + '/feedback', {
        method: 'PUT', body: { reaction, note },
      }));
      setSaved(true);
    } catch (problem) { setError(message(problem)); }
    finally { setBusy(false); }
  }
  return <div className="creative-feedback">
    <div className="button-row" aria-label="Story feedback">
      <button className="button quiet" title="More like this" aria-pressed={story.feedback?.reaction === 'like'} disabled={busy}
        onClick={() => save(story.feedback?.reaction === 'like' ? null : 'like')}><ThumbsUp size={14} /> Like</button>
      <button className="button quiet" title="Less like this" aria-pressed={story.feedback?.reaction === 'pass'} disabled={busy}
        onClick={() => save(story.feedback?.reaction === 'pass' ? null : 'pass')}><ThumbsDown size={14} /> Not for me</button>
      {saved && <span className="note" role="status">Feedback saved</span>}
    </div>
    <details className="sources"><summary>Add a note</summary>
      <label>Creative feedback note<textarea placeholder="What worked or fell short? Try the cover, angle, caption or music." maxLength={360} rows={2} value={note} onChange={event => setNote(event.target.value)} /></label>
      <button className="button quiet" disabled={busy || note === (story.feedback?.note || '')} onClick={() => save(story.feedback?.reaction || null)}>Save feedback</button>
    </details>
    {error && <p className="error" role="alert">{error}</p>}
  </div>;
}
