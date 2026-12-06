import { z } from 'zod';
import { directionSchema, httpsUrl, ideaSchema, text } from './domain.ts';

export const researchMaterial = z.object({
  input: z.string().trim().max(1800).default(''),
  excerpt: z.string().trim().max(16_000).default(''),
  direction: directionSchema.default(''),
}).strict();

export const sourcePitchSchema = z.object({
  title: text(170), subject: text(180), kind: ideaSchema.shape.kind,
  date: text(100).nullable(), place: text(140).nullable(), angle: text(1100),
  evidence: text(600), photoSource: httpsUrl.nullable(),
});

export type SourceDraft = z.infer<typeof sourcePitchSchema> & {
  source: string | null;
  sourceTitle: string;
  basis: 'public page' | 'supplied material';
};

export const referencePitchSchema = z.object({
  observation: text(700), hypothesis: text(500), experiment: text(420),
  observedOn: z.string().date().nullable(),
});

export const referenceDraftSchema = referencePitchSchema.extend({
  source: text(240), audience: text(180), metrics: z.string().trim().max(300),
  confidence: z.enum(['low', 'medium', 'high']),
  basis: z.enum(['public page', 'supplied material', 'editor note', 'saved reference']),
});
export type ReferenceDraft = z.infer<typeof referenceDraftSchema>;
export type ReferenceEntry = ReferenceDraft & {
  id: string; revision: number; presetId: string | null; active: boolean; savedAt: string;
};
