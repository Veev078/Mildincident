import type { KnowledgeEntry } from './knowledge.ts';
import { z } from 'zod';

export const tasteScope = z.enum(['universal', 'brand', 'preset']);
export const reactionInput = z.object({
  reaction: z.enum(['like', 'pass']).nullable(), note: z.string().trim().max(360).default(''),
}).strict();
export type Reaction = z.infer<typeof reactionInput>;
export const tasteDirections = z.object({
  commissioning: z.string().trim().max(420), writing: z.string().trim().max(420),
  photography: z.string().trim().max(420), music: z.string().trim().max(420),
});
export type TasteDirections = z.infer<typeof tasteDirections>;
export const emptyDirections: TasteDirections = { commissioning: '', writing: '', photography: '', music: '' };
export const reportFindings = z.object({
  observations: z.string().trim().min(1).max(520),
  experiment: z.string().trim().min(1).max(420),
  limitations: z.string().trim().min(1).max(420),
});
export const reportSummary = reportFindings.extend({
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/), name: z.string().trim().min(1).max(140),
  pages: z.number().int().positive().max(160),
  sections: z.array(z.object({ first: z.number().int().positive().max(160), last: z.number().int().positive().max(160),
    note: z.string().trim().min(1).max(1700) })).max(39).optional(),
  importedAt: z.iso.datetime().optional(),
}).strict();
export type ReportSummary = z.infer<typeof reportSummary>;
export type ResearchLibraryEntry = ReportSummary & { scope: string; applied: boolean };
export type ReportDraft = Omit<TasteRevision, 'savedAt'> & { duplicates?: string[]; skipped?: string[] };
export type TasteRevision = { revision: number; active: boolean; directions: TasteDirections; references: string[]; reports?: ReportSummary[]; savedAt: string };
export type TasteSignals = {
  likes: number; passes: number; prefer: string[]; avoid: string[]; references: number;
  craft: string[]; mechanisms: string[]; adjustments?: string[];
};
export type TasteContext = {
  publication?: { audience: string; identity: string; music?: string };
  knowledge?: Array<Pick<KnowledgeEntry, 'basis' | 'kind' | 'note' | 'provenance' | 'limitations' | 'confidence'>>;

  directions: Array<{ scope: z.infer<typeof tasteScope>; guidance: TasteDirections }>;
  observed: TasteSignals;
  foundation?: { version: string } & TasteDirections;
};
