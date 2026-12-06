import { z } from 'zod';
import policy from '../config/editorial.json' with { type: 'json' };
import { editorialEras, editorialGrains, editorialPillars, httpsUrl, text, type DiscoveryHistory, type DiscoveryRequest, type PitchedIdea } from '../shared/domain.ts';
import { presets } from './config.ts';
import { normalized } from './providers/sources.ts';

export const reviewVersion = 'editorial-review-v2.2';
export const shortlistSize = 5;
const minimumScore = 15;
const excellentScore = 24;
const level = z.number().int().min(0).max(3);

export const assessmentSchema = z.object({
  id: z.number().int().min(1).max(7),
  decision: z.enum(['PASS', 'HOLD', 'REJECT']),
  scores: z.object({
    culturalRelevance: level, novelty: level, visualStrength: level, accessibility: level,
    specificity: level, emotionalResonance: level, shareability: level, taste: level,
    photoFeasibility: level, diversity: level,
  }),
  classification: z.object({
    pillar: z.enum(editorialPillars), era: z.enum(editorialEras), grain: z.enum(editorialGrains),
  }).nullable(),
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
export type ReviewedIdea = { idea: PitchedIdea; score: number; standout?: boolean };
export type Widening = {
  pillars: string[]; eras: string[]; avoidSources: string[]; alreadyHasProject: boolean; needsReusableCover: boolean;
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
  const sketch = idea.commission.sketch;
  const hinge = sketch.hingeSources.find(url => idea.sources.some(source => source.url === url));
  const source = hinge || idea.sources[0]?.url;
  return { subject: idea.subject, title: idea.title, family: idea.commission.sketch.subjectFamily, source: source ? sourceHost(source) : undefined,
    pillar: sketch.pillar, era: sketch.era,
    aliases: [...idea.aliases, ...idea.commission.items.flatMap(item => [item.subject, ...item.aliases])] };
}

export function sourceHost(url: string) {
  const hostname = new URL(url).hostname.replace(/^www\./, '');
  const parts = hostname.split('.');
  const suffix = parts.at(-1);
  const regionSuffix = suffix?.length === 2 && /^(?:ac|co|com|edu|gov|net|org)$/.test(parts.at(-2) || '');
  return parts.slice(regionSuffix ? -3 : -2).join('.');
}

// A duplicate or a custom broad culture preset can commission across beats.
// A scoped brief still varies the people, locations and approaches within its subject.
const broadTopicSignals = [
  /\b(?:music\w*|sound\w*|sonor\w*|recording\w*|concert\w*)\b/,
  /\b(?:fashion|moda|estilo|style|roupa\w*|vetement\w*|vestuario)\b/,
  /\b(?:film\w*|cinema\w*|cine|pelicula\w*|perform\w*)\b/,
  /\b(?:photograph\w*|fotograf\w*)\b/,
  /\b(?:internet|online|digital|games|jogos|web|tecnologia|technology)\b/,
  /\b(?:sport\w*|esport\w*|deport\w*|futebol|football)\b/,
  /\b(?:lifestyle|everyday|cotidian\w*|ritual\w*|food|comida|street|rua\w*|vie quotidienne)\b/,
  /\b(?:design|craft\w*|diseno|arquitetur\w*|architecture|arte|arts?)\b/,
];
export function isBroadBrief({ preset, direction, format }: DiscoveryRequest) {
  if (preset.era || direction.trim() || format) return false;
  const current = presets.find(item => item.id === preset.id);
  if (current && current.niche === preset.niche && JSON.stringify(current.topics) === JSON.stringify(preset.topics)) return true;
  if (current && current.niche !== preset.niche) return false;
  const themes = preset.topics.map(normalized);
  const acrossThemes = broadTopicSignals.filter(signal => themes.some(theme => signal.test(theme))).length;
  return themes.length >= 5 && acrossThemes >= 4;
}

function metaPitch(pitch: string) {
  const copy = normalized(pitch);
  return /^(?:a |an |this is a |this |one )?(?:portrait led |short |long |in depth )?(?:story about|feature on|piece on|look at|deep dive into|survey of|exploration of)\b/.test(copy) ||
    /\b(?:the (?:hook|angle|human stake|strongest angle|unexpected detail) is|the source text says|this (?:story|feature) (?:is about|starts from|explores)|a pauta e sobre|o gancho e|o recorte e|esta materia aborda|un reportaje sobre|un articulo sobre|un reportage sur)\b/.test(copy);
}

function weakHeadline(title: string) {
  const wording = normalized(title);
  return title.length > 105 || wording.split(' ').length > 18 ||
    /^(?:a brief history of|exploring (?:the|how)|inside the world of|the enduring legacy of|the untold story of|uma breve historia d[aoe]|explorando (?:o|a|como)|o legado duradouro d[aoe]|una breve historia de|une breve histoire de)\b/.test(wording);
}

export function reviewResult(candidate: ReviewCandidate, assessment: IndependentAssessment | undefined, broad = false) {
  const score = assessment ? Object.values(assessment.scores).reduce((sum, level) => sum + level, 0) : 0;
  // A good overall score cannot compensate for an unsupported revelation or a generic cover.
  if (!assessment || assessment.decision === 'HOLD') return { decision: 'HOLD' as const, score };
  const { accessibility, novelty, specificity, taste, visualStrength, photoFeasibility, shareability } = assessment.scores;
  if (assessment.decision === 'REJECT' || score < minimumScore ||
      [accessibility, novelty, visualStrength, specificity, taste].some(value => value < 2)) {
    return { decision: 'REJECT' as const, score };
  }
  if (broad && !assessment.classification) return { decision: 'HOLD' as const, score };
  if (metaPitch(candidate.idea.commission.pitch) || weakHeadline(candidate.idea.title)) return { decision: 'HOLD' as const, score };
  const source = assessment.verifiedSource;
  if (!source) return { decision: 'HOLD' as const, score };
  const supported = candidate.evidence.some(item => item.excerpt && item.url === source) ||
    Boolean(assessment.verifiedBySearch && candidate.idea.sources.some(entry => entry.url === source));
  if (!supported || photoFeasibility === 0) return { decision: 'HOLD' as const, score };
  const standout = score >= excellentScore && [novelty, specificity, taste, shareability].every(value => value === 3) && photoFeasibility >= 2;
  return { decision: 'PASS' as const, score, source, standout };
}

const coverage = { ready: 5, exact: 3, research: 1, lead: 0, limited: -2, unavailable: -2 };
export const excellent = (entry: ReviewedIdea) => entry.standout ?? entry.score >= excellentScore;
export const hasPhoto = ({ idea }: ReviewedIdea) => idea.visuals.check === 'ready' || idea.visuals.check === 'exact';
export const projectLed = ({ commission }: PitchedIdea) => commission.format === 'project' || commission.sketch.grain === 'project';

export function batchDiversity(selected: ReviewedIdea[]) {
  const entries = selected.map(({ idea }) => historyForIdea(idea));
  return {
    pitches: selected.length,
    pillars: new Set(entries.map(entry => entry.pillar)).size,
    eras: new Set(entries.map(entry => entry.era)).size,
    sourceOrigins: new Set(entries.flatMap(entry => entry.source || [])).size,
    projects: selected.filter(({ idea }) => projectLed(idea)).length,
    photography: entries.filter(entry => entry.pillar === 'photography').length,
  };
}

export function selectIdeas(reviewed: ReviewedIdea[], history: DiscoveryHistory[], broad: boolean) {
  const recent = new Set(history.slice(0, 8).flatMap(item => item.source || []));
  const pool = reviewed.map(entry => {
    const { idea, score } = entry;
    const identity = historyForIdea(idea);
    const rank = score + coverage[idea.visuals.check ?? 'limited'] + (idea.visuals.coverQuality || 0) / 5 -
      (identity.source && recent.has(identity.source) ? 2 : 0);
    return { entry, identity, sketch: idea.commission.sketch, format: idea.commission.format, project: projectLed(idea), rank };
  }).sort((a, b) => b.rank - a.rank);
  type Candidate = typeof pool[number];
  const historicalCap = Math.max(1, Math.floor(shortlistSize * policy.maximumHistoricalShare));
  const timelyCap = Math.max(1, Math.floor(shortlistSize * policy.maximumTimelyShare));
  const repeats = (candidate: Candidate, selected: Candidate[]) => selected.some(prior => repeatedStory(candidate.entry.idea, prior.identity));
  if (!broad) {
    const selected: Candidate[] = [];
    for (const candidate of pool) {
      if (!repeats(candidate, selected)) selected.push(candidate);
      if (selected.length === shortlistSize) break;
    }
    return selected.map(candidate => candidate.entry);
  }

  function fits(candidate: Candidate, selected: Candidate[]) {
    const { identity, sketch, format, project } = candidate;
    const samePillar = selected.filter(item => item.sketch.pillar === sketch.pillar).length;
    return !repeats(candidate, selected) &&
      (!identity.source || !selected.some(item => item.identity.source === identity.source)) &&
      (!project || !selected.some(item => item.project)) &&
      samePillar < (sketch.pillar === 'photography' ? 1 : 2) &&
      selected.filter(item => item.format === format).length < 3 &&
      (sketch.era !== 'historical' || selected.filter(item => item.sketch.era === 'historical').length < historicalCap) &&
      (!sketch.timely || selected.filter(item => item.sketch.timely).length < timelyCap);
  }

  // At most eight reviewed pitches come from the two commissioning passes.
  // Compare valid shortlists so one strong pitch cannot block a better mix.
  let best: Candidate[] = [];
  let bestBeatCount = -1;
  let bestQuality = -Infinity;
  function compare(index: number, selected: Candidate[]) {
    const beats = Math.min(3, new Set(selected.map(item => item.sketch.pillar)).size);
    const eras = new Set(selected.map(item => item.sketch.era)).size;
    const grains = new Set(selected.map(item => item.sketch.grain)).size;
    const quality = Math.min(eras, 2) * 3 + grains +
      selected.reduce((sum, item) => sum + item.rank, 0) + (selected.some(item => excellent(item.entry)) ? 4 : 0);
    const sameBreadth = beats === bestBeatCount && selected.length === best.length;
    const moreBreadth = beats > bestBeatCount || (beats === bestBeatCount && selected.length > best.length);
    if (moreBreadth || (sameBreadth && quality > bestQuality)) {
      best = selected;
      bestBeatCount = beats;
      bestQuality = quality;
    }
    if (selected.length === shortlistSize) return;
    for (let next = index; next < pool.length; next++) {
      if (fits(pool[next], selected)) compare(next + 1, [...selected, pool[next]]);
    }
  }
  compare(0, []);
  return best.map(candidate => candidate.entry);
}

export function wideningFor(selected: ReviewedIdea[], broad: boolean): Widening | null {
  const pillars = new Set(selected.map(({ idea }) => idea.commission.sketch.pillar));
  const eras = new Set(selected.map(({ idea }) => idea.commission.sketch.era));
  const hasReusableCover = selected.some(({ idea }) => idea.visuals.check === 'ready');
  const sufficient = selected.length >= 3 && (broad ? hasReusableCover : selected.some(hasPhoto)) &&
    (!broad || (pillars.size >= 3 && eras.size >= 2 && selected.some(excellent)));
  if (sufficient) return null;
  return {
    pillars: broad ? editorialPillars.filter(pillar => !pillars.has(pillar)) : [],
    eras: broad ? editorialEras.filter(era => !eras.has(era)) : [],
    avoidSources: [...new Set(selected.flatMap(({ idea }) => historyForIdea(idea).source || []))],
    alreadyHasProject: broad && selected.some(({ idea }) => projectLed(idea)),
    needsReusableCover: !hasReusableCover,
  };
}
