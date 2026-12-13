import React, { useState, type FormEvent } from 'react';
import { AudioLines, Check, Copy, ExternalLink, Music2, Plus, RefreshCw } from 'lucide-react';
import type { MusicChoice, MusicDirection, MusicTrack } from '../shared/domain.ts';
import { trackSearch } from '../shared/production.ts';

export type MusicEdit = { kind: 'open' | 'none' } | { kind: 'suggestion'; id: string; note: string }
  | { kind: 'manual'; artist: string; title: string; url?: string; note: string } | { kind: 'note'; note: string };

function catalogueYear(track: MusicTrack) {
  return track.year && (track.source === 'apple' ? 'Catalogue edition ' + track.year : track.year);
}

const directionLabels: Record<MusicDirection, string> = {
  overall: 'Best fit', cultural: 'Cultural connection', contemporary: 'Contemporary / underground',
  nostalgic: 'Nostalgic', contrast: 'Creative contrast',
};

export function MusicPanel({ choice, tracks, enabled, fixture, locked, busy, carouselChanged, suggest, save, verify }: {
  choice: MusicChoice; tracks: MusicTrack[]; enabled: boolean; fixture: boolean; locked: boolean; busy: boolean;
  carouselChanged?: boolean;
  suggest: (direction: string) => Promise<void>; save: (edit: MusicEdit) => Promise<void>; verify: () => Promise<void>;
}) {
  const [direction, setDirection] = useState('');
  const [manual, setManual] = useState(false);
  const [notes, setNotes] = useState(false);
  const selected = choice.kind === 'track' ? choice.track : null;
  const manualTrack = selected?.source === 'editor' ? selected : null;
  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const value = (field: string) => String(values.get(field) || '').trim();
    await save({ kind: 'manual', title: value('title'), artist: value('artist'), note: value('note'), ...(value('url') ? { url: value('url') } : {}) });
  }
  return <section className="panel music-panel" aria-labelledby="music-heading">
    <div className="panel-heading"><div><Music2 size={17} /><h2 id="music-heading">Music</h2></div>
      {enabled && <button className="button quiet" disabled={locked || busy} onClick={() => suggest(direction)}>
        <RefreshCw size={14} /> {busy ? 'Working…' : tracks.length ? 'Refresh tracks' : 'Suggest tracks'}
      </button>}
    </div>
    <div className="music-body">
      {choice.kind === 'track' && <div className="track-selected">
        <span className="track-mark"><AudioLines size={20} /></span>
        <div><strong>{choice.track.title}</strong><p>{[choice.track.artist, catalogueYear(choice.track)].filter(Boolean).join(' · ')}</p>
          <span className="note">{choice.track.source === 'editor' ? 'Editor entry' : choice.track.source === 'fixture' ? 'Fixture recording' : 'Recording verified'}</span>
          {choice.note && !notes && <p>{choice.note}</p>}
        </div>
        {choice.track.url && <a className="button icon quiet" href={choice.track.url} target="_blank" rel="noreferrer" aria-label="Open selected track"><ExternalLink size={15} /></a>}
      </div>}
      {choice.kind === 'none' && <p className="note">This post is set to go without music.</p>}
      {choice.kind === 'open' && !tracks.length && <p className="note">{enabled
        ? 'Choose a track for the mood, place, and pace of this story.'
        : 'Automatic suggestions need provider access. Add a track or continue without music.'}</p>}
      {carouselChanged && tracks.length > 0 && <p className="note">Carousel updated. Refresh tracks to hear a different fit.</p>}
      {!!tracks.length && <ul className="tracks">{tracks.map(track => <li key={track.id}>
        <div>
          {track.direction && <span className="track-direction">{directionLabels[track.direction]}</span>}
          <strong>{track.title}</strong><p className="track-credit">{[track.artist, catalogueYear(track)].filter(Boolean).join(' · ')}
            {track.url && <a href={track.url} target="_blank" rel="noreferrer" aria-label={'Open recording for ' + track.title}><ExternalLink size={12} /></a>}</p>
          <p>{track.rationale}</p>
        </div>
        <button className="button" disabled={locked || busy || track.id === selected?.id}
          onClick={() => save({ kind: 'suggestion', id: track.id, note: '' })}>{track.id === selected?.id ? <><Check size={13} /> Selected</> : 'Choose'}</button>
      </li>)}</ul>}
      {tracks.length > 0 && !fixture && <p className="note">Check availability in Instagram for your account and region.</p>}
      {!locked && <>
        <div className="button-row music-actions">
          <button className="button quiet" disabled={busy} onClick={() => setManual(!manual)}><Plus size={14} /> {manualTrack ? 'Edit track entry' : 'Add a track'}</button>
          {choice.kind !== 'none' && <button className="button quiet" disabled={busy} onClick={() => save({ kind: 'none' })}>No music</button>}
          {choice.kind === 'none' && <button className="button quiet" disabled={busy} onClick={() => save({ kind: 'open' })}>Reopen music choice</button>}
          {selected && <button className="button quiet" disabled={busy} onClick={() => setNotes(!notes)}>Edit music note</button>}
          {!fixture && manualTrack && <button className="button quiet" disabled={busy} onClick={verify}>Verify recording</button>}
        </div>
        {enabled && <details className="sources"><summary>Music direction</summary>
          <label className="sr-only" htmlFor="music-direction">Music direction</label>
          <input id="music-direction" value={direction} onChange={event => setDirection(event.target.value)} maxLength={500}
            placeholder="An era, local scene, texture, or tempo…" />
        </details>}
        {manual && <form className="small-form music-form" onSubmit={add}>
          <div className="form-columns"><label>Track title<input name="title" defaultValue={manualTrack?.title} maxLength={170} required /></label>
            <label>Artist<input name="artist" defaultValue={manualTrack?.artist} maxLength={140} required /></label></div>
          <label>Listening link <span className="note">optional</span><input name="url" type="url" defaultValue={manualTrack?.url || ''} /></label>
          <label>Finishing note <span className="note">optional</span><input name="note" maxLength={500} defaultValue={choice.kind === 'track' ? choice.note : ''} /></label>
          <div className="button-row"><button className="button primary" disabled={busy}>Save track</button>
            <button className="button quiet" type="button" onClick={() => setManual(false)}>Close</button></div>
        </form>}
        {notes && choice.kind === 'track' && <form className="small-form music-form" onSubmit={event => {
          event.preventDefault();
          void save({ kind: 'note', note: String(new FormData(event.currentTarget).get('note') || '') });
        }}>
          <label>Music note<input name="note" maxLength={500} defaultValue={choice.note} /></label>
          <button className="button" disabled={busy}>Save note</button>
        </form>}
      </>}
    </div>
  </section>;
}

export function MusicFinishing({ choice }: { choice: MusicChoice }) {
  const [copied, setCopied] = useState(false);
  if (choice.kind !== 'track') return null;
  const query = trackSearch(choice);
  return <div className="music-finish">
    <div><strong>{query}</strong><p>When finishing the carousel in Instagram, choose Add music and search for this recording. Availability depends on the account and region.</p>
      {choice.note && <p>{choice.note}</p>}
    </div>
    <div className="button-row">
      <button className="button quiet" onClick={async () => {
        try { await navigator.clipboard.writeText(query); setCopied(true); } catch { setCopied(false); }
      }}><Copy size={14} /> {copied ? 'Copied track' : 'Copy track'}</button>
      {choice.track.url && <a className="button quiet" href={choice.track.url} target="_blank" rel="noreferrer">Track link <ExternalLink size={13} /></a>}
    </div>
  </div>;
}
