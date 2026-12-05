import { z } from 'zod';
import policy from '../config/editorial.json' with { type: 'json' };
import { editorialEras, editorialPillars, httpsUrl, text, type DiscoveryHistory, type DiscoveryRequest, type PitchedIdea } from '../shared/domain.ts';
import { presets } from './config.ts';
import { normalized } from './providers/sources.ts';

export const reviewVersion = 'editorial-review-v2.1';
export const shortlistSize = 5;
const minimumScore = 15;
const excellentScore = 21;
const level = z.number().int().min(0).max(3);

export const assessmentSchema = z.object({
  id: z.number().int().min(1).max(7),
  decision: z.enum(['PASS', 'HOLD', 'REJECT']),
  scores: z.object({
    culturalRelevance: level, novelty: level, visualStrength: level, accessibility: level,
    specificity: level, emotionalResonance: level, shareability: level, taste: level,
    photoFeasibility: level, diversity: level,
  }),
  verifiedSource: httpsUrl.nullable(),
  reason: text(280),
  rescue: text(240).nullable(),
});
export type Assessment = z.infer<typeof assessmentSchema>;
export type IndependentAssessment = Assessment & { verifiedBySearch?: boolean };
export type ReviewCandidate = {
  id: number;
  idea: PitchedIdea;
  evidence: Array<{ url: string; excerpt: string | null }>;
};
export type ReviewedIdea = { idea: PitchedIdea; score: number };
export type Widening = {
  pillars: string[]; eras: string[]; avoidSources: string[];
};

const wordsToIgnore = new Set([
  'the', 'this', 'that', 'from', 'with', 'into', 'about', 'of', 'and', 'for', 'story', 'history',
  'como', 'para', 'sobre', 'pela', 'pelo', 'das', 'dos', 'que', 'uma', 'historia',
]);
const keyWords = (value: string) =>
  new Set(normalized(value).split(' ').filter(word => word.length >= 3 && !wordsToIgnore.has(word)));
function closeWording(a: string, b: string) {
  if (!a || !b) return false;
  if (normalized(a) === normalized(b)) return true;
  const left = keyWords(a), right = keyWords(b);
  if (Math.min(left.size, right.size) < 3) return false;
  const common = [...left].filter(word => right.has(word)).length;
  return common >= 3 && common / Math.max(left.size, right.size) >= 0.75;
}

export function repeatedStory(idea: PitchedIdea, previous: DiscoveryHistory) {
  if (previous.family && closeWording(idea.commission.sketch.subjectFamily, previous.family)) return true;
  const names = [idea.subject, ...idea.aliases, ...idea.commission.items.flatMap(item => [item.subject, ...item.aliases])];
  return names.some(name => [previous.subject, ...(previous.aliases || [])].some(prior => closeWording(name, prior)))
    || Boolean(previous.title && closeWording(idea.title, previous.title));
}

export function historyForIdea(idea: PitchedIdea): DiscoveryHistory {
  const source = idea.visuals.coverSource || idea.visuals.leads[0]?.url || idea.sources[0]?.url;
  return { subject: idea.subject, title: idea.title, family: idea.commission.sketch.subjectFamily, source: source ? sourceHost(source) : undefined,
    aliases: [...idea.aliases, ...idea.commission.items.flatMap(item => [item.subject, ...item.aliases])] };
}

function sourceHost(url: string) {
  return new URL(url).hostname.replace(/^www\./, '');
}

export function isBroadBrief({ preset, direction, format }: DiscoveryRequest) {
  const current = presets.find(item => item.id === preset.id);
  return Boolean(current && !preset.era && !direction.trim() && !format && current.niche === preset.niche &&
    JSON.stringify(current.topics) === JSON.stringify(preset.topics));
}

function metaPitch(pitch: string) {
  const copy = normalized(pitch);
  return /^(?:a |an |this is a |this |one )?(?:portrait led |short |long |in depth )?(?:story about|feature on|piece on|look at|deep dive into|survey of|exploration of)\b/.test(copy) ||
    /\b(?:the (?:hook|angle|human stake|strongest angle|unexpected detail) is|the source text says|this (?:story|feature) (?:is about|starts from|explores)|a pauta e sobre|o gancho e|o recorte e|esta materia aborda|un reportaje sobre|un articulo sobre|un reportage sur)\b/.test(copy);
}

export function reviewResult(candidate: ReviewCandidate, assessment: IndependentAssessment | undefined) {
  const score = assessment ? Object.values(assessment.scores).reduce((sum, level) => sum + level, 0) : 0;
  // A good overall score cannot compensate for an unsupported revelation or a generic cover.
  if (!assessment || assessment.decision === 'HOLD') return { decision: 'HOLD' as const, score };
  if (assessment.decision === 'REJECT' || score < minimumScore ||
      [assessment.scores.visualStrength, assessment.scores.specificity, assessment.scores.taste].some(value => value < 2)) {
    return { decision: 'REJECT' as const, score };
  }
  if (metaPitch(candidate.idea.commission.pitch)) return { decision: 'HOLD' as const, score };
  const source = assessment.verifiedSource;
  if (!source) return { decision: 'HOLD' as const, score };
  const supported = candidate.evidence.some(item => item.excerpt && item.url === source) ||
    Boolean(assessment.verifiedBySearch && candidate.idea.sources.some(entry => entry.url === source));
  if (!supported || assessment.scores.photoFeasibility === 0) return { decision: 'HOLD' as const, score };
  return { decision: 'PASS' as const, score, source };
}

const coverage = { ready: 5, exact: 3, research: 1, lead: 0, limited: -2, unavailable: -2 };
export const excellent = (entry: ReviewedIdea) => entry.score >= excellentScore;
export const hasPhoto = ({ idea }: ReviewedIdea) => idea.visuals.check === 'ready' || idea.visuals.check === 'exact';

export function selectIdeas(reviewed: ReviewedIdea[], history: DiscoveryHistory[], broad: boolean) {
  const pool = [...reviewed];
  const selected: ReviewedIdea[] = [];
  const historicalCap = Math.max(1, Math.floor(shortlistSize * policy.maximumHistoricalShare));
  const timelyCap = Math.max(1, Math.floor(shortlistSize * policy.maximumTimelyShare));
  while (pool.length && selected.length < shortlistSize) {
    const seen = selected.map(item => historyForIdea(item.idea));
    const current = selected.map(item => item.idea.commission.sketch);
    const eras = new Set(current.map(sketch => sketch.era));
    const pillars = new Set(current.map(sketch => sketch.pillar));
    const grains = new Set(current.map(sketch => sketch.grain));
    const available = pool.filter(({ idea }) => {
      if (seen.some(item => repeatedStory(idea, item))) return false;
      const sketch = idea.commission.sketch;
      if (!broad) return true;
      if (sketch.era === 'historical' && current.filter(item => item.era === 'historical').length >= historicalCap) return false;
      return !sketch.timely || current.filter(item => item.timely).length < timelyCap;
    });
    const rank = (entry: ReviewedIdea) => {
      const { idea } = entry;
      const { pillar, era, grain } = idea.commission.sketch;
      const source = historyForIdea(idea).source;
      const repeatedSource = source && [...seen, ...history.slice(0, 8)].some(item => item.source === source);
      return entry.score + (idea.visuals.check ? coverage[idea.visuals.check] : 0) + (idea.visuals.coverQuality || 0) / 5 +
        (broad && pillars.size < 3 && !pillars.has(pillar) ? 4 : 0) +
        (!eras.has(era) ? 1 : 0) + (!grains.has(grain) ? 1 : 0) - (repeatedSource ? 2 : 0) +
        (broad && !selected.length && excellent(entry) ? 5 : 0);
    };
    const next = available.sort((a, b) => rank(b) - rank(a))[0];
    if (!next) break;
    selected.push(next);
    pool.splice(pool.indexOf(next), 1);
  }
  return selected;
}

export function wideningFor(selected: ReviewedIdea[], broad: boolean): Widening | null {
  const pillars = new Set(selected.map(({ idea }) => idea.commission.sketch.pillar));
  const eras = new Set(selected.map(({ idea }) => idea.commission.sketch.era));
  const sufficient = selected.length >= 3 && selected.some(hasPhoto) &&
    (!broad || (pillars.size >= 3 && eras.size >= 2 && selected.some(excellent)));
  if (sufficient) return null;
  return {
    pillars: broad ? editorialPillars.filter(pillar => !pillars.has(pillar)) : [],
    eras: broad ? editorialEras.filter(era => !eras.has(era)) : [],
    avoidSources: [...new Set(selected.flatMap(({ idea }) => historyForIdea(idea).source || []))],
  };
}
