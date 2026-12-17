export type ModelUsage = {
  requests: number; responsesWithUsage: number; rejectedRequests: number;
  webSearchCalls: number; searchRequests: number; estimatedSearchResponses: number;
  inputTokens: number; cachedInputTokens: number; outputTokens: number; reasoningTokens: number;
};

export type OpenAIUsage = ModelUsage & { blockedBy?: import('../shared/api-usage.ts').SpendingBlock; models: Record<string, ModelUsage> };

export const emptyModelUsage = (): ModelUsage => ({
  requests: 0, responsesWithUsage: 0, rejectedRequests: 0, webSearchCalls: 0, searchRequests: 0, estimatedSearchResponses: 0,
  inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, reasoningTokens: 0,
});

export function recordModelUsage(usage: OpenAIUsage, model: string, delta: Partial<ModelUsage>) {
  const modelUsage = usage.models[model] ??= emptyModelUsage();
  for (const [metric, value] of Object.entries(delta) as [keyof ModelUsage, number][]) {
    usage[metric] += value;
    modelUsage[metric] += value;
  }
}

// USD per million tokens, plus standard web search pricing in microdollars.
const miniModels = new Set(['gpt-5.4-mini', 'gpt-5.4-mini-2026-03-17']);
const webSearchMicros = 10_000;
export const hasOpenAIPricing = (model: string) => miniModels.has(model);

export function knownOpenAIMicros(usage: OpenAIUsage) {
  let micros = usage.searchRequests * webSearchMicros;
  for (const [model, totals] of Object.entries(usage.models)) {
    if (!hasOpenAIPricing(model)) continue;
    const cached = Math.min(totals.inputTokens, totals.cachedInputTokens);
    micros += (totals.inputTokens - cached) * 0.75 + cached * 0.075 + totals.outputTokens * 4.50;
  }
  return Math.round(micros);
}

export function openAIRequestMicros(model: string, inputAllowance: number, outputTokens: number, searchCalls: number) {
  if (!hasOpenAIPricing(model)) return null;
  return Math.ceil(inputAllowance * 0.75 + outputTokens * 4.50 + searchCalls * webSearchMicros);
}

export function estimatedOpenAICost(usage: OpenAIUsage) {
  const responsesMissingTokenUsage = usage.requests - usage.responsesWithUsage - usage.rejectedRequests;
  const unknownPricingModels = Object.entries(usage.models)
    .filter(([model, totals]) => !hasOpenAIPricing(model) && totals.requests > totals.rejectedRequests).map(([model]) => model);
  return {
    estimatedUsd: unknownPricingModels.length || responsesMissingTokenUsage ? null : Math.round(knownOpenAIMicros(usage) / 100) / 10_000,
    responsesMissingTokenUsage, estimatedSearchResponses: usage.estimatedSearchResponses, unknownPricingModels,
  };
}
