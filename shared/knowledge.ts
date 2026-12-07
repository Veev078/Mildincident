import { z } from 'zod';

export const knowledgeUses = ['discovery', 'photography', 'writing', 'music'] as const;
export type KnowledgeUse = typeof knowledgeUses[number];
export const knowledgeInput = z.object({
  title: z.string().trim().min(1).max(100),
  kind: z.enum(['mechanism', 'evidence', 'example', 'source', 'experiment', 'language']),
  basis: z.enum(['editorial guidance', 'documented evidence', 'hypothesis']),
  note: z.string().trim().min(1).max(720),
  provenance: z.string().trim().min(1).max(220),
  limitations: z.string().trim().max(300),
  confidence: z.enum(['low', 'medium', 'high']),
  uses: z.array(z.enum(knowledgeUses)).min(1).max(4),
  tags: z.array(z.string().trim().min(1).max(40)).max(12),
}).strict();
export type KnowledgeInput = z.infer<typeof knowledgeInput>;
export type KnowledgeEntry = KnowledgeInput & { id: string; scope: string; updatedAt: string };
export const knowledgeScope = z.enum(['universal', 'publication', 'preset']);
