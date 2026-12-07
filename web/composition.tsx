import React, { useEffect, useState } from 'react';
import type { Composition, Frame, Slide } from '../shared/domain.ts';

export const compositionDefaults: Omit<Composition, 'style' | 'headline'> = {
  label: '', size: 'medium', position: 'bottom', alignment: 'left', contrast: 'paper',
};

export function ComposeSlide({ slide, headline, locked, edit, defaults = compositionDefaults }: {
  slide: Slide; headline: string; locked: boolean; defaults?: typeof compositionDefaults; edit: (composition?: Composition) => void;
}) {
  const composition = slide.composition;
  const update = (change: Partial<Composition>) => {
    if (composition) edit({ ...composition, ...change });
  };
  return <details className="sources composition-controls">
    <summary>Slide design</summary>
    <div className="small-form">
      {composition?.style !== 'text' && <label>Presentation
        <select value={composition?.style || 'photo'} disabled={locked} onChange={event => {
          const style = event.target.value as 'photo' | 'cover' | 'overlay';
          edit(style === 'photo' ? undefined : { ...defaults, headline: headline.slice(0, 120), ...composition, style });
        }}>
          <option value="photo">Photography only</option><option value="cover">Editorial cover</option><option value="overlay">Context on photo</option>
        </select>
      </label>}
      {composition && <>
        <label>Slide text<textarea value={composition.headline} maxLength={120} disabled={locked} rows={2}
          onChange={event => update({ headline: event.target.value })} /></label>
        <label>Small label <span className="note">optional</span><input value={composition.label} maxLength={55} disabled={locked}
          onChange={event => update({ label: event.target.value })} /></label>
        <div className="composition-options">
          <label>Position<select value={composition.position} disabled={locked} onChange={event => update({ position: event.target.value as Composition['position'] })}>
            <option value="top">Top</option><option value="center">Center</option><option value="bottom">Bottom</option>
          </select></label>
          <label>Alignment<select value={composition.alignment} disabled={locked} onChange={event => update({ alignment: event.target.value as Composition['alignment'] })}>
            <option value="left">Left</option><option value="center">Center</option><option value="right">Right</option>
          </select></label>
          <label>Text size<select value={composition.size} disabled={locked} onChange={event => update({ size: event.target.value as Composition['size'] })}>
            <option value="small">Small</option><option value="medium">Medium</option><option value="large">Large</option>
          </select></label>
          <label>Contrast<select value={composition.contrast} disabled={locked} onChange={event => update({ contrast: event.target.value as Composition['contrast'] })}>
            <option value="paper">Paper</option><option value="ink">Ink</option>
          </select></label>
        </div>
        {composition.style !== 'text' && <button type="button" className="button quiet" disabled={locked}
          onClick={() => update({ headline: headline.slice(0, 120) })}>Use story headline</button>}
      </>}
    </div>
  </details>;
}

export function useCompositionPreview(endpoint: string, frame: Frame, slide?: Slide) {
  const body = slide?.composition?.headline.trim() ? JSON.stringify({ frame, slide }) : '';
  const [result, setResult] = useState<{ request: string; image: string }>();
  useEffect(() => {
    if (!body) return;
    setResult(undefined);
    const controller = new AbortController();
    let image = '';
    const timer = setTimeout(async () => {
      try {
        const response = await fetch('/api' + endpoint + '/render-slide', { method: 'POST',
          headers: { 'X-MI-Action': '1', 'Content-Type': 'application/json' }, body,
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]) });
        if (!response.ok) throw new Error('Preview unavailable');
        const blob = await response.blob();
        if (controller.signal.aborted) return;
        image = URL.createObjectURL(blob);
        setResult({ request: body, image });
      } catch {
        if (!controller.signal.aborted) setResult({ request: body, image: '' });
      }
    }, 240);
    return () => {
      clearTimeout(timer);
      controller.abort();
      if (image) URL.revokeObjectURL(image);
    };
  }, [endpoint, body]);
  return body && result?.request === body ? result.image : undefined;
}
