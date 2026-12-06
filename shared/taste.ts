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
export type TasteRevision = { revision: number; active: boolean; directions: TasteDirections; references: string[]; savedAt: string };
export type TasteSignals = {
  likes: number; passes: number; prefer: string[]; avoid: string[]; references: number;
  craft: string[]; mechanisms: string[];
};
export type TasteContext = { directions: Array<{ scope: z.infer<typeof tasteScope>; guidance: TasteDirections }>; observed: TasteSignals };
