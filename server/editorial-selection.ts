import { z } from 'zod';
import policy from '../config/editorial.json' with { type: 'json' };
import { editorialEras, editorialGrains, editorialPillars, httpsUrl, text, type DiscoveryHistory, type DiscoveryRequest, type PitchedIdea } from '../shared/domain.ts';
import { brazilPublication } from '../shared/publications.ts';
import { presets, startingPresets } from './config.ts';
import { normalized } from './providers/sources.ts';

export const reviewVersion = 'editorial-review-v4';
export const shortlistSize = 5;
export const reviewBatchSize = 8;
const minimumScore = 15;
const excellentScore = 24;
const level = z.number().int().min(0).max(3);

export const scoutingPathways = ['story-first', 'image-first', 'creator-first', 'collection-first'] as const;
const mechanism = z.enum([
  'familiar-backstory', 'visual-find', 'shared-nostalgia', 'disappearing-practice', 'rescue',
  'emergence', 'crossover', 'creative-decision', 'everyday-behavior', 'creator-archive', 'curated-finds', 'documented-future',
]);
export const scoutLeadSchema = z.object({
  subject: text(150), family: text(110), detail: text(250), source: httpsUrl,
  visualSource: httpsUrl.nullable(), visual: text(180).nullable(),
  pillar: z.enum(editorialPillars), era: z.enum(editorialEras), mechanism, pathway: z.enum(scoutingPathways),
});
export type ScoutLead = z.infer<typeof scoutLeadSchema>;
export const discoveryDirectionSchema = z.object({ query: text(100), pillar: z.enum(editorialPillars) });
export type DiscoveryDirection = z.infer<typeof discoveryDirectionSchema>;
export type ScoutPlan = {
  pathways: ReadonlyArray<typeof scoutingPathways[number]>; pillars: string[]; limit: number;
  sources: ReturnType<typeof import('./discovery-sources.ts').discoverySources>;
};

export const assessmentSchema = z.object({
  id: z.number().int().min(1).max(reviewBatchSize),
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
  reason: text(420),
  rescue: text(320).nullable(),
});
export type Assessment = z.infer<typeof assessmentSchema>;
export type IndependentAssessment = Assessment & { verifiedBySearch?: boolean };
export type ReviewCandidate = {
  id: number;
  idea: PitchedIdea;
  evidence: Array<{ url: string; excerpt: string | null }>;
  inspectedFrame?: { source: string; title: string; creator: string; date: string; observation: string };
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

function sameLead(lead: ScoutLead, previous: DiscoveryHistory) {
  const names = [previous.subject, previous.title || '', ...(previous.aliases || [])];
  if (names.some(name => closeWording(lead.subject, name))) return true;
  if (!previous.family || !closeWording(lead.family, previous.family)) return false;
  const existing = keyWords(previous.subject);
  const identity = keyWords(lead.subject);
  const overlap = [...identity].filter(word => existing.has(word)).length;
  return overlap >= 2 && overlap / Math.min(existing.size, identity.size) >= .65;
}

export function screenLeads(leads: ScoutLead[], history: DiscoveryHistory[]) {
  const selected: ScoutLead[] = [];
  const urls = new Map<string, number>();
  // A scout entry is a lead, not a grounded idea. Only inspect its language and cited route here.
  const ranked = [...leads].sort((a, b) => Number(Boolean(b.visualSource && b.visual)) - Number(Boolean(a.visualSource && a.visual)));
  for (const lead of ranked) {
    const url = new URL(lead.source);
    const page = url.host + url.pathname.replace(/\/$/, '') + url.search;
    if (url.pathname === '/' || (urls.get(page) || 0) >= 2 || weakHeadline(lead.subject) || metaPitch(lead.detail) ||
        history.some(previous => sameLead(lead, previous)) || selected.some(previous => sameLead(lead, previous))) continue;
    selected.push(lead);
    urls.set(page, (urls.get(page) || 0) + 1);
  }
  return selected;
}

export function developmentLeads(leads: ScoutLead[], maximum: number, broad: boolean, widen?: Widening) {
  const counts = new Map<string, number>();
  const keys = (lead: ScoutLead) => [sourceHost(lead.source), lead.pathway, lead.mechanism, lead.era, lead.pillar];
  const weights = broad ? [5, 2, 2, 2, 3] : [4, 2, 2, 0, 0];
  const rank = (lead: ScoutLead) => Number(Boolean(lead.visualSource && lead.visual)) * 2 +
    Number(Boolean(widen?.needsReusableCover) && ['image-first', 'collection-first'].includes(lead.pathway)) * 2 +
    Number(widen?.pillars.includes(lead.pillar) || false) * 3 + Number(widen?.eras.includes(lead.era) || false) * 2 -
    keys(lead).reduce((score, key, index) => score + (counts.get(key) || 0) * weights[index], 0);
  const remaining = [...leads];
  const chosen: ScoutLead[] = [];
  while (remaining.length && chosen.length < maximum) {
    const index = remaining.reduce((best, lead, current) => rank(lead) > rank(remaining[best]) ? current : best, 0);
    const [lead] = remaining.splice(index, 1);
    chosen.push(lead);
    for (const key of keys(lead)) counts.set(key, (counts.get(key) || 0) + 1);
  }
  return chosen;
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
  if (direction.trim() || format) return false;
  const current = presets.find(item => item.id === preset.id);
  const localDefault = startingPresets(brazilPublication)[0];
  const defaults = preset.id === localDefault.id ? [current, localDefault] : [current];
  if (defaults.some(profile => profile?.niche === preset.niche && JSON.stringify(profile.topics) === JSON.stringify(preset.topics))) return true;
  if (current && current.niche !== preset.niche) return false;
  const themes = preset.topics.map(normalized);
  const acrossThemes = broadTopicSignals.filter(signal => themes.some(theme => signal.test(theme))).length;
  return themes.length >= 5 && acrossThemes >= 4;
}

function metaPitch(pitch: string) {
  const copy = normalized(pitch);
  return /^(?:a |an |this is a |this |one )?(?:portrait led |short |long |in depth )?(?:story about|feature on|piece on|look at|deep dive into|survey of|exploration of)\b/.test(copy) ||
    /\b(?:the (?:hook|angle|human stake|strongest angle|unexpected detail) is|the source text says|(?:the|this) (?:story|feature) (?:is about|starts from|explores|follows)|a pauta e sobre|o gancho (?:nao )?e|o recorte e|a materia pode|esta materia aborda|un reportaje sobre|un articulo sobre|un reportage sur)\b/.test(copy);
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
  if (!supported || (photoFeasibility === 0 && (novelty !== 3 || taste !== 3))) return { decision: 'HOLD' as const, score };
  const standout = score >= excellentScore && [novelty, specificity, taste, shareability].every(value => value === 3);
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

export function selectIdeas(reviewed: ReviewedIdea[], history: DiscoveryHistory[], broad: boolean, eraScoped = false, prioritiseFrames = false) {
  const recent = new Set(history.slice(0, 8).flatMap(item => item.source || []));
  const pool = reviewed.map(entry => {
    const { idea, score } = entry;
    const identity = historyForIdea(idea);
    const rank = score + (prioritiseFrames && idea.visuals.check === 'ready' ? 8 + Math.min(2, Math.max(0, (idea.visuals.readyCount || 0) - 1)) : 0) +
      coverage[idea.visuals.check ?? 'limited'] + (idea.visuals.coverQuality || 0) / 5 -
      (identity.source && recent.has(identity.source) ? 2 : 0);
    return { entry, identity, sketch: idea.commission.sketch, format: idea.commission.format, project: projectLed(idea), rank };
  }).sort((a, b) => b.rank - a.rank);
  type Candidate = typeof pool[number];
  const historicalTarget = Math.max(2, Math.ceil(shortlistSize * policy.maximumHistoricalShare));
  const timelyTarget = Math.max(1, Math.floor(shortlistSize * policy.maximumTimelyShare));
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
    const sameSource = selected.filter(item => item.identity.source === identity.source);
    const sourcePage = candidate.entry.idea.commission.sketch.hingeSources[0];
    return !repeats(candidate, selected) &&
      (!identity.source || (sameSource.length < 2 && sameSource.every(item => item.sketch.pillar !== sketch.pillar &&
        item.entry.idea.commission.sketch.hingeSources[0] !== sourcePage))) &&
      (!project || !selected.some(item => item.project)) &&
      samePillar < (sketch.pillar === 'photography' ? 1 : 2) &&
      selected.filter(item => item.format === format).length < 3;
  }

  // Keep alternatives at each shortlist size. This preserves diversity when a high
  // individual score consumes a shared source or photography slot, with a fixed search bound.
  type Batch = { entries: Candidate[]; beats: number; quality: number; covers: number };
  const order = (a: Batch, b: Batch) => Math.min(4, b.entries.length) - Math.min(4, a.entries.length) ||
    (prioritiseFrames ? b.covers - a.covers : 0) || b.beats - a.beats || b.entries.length - a.entries.length || b.quality - a.quality;
  const batch = (entries: Candidate[]): Batch => ({
    entries, covers: Math.min(2, entries.filter(({ entry }) => entry.idea.visuals.check === 'ready').length), beats: Math.min(3, new Set(entries.map(item => item.sketch.pillar)).size),
    quality: Math.min(2, new Set(entries.map(item => item.sketch.era)).size) * 3 +
      new Set(entries.map(item => item.sketch.grain)).size + entries.reduce((sum, item) => sum + item.rank, 0) +
      new Set(entries.map(item => item.identity.source)).size * 4 +
      Number(entries.some(item => excellent(item.entry))) * 4 -
      (eraScoped ? 0 : Math.max(0, entries.filter(item => item.sketch.era === 'historical').length - historicalTarget) * 5) -
      Math.max(0, entries.filter(item => item.sketch.timely).length - timelyTarget) * 3,
  });
  const buckets: Batch[][] = Array.from({ length: shortlistSize + 1 }, () => []);
  buckets[0].push(batch([]));
  for (const candidate of pool) {
    for (let size = shortlistSize; size > 0; size--) {
      const extended = buckets[size - 1].filter(prior => fits(candidate, prior.entries))
        .map(prior => batch([...prior.entries, candidate]));
      buckets[size] = [...buckets[size], ...extended].sort(order).slice(0, 24);
    }
  }
  return buckets.flat().sort(order)[0].entries.map(candidate => candidate.entry);
}

export function wideningFor(selected: ReviewedIdea[], broad: boolean, eraScoped = false, prioritiseFrames = false): Widening | null {
  const pillars = new Set(selected.map(({ idea }) => idea.commission.sketch.pillar));
  const eras = new Set(selected.map(({ idea }) => idea.commission.sketch.era));
  const hasReusableCover = selected.filter(({ idea }) => idea.visuals.check === 'ready').length >= (broad && prioritiseFrames ? 2 : 1);
  const sufficient = selected.length >= (broad ? 4 : 3) && (broad ? hasReusableCover : selected.some(hasPhoto)) &&
    (!broad || (pillars.size >= 3 && (eraScoped || eras.size >= 2) && selected.some(excellent)));
  if (sufficient) return null;
  return {
    pillars: broad ? editorialPillars.filter(pillar => !pillars.has(pillar)) : [],
    eras: broad && !eraScoped ? editorialEras.filter(era => !eras.has(era)) : [],
    avoidSources: [...new Set(selected.flatMap(({ idea }) => historyForIdea(idea).source || []))],
    alreadyHasProject: broad && selected.some(({ idea }) => projectLed(idea)),
    needsReusableCover: !hasReusableCover,
  };
}
