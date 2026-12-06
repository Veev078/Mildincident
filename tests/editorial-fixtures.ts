import type { EditorialSketch, Idea, PitchedIdea } from '../shared/domain.ts';
import type { Assessment } from '../server/editorial-selection.ts';

export function pitched(idea: Idea, source: string, sketch: Partial<EditorialSketch> = {}): PitchedIdea {
  return {
    ...idea, commission: {
      format: idea.commission?.format || 'object', pitch: idea.commission?.pitch || idea.angle.slice(0, 460),
      cover: idea.commission?.cover || 'The original frame showing the object in use.',
      items: idea.commission?.items || [],
      sketch: {
        pillar: 'design', era: 'contemporary', timely: false, subjectFamily: idea.subject,
        grain: 'creative-decision', familiarEntry: 'A recognizable object in daily use',
        revelation: 'The maker kept the original folding pattern to change the way the object handles light.',
        relevance: 'The process can be seen in the finished object and the working photographs.',
        livingElement: 'The maker is still working', coverQuestion: 'How does the fold change the light?',
        imageMaker: 'Meridian Studio', hingeSources: [source], ...sketch,
      },
    },
  };
}

export function proposed(idea: PitchedIdea) {
  const { hingeSources, ...sketch } = idea.commission.sketch;
  return { ...idea, commission: { ...idea.commission, sketch: {
    ...sketch, hingeSourceNumbers: hingeSources.map(url => idea.sources.findIndex(source => source.url === url) + 1),
  } } };
}

export function assessment(id: number, verifiedSource: string | null, patch: Partial<Assessment> = {}): Assessment {
  return {
    id, verifiedSource, decision: 'PASS', reason: 'An exact maker decision and an original frame support the pitch.',
    rescue: null, classification: null, scores: {
      culturalRelevance: 2, novelty: 3, visualStrength: 3, accessibility: 3, specificity: 3,
      emotionalResonance: 2, shareability: 2, taste: 3, photoFeasibility: 3, diversity: 2,
    }, ...patch,
  };
}
