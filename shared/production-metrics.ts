export type ProductionMetrics = {
  shortlisted: number; selected: number; completed: number;
  relevant: number; eligible: number;
  failures: { source: number; file: number; resolution: number; relevance: number; reuse: number };
  knownUsd: number;
  spend: { perIdea: number | null; perRelevant: number | null; perEligible: number | null; perPackage: number | null };
};
