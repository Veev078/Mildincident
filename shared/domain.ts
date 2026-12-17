import type { PublicationSettings } from './publications.ts';
import type { OperationCost } from './api-usage.ts';
import { z } from 'zod';
import type { Reaction, TasteContext } from './taste.ts';

export const text = (max: number) => z.string().trim().min(1).max(max);
export const httpsUrl = z.string().max(1800).url().refine(value => {
  const url = new URL(value);
  return url.protocol === 'https:' && !url.username && !url.password && !url.port;
}, 'Use an HTTPS URL');
export const identifier = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
export const sourceSchema = z.object({ title: text(220), url: httpsUrl, evidence: text(1600) });
export const leadSchema = z.object({ url: httpsUrl, note: text(300) });
export const storyFormats = {
  'hidden-detail': 'Hidden detail or origin', 'visual-mystery': 'Visual mystery', parallel: 'Parallel',
  'myth-correction': 'Myth correction', roundup: 'Curated roundup', anniversary: 'Anniversary',
  object: 'One object, one story', geography: 'Cultural geography', project: 'Creative project',
} as const;
export const storyFormat = z.enum(Object.keys(storyFormats) as [keyof typeof storyFormats, ...(keyof typeof storyFormats)[]]);
export type StoryFormat = z.infer<typeof storyFormat>;
const subjectKind = z.enum(['event', 'artwork', 'person', 'collection', 'place', 'object']);
export const storyItem = z.object({
  subject: text(180), kind: subjectKind, date: text(100), place: text(140), aliases: z.array(text(140)).max(5),
  evidenceUrls: z.array(httpsUrl).min(1).max(3),
});
const score = z.number().int().min(0).max(4);
export const editorialPillars = [
  'music', 'design', 'street-culture', 'fashion', 'photography', 'art', 'film', 'digital-life',
  'everyday-life', 'sport', 'technology', 'performance',
] as const;
export const editorialEras = ['historical', 'contemporary', 'emerging', 'evergreen'] as const;
export const editorialGrains = ['object', 'incident', 'ritual', 'creative-decision', 'project', 'specific-connection', 'person-in-a-moment'] as const;
export const editorialSketchSchema = z.object({
  pillar: z.enum(editorialPillars),
  era: z.enum(editorialEras),
  timely: z.boolean(),
  subjectFamily: text(110),
  grain: z.enum(editorialGrains),
  familiarEntry: text(170),
  revelation: text(280),
  relevance: text(220),
  livingElement: text(170).nullable(),
  coverQuestion: text(170),
  imageMaker: text(140).nullable(),
  hingeSources: z.array(httpsUrl).min(1).max(2),
});
export const commissionSchema = z.object({
  format: storyFormat, pitch: text(540), cover: text(230),
  scores: z.object({ curiosity: score, accessibility: score, visual: score, relevance: score, narrative: score, evidence: score }).optional(),
  sketch: editorialSketchSchema.optional(),
  items: z.array(storyItem).max(5),
});
export const coverCheck = z.enum(['ready', 'exact', 'research', 'lead', 'limited', 'unavailable']);
export const ideaSchema = z.object({
  title: text(170),
  angle: text(1100),
  detail: text(360).optional(),
  why: text(360).optional(),
  subject: text(180),
  kind: subjectKind,
  commission: commissionSchema.optional(),
  date: text(100),
  place: text(140),
  aliases: z.array(text(140)).max(5),
  context: z.array(text(120)).max(6),
  sources: z.array(sourceSchema).min(1).max(6),
  visuals: z.object({
    note: text(500),
    leads: z.array(leadSchema).max(5),
    strength: z.enum(['strong', 'promising', 'limited']),
  }),
});
export const directionSchema = z.string().trim().max(500);
export const captionSchema = z.string().max(2200);
export const frameSchema = z.enum(['portrait', 'square', 'landscape']);
export const focusSchema = z.object({ x: z.number().int().min(0).max(100), y: z.number().int().min(0).max(100) });
export const compositionSchema = z.object({
  style: z.enum(['cover', 'overlay', 'text']),
  headline: text(120),
  label: z.string().trim().max(55),
  position: z.enum(['top', 'center', 'bottom']),
  alignment: z.enum(['left', 'center', 'right']),
  size: z.enum(['small', 'medium', 'large']),
  contrast: z.enum(['paper', 'ink']),
}).strict();
export const slideSchema = z.object({ id: identifier, ...focusSchema.shape, fit: z.literal('contain').optional(), composition: compositionSchema.optional() });
export const mediaSchema = z.object({
  frame: frameSchema,
  slides: z.array(slideSchema).max(10).refine(slides => new Set(slides.map(s => s.id)).size === slides.length, 'Remove repeated photographs.'),
});
export const permissionSchema = z.object({
  url: httpsUrl, holder: text(180), grant: z.string().trim().min(40).max(1100),
});
export const privatePermissionSchema = z.object({
  kind: z.literal('private'), channel: z.enum(['email', 'direct-message']), holder: text(180),
  grant: z.string().trim().min(40).max(3000), attribution: text(230),
  use: z.enum(['organic', 'organic-and-paid']), receivedOn: z.iso.date(), expiresOn: z.iso.date().nullable(),
  verifiedSender: z.literal(true),
}).strict();
export type Idea = z.infer<typeof ideaSchema> & {
  batch?: string;
  batchRank?: number;
  fromDiscovery?: true;
  visuals: { check?: z.infer<typeof coverCheck>; preview?: string; hasPreview?: boolean; previewAlt?: string; coverCredit?: string; coverSource?: string; coverQuality?: number; readyCount?: number };
};
export type EditorialSketch = z.infer<typeof editorialSketchSchema>;
export type PitchedIdea = Idea & {
  commission: Omit<z.infer<typeof commissionSchema>, 'scores' | 'sketch'> & { sketch: EditorialSketch };
};
export const creativeReference = z.object({
  source: text(240), observedOn: z.string().date(), audience: text(180),
  observation: text(700), metrics: z.string().trim().max(300),
  hypothesis: text(500), confidence: z.enum(['low', 'medium', 'high']),
  experiment: text(420), active: z.boolean(),
}).strict();
export type CreativeReference = z.infer<typeof creativeReference> & { revision: number };
export type CreativeGuidance = Pick<CreativeReference, 'revision' | 'audience' | 'hypothesis' | 'confidence' | 'experiment'>;
export const discoveryPreferences = ['automatic', 'visual-first', 'story-first'] as const;
export type DiscoveryPreference = typeof discoveryPreferences[number];
export type DiscoveryRequest = {
  brandId?: string;
  preset: Preset; direction: string; previous: string[]; format?: StoryFormat; guidance?: CreativeGuidance;
  referenceGuidance?: CreativeGuidance[];
  preference?: DiscoveryPreference;
  history?: DiscoveryHistory[];
  taste?: TasteContext;
};
export type DiscoveryHistory = {
  subject: string; title?: string; aliases?: string[]; family?: string; source?: string; declined?: boolean;
  pillar?: string; era?: string; approved?: boolean; coverSource?: string;
};
export const captionBasisSchema = z.enum(['provisional', 'photos', 'manual']);
export type CaptionBasis = z.infer<typeof captionBasisSchema>;
export const captionLengths = ['adaptive', 'short', 'standard', 'long'] as const;
export type Source = z.infer<typeof sourceSchema>;
export type Frame = z.infer<typeof frameSchema>;
export type Slide = z.infer<typeof slideSchema>;
export type Composition = z.infer<typeof compositionSchema>;
export const textSlide = (slide: Slide) => slide.composition?.style === 'text';
export type Media = z.infer<typeof mediaSchema>;
export type PermissionInput = z.infer<typeof permissionSchema>;
export type PrivatePermissionInput = z.infer<typeof privatePermissionSchema>;
export type StoryStatus = 'candidate' | 'approved' | 'declined';
export type Relevance = 'exact' | 'contextual' | 'uncertain' | 'rejected';
export type RightsStatus = 'ready' | 'research' | 'attention';

export const visualMedia = {
  photograph: 'Photograph', archival: 'Historical photograph', 'film-still': 'Film still', 'press-image': 'Production or press image',
  artwork: 'Artwork or installation', fashion: 'Fashion editorial', campaign: 'Campaign or advertisement', print: 'Poster or printed page',
  illustration: 'Illustration or drawing', digital: 'Digital artifact', social: 'Social media artifact', product: 'Product image',
  design: 'Design sketch or render', evidence: 'Map or evidence graphic',
} as const;
export type VisualMedia = keyof typeof visualMedia;
export type VisualRelation = { role: 'primary' | 'supporting' | 'reference'; subject: string; basis: string;
  contribution?: 'documentary' | 'context' | 'culture' | 'comparison' | 'illustration'; };

export const contentLanguages = { en: 'English', 'pt-BR': 'Português (Brasil)', es: 'Español', fr: 'Français' } as const;
export const languageSchema = z.enum(['en', 'pt-BR', 'es', 'fr']);
export const presetInput = z.object({
  name: text(70), niche: text(220), audience: text(220),
  topics: z.array(text(100)).min(1).max(12), exclusions: z.array(text(140)).max(12),
  geography: z.string().trim().max(140), era: z.string().trim().max(140),
  tone: text(300), storytelling: text(360), visual: text(420),
  music: text(280), musicEra: z.string().trim().max(140),
  language: languageSchema, researchLanguages: z.array(languageSchema).max(4).refine(items => new Set(items).size === items.length),
}).strict();
export type PresetInput = z.infer<typeof presetInput>;
export type Preset = PresetInput & { id: string; revision: number };
export type CaptionOptions = {
  selection?: string; direction?: string; length?: typeof captionLengths[number]; guidance?: CreativeGuidance; mode?: 'draft' | 'rewrite' | 'hook';
  referenceGuidance?: CreativeGuidance[];
  preference?: DiscoveryPreference;
  current?: string; photos?: Asset[];
  taste?: TasteContext;
};
export const musicDirections = ['overall', 'cultural', 'contemporary', 'nostalgic', 'contrast'] as const;
export type MusicDirection = typeof musicDirections[number];
export type MusicTrack = {
  id: string; artist: string; title: string; year: string; mood: string; rationale: string;
  url: string | null; source: 'musicbrainz' | 'apple' | 'editor' | 'fixture'; direction?: MusicDirection;
};
export type MusicChoice = { kind: 'open' | 'none' } | { kind: 'track'; track: MusicTrack; note: string };
export type StepName = 'photos' | 'caption' | 'music';
export type StepState = { status: 'pending' | 'running' | 'ready' | 'kept' | 'failed'; message: string };
export type Preparation = { id: string; steps: Record<StepName, StepState>; updatedAt: string };
export const preparationActive = (preparation?: Preparation | null) => Boolean(
  preparation && Object.values(preparation.steps).some(step => step.status === 'pending' || step.status === 'running'),
);
export const preparationBlocksHandoff = (preparation?: Preparation | null) => Boolean(
  preparation && ([preparation.steps.photos, preparation.steps.caption]).some(step => step.status === 'pending' || step.status === 'running'),
);
export type Creative = {
  tracks: MusicTrack[]; music: MusicChoice; preparation: Preparation | null; captionBasis?: CaptionBasis;
  captionForCarousel?: string;
  musicForCarousel?: string;
  savedForLater: boolean; skipReason: string;
};
export const emptyCreative = (): Creative => ({
  tracks: [], music: { kind: 'open' }, preparation: null, savedForLater: false, skipReason: '',
});
export type Brand = { id: string; name: string };
export type RightsEvidence = {
  kind: 'item-record' | 'image-object' | 'permission' | 'private-grant' | 'owned-upload' | 'lead';
  url: string;
  license: string;
  statement: string;
  flags: string[];
  checkedAt: string;
  preview?: { scope: 'private-thumbnail'; url: string; statement: string };
  privateGrant?: {
    holder: string; recipient: string; assetHash: string; channel: 'email' | 'direct-message';
    use: 'organic' | 'organic-and-paid'; attribution: string; receivedOn: string; expiresOn: string | null;
  };
};
export type PhotoEvidence = {
  source: string;
  sourceName: string;
  imageUrl: string | null;
  creator: string;
  creditRole?: 'courtesy';
  creatorContact?: string;
  permissionPendingAt?: string;
  dismissed?: boolean;
  date: string;
  title: string;
  description: string;
  relevance: Relevance;
  matchNote: string;
  itemSubject?: string;
  catalogueItem?: string;
  documentedCollection?: string;
  originalRecord?: string;
  pageContextOnly?: boolean;
  verifiedContext?: string;
  sourceTitle?: string;
  articleFrame?: { caption: string; context: string; publishedOn: string; citedOnly?: true };
  productionTitle?: string;
  visualType?: VisualMedia;
  visualRelation?: VisualRelation;
  medium?: 'digital-artifact' | 'concept-render';
  fileState?: 'unavailable' | 'source-only' | 'unverified' | 'small' | 'native' | 'verified';
  originalSize?: { width: number; height: number };
  previewAllowed?: boolean;
  vision: boolean;
  visualScore: number;
  visualFocus?: { x: number; y: number };
  visualDetail?: string;
  visualEdit?: string;
  viewpoint: string;
  rights: RightsEvidence;
};
export type Rights = {
  status: RightsStatus;
  label: string;
  reason: string;
  credit: string;
  edits: boolean;
};
export type Asset = PhotoEvidence & {
  id: string;
  width: number;
  height: number;
  hasImage: boolean;
  hasPreview?: boolean;
  eligibility: Rights;
};
export type Story = {
  id: string;
  brandId: string;
  presetId: string;
  preset: Preset;
  direction: string;
  status: StoryStatus;
  idea: Idea;
  caption: string;
  media: Media;
  creative: Creative;
  revision: number;
  createdAt: string;
  updatedAt: string;
  trashedAt?: string;
  feedback?: Reaction;
  handoffState?: ReceiptState;
};
export type ReceiptState = 'preparing' | 'sending' | 'unknown' | 'rejected' | 'verified';
export type Receipt = {
  state: ReceiptState;
  postId: string | null;
  expectedRevision: number;
  message: string;
  checkedAt: string;
  fixture: boolean;
};
export type Workspace = {
  story: Story;
  assets: Asset[];
  receipt: Receipt | null;
  approvedCaption: string | null;
  photoResearch?: PhotoResearchProgress;
  apiUsage?: OperationCost[];
};
export type PhotoResearchProgress = {
  state: 'running' | 'interrupted' | 'complete'; completed: number; total?: number; message: string; feedback?: ResearchFeedback; engine?: number;
};
export type Bootstrap = {
  fixture: boolean;
  brands: Array<Brand & { draftTarget: string | null; settings?: PublicationSettings }>;
  presets: Preset[];
  providers: { research: boolean; vision: boolean; caption: boolean; draft: boolean; music: boolean };
};
export type ResearchFeedback = {
  queries: string[];
  examined: number;
  duplicates: number;
  unavailable: string[];
  reused?: number;
  shots?: string[];
  indexes?: Array<{ provider: string; results: number; pages: number; ms: number; outcome: string;
    originals?: number; strong?: number; downloaded?: number; matched?: number; previews?: number; eligible?: number }>;
  stages?: { pageFailures: number; records: number; downloaded: number; imageFailures: number; undersized: number;
    visionChecks: number; visionFailures: number; exact: number; ready: number; previews?: number; busy?: number;
    contextual?: number; reuseBlocked?: number; rejected?: number; visualIndexMatches?: number; variantFetches?: number;
    catalogueMatches?: number; elapsedMs?: number; candidateRecords?: number;
    matchingRecords?: number; skippedSmall?: number; knownFiles?: number; origins?: number; supporting?: number;
    references?: number; noOriginal?: number; lowVisualQuality?: number; previewWithheld?: number; contextOnly?: number };
};
