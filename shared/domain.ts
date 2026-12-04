import { z } from 'zod';

export const text = (max: number) => z.string().trim().min(1).max(max);
export const httpsUrl = z.string().max(1800).url().refine(value => {
  const url = new URL(value);
  return url.protocol === 'https:' && !url.username && !url.password && !url.port;
}, 'Use an HTTPS URL');
export const identifier = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
export const sourceSchema = z.object({ title: text(220), url: httpsUrl, evidence: text(1600) });
export const leadSchema = z.object({ url: httpsUrl, note: text(300) });
export const ideaSchema = z.object({
  title: text(170),
  angle: text(1100),
  subject: text(180),
  kind: z.enum(['event', 'artwork', 'person', 'collection', 'place', 'object']),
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
export const slideSchema = z.object({ id: identifier, ...focusSchema.shape });
export const mediaSchema = z.object({
  frame: frameSchema,
  slides: z.array(slideSchema).max(10).refine(slides => new Set(slides.map(s => s.id)).size === slides.length, 'Remove repeated photographs.'),
});
export const permissionSchema = z.object({
  url: httpsUrl, holder: text(180), grant: z.string().trim().min(40).max(1100),
});
export type Idea = z.infer<typeof ideaSchema>;
export type Source = z.infer<typeof sourceSchema>;
export type Frame = z.infer<typeof frameSchema>;
export type Slide = z.infer<typeof slideSchema>;
export type Media = z.infer<typeof mediaSchema>;
export type PermissionInput = z.infer<typeof permissionSchema>;
export type StoryStatus = 'candidate' | 'approved' | 'declined';
export type Relevance = 'exact' | 'contextual' | 'uncertain' | 'rejected';
export type RightsStatus = 'ready' | 'research' | 'attention';

export type Preset = {
  id: string; name: string; topics: string[]; tone: string; visual: string; language: string;
};
export type Brand = { id: string; name: string };
export type RightsEvidence = {
  kind: 'item-record' | 'image-object' | 'permission' | 'lead';
  url: string;
  license: string;
  statement: string;
  flags: string[];
  checkedAt: string;
};
export type PhotoEvidence = {
  source: string;
  sourceName: string;
  imageUrl: string | null;
  creator: string;
  date: string;
  title: string;
  description: string;
  relevance: Relevance;
  matchNote: string;
  vision: boolean;
  visualScore: number;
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
  eligibility: Rights;
};
export type Story = {
  id: string;
  brandId: string;
  presetId: string;
  direction: string;
  status: StoryStatus;
  idea: Idea;
  caption: string;
  media: Media;
  revision: number;
  createdAt: string;
  updatedAt: string;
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
};
export type Bootstrap = {
  fixture: boolean;
  brands: Array<Brand & { draftTarget: string | null }>;
  presets: Preset[];
  providers: { research: boolean; vision: boolean; caption: boolean; draft: boolean };
};
export type ResearchFeedback = {
  queries: string[];
  examined: number;
  duplicates: number;
  unavailable: string[];
};
