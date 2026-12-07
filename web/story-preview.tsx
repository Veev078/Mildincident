import React, { useState } from 'react';
import { Image } from 'lucide-react';
import type { Idea, Story } from '../shared/domain.ts';
import { brandPath } from './api.ts';

export function storyPitch(idea: Idea, wordLimit = 45) {
  const pitch = idea.commission?.pitch || idea.angle;
  if (pitch.trim().split(/\s+/).length <= wordLimit) return pitch;
  const sentences = [...new Intl.Segmenter(undefined, { granularity: 'sentence' }).segment(pitch)];
  return sentences[0]?.segment.trim() || pitch;
}

export function StoryThumbnail({ story, className, placeholder = false, decorative = false }: {
  story: Story; className: string; placeholder?: boolean; decorative?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  if (!story.idea.visuals.hasPreview || failed) {
    return placeholder ? <div className={className + ' preview-placeholder'} aria-hidden="true"><Image size={19} /></div> : null;
  }
  return <img className={className} loading="lazy" decoding="async"
    src={'/api' + brandPath(story.brandId) + '/stories/' + story.id + '/cover'}
    alt={decorative ? '' : story.idea.visuals.previewAlt || story.idea.subject} onError={() => setFailed(true)} />;
}
