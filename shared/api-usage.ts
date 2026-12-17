export const usageOperations = {
  discovery: 'Story discovery',
  photos: 'Photo research',
  caption: 'Caption',
  translation: 'Private translation',
  music: 'Music suggestions',
  'music-verify': 'Music catalogue check',
  'photo-intake': 'Photo intake',
  'source-intake': 'Story source research',
  'reference-intake': 'Creative reference research',
  'profile-draft': 'Creative profile draft',
  'pdf-import': 'PDF import',
  verification: 'Development verification',
} as const;

export type UsageOperation = keyof typeof usageOperations;
export type UsageOutcome = 'running' | 'success' | 'partial' | 'failed' | 'interrupted';
export type SpendingLimits = { dailyUsd: number | null; monthlyUsd: number | null };

export type SpendingBlock = {
  period: 'daily' | 'monthly' | 'verification';
  limitUsd: number;
  countedUsd: number;
  inFlightUsd: number;
  requestedUsd: number;
};

export type OperationCost = {
  blockedBy?: SpendingBlock;
  operation: UsageOperation;
  outcome: UsageOutcome;
  errorCode: string | null;
  requests: number;
  rejectedRequests: number;
  estimatedUsd: number | null;
  knownUsd: number;
  missingUsage: number;
  unknownModels: string[];
};

export type UsageActivity = OperationCost & {
  id: string;
  startedAt: string;
  presetId: string | null;
  brandId: string | null;
  durationMs: number | null;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  webSearches: number;
  estimatedSearchResponses: number;
  models: string[];
};

export type UsageTotals = {
  knownUsd: number;
  operations: number;
  incompleteOperations: number;
  averageUsd: number | null;
};

export type UsagePeriod = UsageTotals & {
  limitUsd: number | null;
  guardedUsd: number;
  warning: 50 | 80 | 100 | null;
};

export type UsageDashboard = {
  daily: UsagePeriod;
  monthly: UsagePeriod;
  inFlightUsd: number;
  limits: SpendingLimits;
  breakdown: Array<UsageTotals & { operation: UsageOperation; requests: number; webSearches: number }>;
  recent: UsageActivity[];
};
