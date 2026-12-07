export type ModelUsage = {
  requests: number; responsesWithUsage: number;
  webSearchCalls: number; searchRequests: number; estimatedSearchResponses: number;
  inputTokens: number; cachedInputTokens: number; outputTokens: number; reasoningTokens: number;
};

export type OpenAIUsage = ModelUsage & { models: Record<string, ModelUsage> };

export const emptyModelUsage = (): ModelUsage => ({
  requests: 0, responsesWithUsage: 0, webSearchCalls: 0, searchRequests: 0, estimatedSearchResponses: 0,
  inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, reasoningTokens: 0,
});

export function recordModelUsage(usage: OpenAIUsage, model: string, delta: Partial<ModelUsage>) {
  const modelUsage = usage.models[model] ??= emptyModelUsage();
  for (const [metric, value] of Object.entries(delta) as [keyof ModelUsage, number][]) {
    usage[metric] += value;
    modelUsage[metric] += value;
  }
}

// Standard public rates. Workspace billing records remain authoritative.
const miniModels = new Set(['gpt-5.4-mini', 'gpt-5.4-mini-2026-03-17']);
export function estimatedOpenAICost(usage: OpenAIUsage) {
  let dollars = usage.searchRequests * 0.01;
  let completePricing = true;
  for (const [model, totals] of Object.entries(usage.models)) {
    if (!miniModels.has(model)) {
      completePricing = false;
      continue;
    }
    const cached = Math.min(totals.inputTokens, totals.cachedInputTokens);
    dollars += ((totals.inputTokens - cached) * 0.75 + cached * 0.075 + totals.outputTokens * 4.50) / 1_000_000;
  }
  return {
    estimatedUsd: completePricing ? Math.round(dollars * 10_000) / 10_000 : null,
    responsesMissingTokenUsage: usage.requests - usage.responsesWithUsage,
    estimatedSearchResponses: usage.estimatedSearchResponses,
    unknownPricingModels: Object.keys(usage.models).filter(model => !miniModels.has(model)),
  };
}
