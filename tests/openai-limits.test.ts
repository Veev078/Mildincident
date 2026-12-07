import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OpenAILimits, limitResponse } from '../server/providers/openai-limits.ts';
import { OpenAIEditorial, measureOpenAI } from '../server/providers/openai.ts';

test('distinguishes quota, project limits, transient rates and unknown 429 responses', () => {
  assert.deepEqual(limitResponse({ error: { type: 'insufficient_quota' } }), { reason: 'quota', retryMs: 0 });
  assert.equal(limitResponse({ error: { code: 'billing_hard_limit_reached' } }).reason, 'project');
  assert.deepEqual(limitResponse({ error: { code: 'rate_limit_exceeded' } }, new Headers({ 'Retry-After': '2' })), { reason: 'rate', retryMs: 2000 });
  assert.equal(limitResponse(undefined, new Headers()).reason, 'unknown');
});

test('shares a pause across clients and preserves the text lane after an unknown search restriction', async t => {
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async (_url: string, opts: RequestInit) => {
    requests++;
    if (JSON.parse(String(opts.body)).tools) return new Response('Opaque 429 response', { status: 429 });
    return Response.json({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: '{"ok":true}' }] }] });
  });
  const first = new OpenAIEditorial('unknown-search-key', 'test', 'test');
  const sameProject = new OpenAIEditorial('unknown-search-key', 'test', 'test');
  await measureOpenAI(3, async usage => {
    await assert.rejects(first.checkAccess(true), { code: 'openai_throttled' });
    await assert.rejects(sameProject.checkAccess(true), { code: 'openai_throttled' });
    await sameProject.checkAccess(false);
    assert.equal(usage.requests, 2);
  });
  assert.equal(requests, 2);
});

test('queues one search at a time and stops queued work when quota is reported', async () => {
  const gate = new OpenAILimits();
  let finish!: () => void;
  const wait = new Promise<void>(resolve => { finish = resolve; });
  let searched = 0;
  const active = gate.run(true, async () => { searched++; await wait; });
  const queued = gate.run(true, async () => { searched++; });
  await gate.run(false, async () => assert.equal(searched, 1));
  gate.pause(true, 'quota', 0);
  await assert.rejects(queued, { code: 'openai_quota' });
  await assert.rejects(gate.run(false, async () => assert.fail('quota must block dispatch')), { code: 'openai_quota' });
  finish();
  await active;
  assert.equal(searched, 1);
});
