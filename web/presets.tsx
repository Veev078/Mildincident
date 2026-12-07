import React, { useState, type FormEvent } from 'react';
import { ArrowRight, X } from 'lucide-react';
import { contentLanguages, presetInput, type Preset, type PresetInput } from '../shared/domain.ts';
import type { PublicationProfile } from '../shared/publications.ts';
import { api, message } from './api.ts';

export function PresetEditor({ endpoint, preset, publication, close, saved }: {
  endpoint: string; preset?: Preset; publication?: PublicationProfile; close: () => void; saved: (preset: Preset) => void;
}) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const field = (name: string) => String(values.get(name) || '');
    const list = (name: string) => field(name).split('\n').map(line => line.trim()).filter(Boolean);
    const input = presetInput.safeParse({
      name: field('name'), niche: field('niche'), audience: field('audience') || 'Readers curious about this scene',
      topics: list('topics'), exclusions: list('exclusions'), geography: field('geography'), era: field('era'),
      tone: field('tone'), storytelling: field('storytelling') || 'Tell a concise narrative using sourced details.',
      visual: field('visual') || 'Original documentary photographs and exact archive records',
      music: field('music') || 'Scene-specific music matching the story and its imagery', musicEra: field('musicEra'),
      language: field('language'), researchLanguages: values.getAll('researchLanguage'),
    });
    if (!input.success) { setError('Check the preset fields. Enter at least one topic and use one topic or exclusion per line.'); return; }
    setBusy(true); setError('');
    try {
      const result = await api<Preset>(endpoint + (preset ? '/' + preset.id : ''), {
        method: preset ? 'PUT' : 'POST',
        body: preset ? { profile: input.data, revision: preset.revision } : input.data,
      });
      saved(result);
    } catch (error) { setError(message(error)); } finally { setBusy(false); }
  }
  return <section className="panel preset-editor" aria-labelledby="preset-editor-heading">
    <div className="panel-heading"><h2 id="preset-editor-heading">{preset ? 'Edit editorial preset' : 'New editorial preset'}</h2>
      <button className="button icon quiet" type="button" aria-label="Close preset editor" onClick={close}><X size={17} /></button></div>
    <form className="small-form" onSubmit={submit}>
      <div className="form-columns"><label>Preset name<input name="name" maxLength={70} required defaultValue={preset?.name} /></label>
        <label>Niche<input name="niche" maxLength={220} required defaultValue={preset?.niche} /></label></div>
      <div className="form-columns"><label>Topics <span className="note">One per line</span>
        <textarea name="topics" rows={3} required defaultValue={preset?.topics.join('\n')} /></label>
        <label>Editorial voice<textarea name="tone" rows={3} maxLength={300} required defaultValue={preset?.tone ?? publication?.identity.slice(0, 300)}
          placeholder="Curious, restrained, precise…" /></label></div>
      <label>Default writing language<select name="language" defaultValue={preset?.language ?? publication?.language ?? 'en'}>
        {Object.entries(contentLanguages).map(([code, label]) => <option key={code} value={code}>{label}</option>)}
      </select></label>
      <details className="sources advanced-preset"><summary>Advanced editorial settings</summary>
        <div className="small-form">
          <div className="form-columns"><label>Audience<input name="audience" maxLength={220} defaultValue={preset?.audience ?? publication?.audience.slice(0, 220)} /></label>
            <label>Excluded angles<textarea name="exclusions" rows={2} defaultValue={preset?.exclusions.join('\n')} /></label></div>
          <div className="form-columns"><label>Geography<input name="geography" maxLength={140} defaultValue={preset?.geography} /></label>
            <label>Era<input name="era" maxLength={140} defaultValue={preset?.era} /></label></div>
          <div className="form-columns"><label>Storytelling style<textarea name="storytelling" rows={2} maxLength={360} defaultValue={preset?.storytelling} /></label>
            <label>Visual direction<textarea name="visual" rows={2} maxLength={420} defaultValue={preset?.visual} /></label></div>
          <div className="form-columns"><label>Music direction<textarea aria-label="Music direction" name="music" rows={2} maxLength={280} defaultValue={preset?.music ?? publication?.music.slice(0, 280)} /></label>
            <label>Music era<input name="musicEra" maxLength={140} defaultValue={preset?.musicEra} /></label></div>
          <fieldset className="research-languages"><legend>Research languages</legend>
            <p className="note">Leave unchecked to choose automatically from the subject and place.</p>
            <div>{Object.entries(contentLanguages).map(([code, label]) => <label className="check" key={code}>
              <input type="checkbox" name="researchLanguage" value={code} defaultChecked={(preset?.researchLanguages ?? publication?.researchLanguages)?.includes(code as PresetInput['language'])} /> {label}
            </label>)}</div>
          </fieldset>
        </div>
      </details>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="button-row"><button className="button primary" disabled={busy}>{busy ? 'Saving…' : 'Save preset'} <ArrowRight size={15} /></button>
        <button className="button quiet" type="button" onClick={close}>Cancel</button></div>
    </form>
  </section>;
}
