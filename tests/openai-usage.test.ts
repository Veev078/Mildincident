import assert from 'node:assert/strict';
import { test } from 'node:test';
import { estimatedOpenAICost } from '../server/openai-usage.ts';
import { measureOpenAI, OpenAIEditorial } from '../server/providers/openai.ts';

function response(searchRequests?: number) {
  const url = 'https://collection.example.org/objects/record';
  return Response.json({
    status: 'completed',
    usage: { input_tokens: 1000, input_tokens_details: { cached_tokens: 200 },
      output_tokens: 180, output_tokens_details: { reasoning_tokens: 45 } },
    ...(searchRequests === undefined ? {} : { tool_usage: { web_search: { num_requests: searchRequests } } }),
    output: [
      { type: 'web_search_call', action: { type: 'search', sources: [{ url }] } },
      { type: 'web_search_call', action: { type: 'open_page' } },
      { type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ urls: [url] }) }] },
    ],
  });
}

test('live provider accounting distinguishes billed searches, fallback searches and reasoning tokens', async t => {
  let count = 0;
  t.mock.method(globalThis, 'fetch', async () => response(++count === 1 ? 3 : undefined));
  const model = 'gpt-5.4-mini';
  const provider = new OpenAIEditorial('fixture-key', model, model);
  await measureOpenAI(2, async usage => {
    for (const topic of ['A local scene', 'A visible design detail']) {
      assert.equal((await provider.findIntakeSources(topic, ['en'])).length, 1);
    }
    assert.equal(usage.requests, 2);
    assert.equal(usage.responsesWithUsage, 2);
    assert.equal(usage.webSearchCalls, 4);
    assert.equal(usage.searchRequests, 4);
    assert.equal(usage.estimatedSearchResponses, 1);
    assert.equal(usage.reasoningTokens, 90);
    assert.equal(usage.models[model].cachedInputTokens, 400);
    assert.deepEqual(estimatedOpenAICost(usage), {
      estimatedUsd: 0.0429, responsesMissingTokenUsage: 0, estimatedSearchResponses: 1, unknownPricingModels: [],
    });
  });
});

test('runtime provider limits stop additional calls and report unknown pricing without inventing a total', async t => {
  const call = t.mock.method(globalThis, 'fetch', async () => response(3));
  const provider = new OpenAIEditorial('fixture-key', 'configured-unknown-model', 'vision-model');
  await measureOpenAI(4, async usage => {
    await provider.findIntakeSources('First brief', ['en']);
    await assert.rejects(provider.findIntakeSources('Second brief', ['en']), { code: 'openai_smoke_budget' });
    assert.equal(usage.requests, 1);
    assert.deepEqual(estimatedOpenAICost(usage), {
      estimatedUsd: null, responsesMissingTokenUsage: 0, estimatedSearchResponses: 0,
      unknownPricingModels: ['configured-unknown-model'],
    });
  }, { searchRequests: 3 });
  await measureOpenAI(4, async () => {
    await assert.rejects(provider.findIntakeSources('Past deadline', ['en']), { code: 'openai_smoke_budget' });
  }, { deadline: performance.now() - 1 });
  assert.equal(call.mock.callCount(), 1);
});
