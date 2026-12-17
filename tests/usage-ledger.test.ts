import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../server/app.ts';
import { configuration } from '../server/config.ts';
import { Store } from '../server/db.ts';
import { FixtureEditorial } from '../server/providers/fixtures.ts';
import { OpenAIEditorial } from '../server/providers/openai.ts';
import { UsageLedger } from '../server/usage-ledger.ts';
import type { UsageDashboard } from '../shared/api-usage.ts';
import type { Preset, Story, Workspace } from '../shared/domain.ts';

const mini = 'gpt-5.4-mini';
const check = () => new Response(JSON.stringify({ status: 'completed',
  usage: { input_tokens: 2000, output_tokens: 1000 },
  output: [{ type: 'message', content: [{ type: 'output_text', text: '{"ok":true}' }] }],
}), { headers: { 'content-type': 'application/json' } });

test('spending guard persists reservations across connections, warns at 50% and 80%, and gates before dispatch', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'mi-usage-'));
  const path = join(dir, 'v2.sqlite');
  const first = new Store(path, false, []);
  const second = new Store(path, false, []);
  t.after(async () => { first.db.close(); second.db.close(); await rm(dir, { recursive: true, force: true }); });
  const provider = new OpenAIEditorial('test-spending-key', mini, mini);
  let clock = Date.parse('2026-12-08T04:59:00Z');
  const ledger = new UsageLedger(first, () => clock);
  const competing = new UsageLedger(second, () => clock);
  let started!: () => void;
  let finish!: () => void;
  const dispatched = new Promise<void>(resolve => { started = resolve; });
  const pending = new Promise<void>(resolve => { finish = resolve; });
  const calls = t.mock.method(globalThis, 'fetch', async () => { started(); await pending; return check(); });
  ledger.saveLimits({ dailyUsd: 0.01, monthlyUsd: 0.02 });

  const inProgress = ledger.run({ operation: 'caption', presetId: 'brazil' }, () => provider.checkAccess());
  await dispatched;
  const active = competing.dashboard();
  assert.ok(active.inFlightUsd > 0);
  assert.equal(active.recent[0].outcome, 'running');
  assert.equal(active.recent[0].estimatedUsd, null);
  finish();
  await inProgress;
  assert.equal(competing.dashboard().daily.warning, 50);
  await competing.run({ operation: 'music' }, () => provider.checkAccess());
  assert.equal(ledger.dashboard().daily.warning, 100);
  assert.equal(ledger.dashboard().monthly.warning, 50);
  await assert.rejects(ledger.run({ operation: 'discovery' }, () => provider.checkAccess()), { code: 'api_spend_limit' });
  assert.equal(calls.mock.callCount(), 2);
  assert.equal(ledger.dashboard().daily.knownUsd, 0.012);
  assert.equal(ledger.dashboard().recent[0].requests, 0);

  assert.equal(ledger.dashboard().recent[0].blockedBy?.period, 'daily');
  clock += 120_000;
  assert.equal(ledger.dashboard().daily.knownUsd, 0);
  assert.equal(ledger.dashboard().monthly.knownUsd, 0.012);
  await ledger.run({ operation: 'verification' }, () => provider.checkAccess());
  assert.equal(ledger.dashboard().monthly.warning, 80);
  assert.equal(ledger.dashboard().monthly.averageUsd, 0.0045);
  ledger.saveLimits({ dailyUsd: null, monthlyUsd: .01 });
  await assert.rejects(ledger.run({ operation: 'verification' }, () => provider.checkAccess()), { code: 'api_spend_limit' });
  assert.equal(ledger.dashboard().recent[0].blockedBy?.period, 'monthly');
  await assert.rejects(ledger.run({ operation: 'verification' }, () => provider.checkAccess(), { maxUsd: .000001 }), { code: 'api_verification_limit' });
  assert.equal(ledger.dashboard().recent[0].blockedBy?.period, 'verification');
  assert.equal(calls.mock.callCount(), 3);
});

test('lookahead reservation blocks simultaneous search spending and preserves uncertain in-flight cost across interruption', async t => {
  const store = new Store(':memory:', false, []);
  t.after(() => store.db.close());
  let clock = Date.parse('2026-12-07T12:00:00Z');
  const ledger = new UsageLedger(store, () => clock);
  ledger.saveLimits({ dailyUsd: 0.03, monthlyUsd: null });
  const provider = new OpenAIEditorial('test-search-reservation-key', mini, mini);
  let started!: () => void;
  let settle!: (response: Response) => void;
  const dispatched = new Promise<void>(resolve => { started = resolve; });
  const pending = new Promise<Response>(resolve => { settle = resolve; });
  const calls = t.mock.method(globalThis, 'fetch', async () => { started(); return pending; });
  const running = ledger.run({ operation: 'photos' }, () => provider.checkAccess(true));
  await dispatched;
  const active = ledger.dashboard();
  assert.ok(active.inFlightUsd > 0.015);
  const other = new OpenAIEditorial('test-other-worker-key', mini, mini);
  await assert.rejects(ledger.run({ operation: 'discovery' }, () => other.checkAccess(true)), { code: 'api_spend_limit' });
  assert.equal(calls.mock.callCount(), 1);
  clock += 31 * 60_000;
  assert.equal(ledger.dashboard().recent.find(row => row.operation === 'photos')?.outcome, 'interrupted');
  assert.equal(ledger.dashboard().daily.guardedUsd, active.inFlightUsd);

  const missing = { status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: '{"ok":true}' }] }] };
  settle(Response.json(missing));
  await running;
  const dashboard = ledger.dashboard();
  const photo = dashboard.recent.find(row => row.operation === 'photos')!;
  assert.equal(photo.estimatedUsd, null);
  assert.equal(photo.missingUsage, 1);
  assert.equal(dashboard.daily.guardedUsd, active.inFlightUsd);
  assert.equal(dashboard.daily.incompleteOperations, 1);
});

test('unpriced models and provider quota rejections remain distinct from request-free work', async t => {
  const store = new Store(':memory:', false, []);
  t.after(() => store.db.close());
  const ledger = new UsageLedger(store);
  const unknown = new OpenAIEditorial('test-unpriced-usage-key', 'unpriced-test-model', mini);
  const throttled = new OpenAIEditorial('test-quota-usage-key', mini, mini);
  let reject = false;
  const calls = t.mock.method(globalThis, 'fetch', async () => reject
    ? Response.json({ error: { code: 'insufficient_quota' } }, { status: 429 })
    : check());
  await ledger.run({ operation: 'caption' }, () => unknown.checkAccess());
  assert.equal(ledger.dashboard().recent[0].estimatedUsd, null);
  assert.deepEqual(ledger.dashboard().recent[0].unknownModels, ['unpriced-test-model']);
  ledger.saveLimits({ dailyUsd: null, monthlyUsd: 0.05 });
  await assert.rejects(ledger.run({ operation: 'caption' }, () => unknown.checkAccess()), { code: 'api_pricing_unknown' });
  reject = true;
  await assert.rejects(ledger.run({ operation: 'verification' }, () => throttled.checkAccess()), { code: 'openai_quota' });
  await assert.rejects(ledger.run({ operation: 'verification' }, () => throttled.checkAccess()), { code: 'openai_quota' });
  const [cached, failed] = ledger.dashboard().recent;
  assert.equal(failed.outcome, 'failed');
  assert.equal(failed.requests, 1);
  assert.equal(failed.missingUsage, 0);
  assert.equal(cached.requests, 0);
  assert.equal(calls.mock.callCount(), 2);
});

test('private activity survives story purge and Discover, Studio and PDF expose operation costs', async t => {
  const provider = new OpenAIEditorial('test-app-ledger', mini, mini);
  class Editorial extends FixtureEditorial {
    override async discover(input: Parameters<FixtureEditorial['discover']>[0]) {
      await provider.checkAccess();
      return super.discover(input);
    }
  }
  const config = configuration({ MI_FIXTURE_MODE: '1', MI_DB_PATH: ':memory:', MI_SECURE_COOKIES: '0',
    MI_STUDIO_PASSWORD: 'usage-test-password', MI_SESSION_KEY: 'usage-test-only-key-longer-than-32-bytes' });
  const { app, store } = createApp(config, { editorial: new Editorial() });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    store.db.close();
  });
  const origin = 'http://127.0.0.1:' + (server.address() as { port: number }).port + '/api';
  const realFetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', (url: string, options?: RequestInit) =>
    url.startsWith('https://api.openai.com') ? Promise.resolve(check()) : realFetch(url, options));
  let cookie = '';
  async function call(path: string, method = 'GET', body?: unknown) {
    return fetch(origin + path, { method, headers: { cookie, 'x-mi-action': '1', 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body) });
  }
  assert.equal((await call('/usage')).status, 401);
  const login = await call('/session', 'POST', { password: config.password });
  cookie = login.headers.get('set-cookie')!.split(';')[0];
  assert.equal((await call('/usage/limits', 'PUT', { dailyUsd: -1, monthlyUsd: null })).status, 400);
  const brand = '/brands/mildincident';
  const [preset] = await (await call(brand + '/presets')).json() as Preset[];
  const discovered = await call(brand + '/discover', 'POST', { presetId: preset.id, direction: 'Private editorial direction' });
  assert.equal(discovered.status, 201);
  const initial = JSON.parse(decodeURIComponent(discovered.headers.get('X-MI-Usage')!));
  assert.equal(initial.estimatedUsd, 0.006);
  const [story] = await discovered.json() as Story[];
  const path = brand + '/stories/' + story.id;
  const opened = await (await call(path + '/decision', 'POST', { revision: story.revision, decision: 'approved' })).json() as Workspace;
  const caption = await call(path + '/caption', 'POST', {});
  assert.equal(caption.status, 200);
  const workspace = await (await call(path)).json() as Workspace;
  assert.equal(workspace.apiUsage?.find(row => row.operation === 'caption')?.requests, 0);
  const draftReport = await realFetch(origin + brand + '/taste/draft?scope=universal&presetId=' + preset.id, {
    method: 'POST', headers: { cookie, 'x-mi-action': '1', 'content-type': 'application/pdf' }, body: 'invalid PDF payload',
  });
  assert.equal(draftReport.status, 415);
  const pdfUsage = JSON.parse(decodeURIComponent(draftReport.headers.get('X-MI-Usage')!));
  assert.equal(pdfUsage.operation, 'pdf-import');
  assert.equal(pdfUsage.outcome, 'failed');
  const trashed = await (await call(path + '/lifecycle', 'POST', { revision: opened.story.revision, action: 'trash' })).json() as Story;
  assert.equal((await call(path + '/purge', 'POST', { confirm: true, revision: trashed.revision })).status, 200);
  const dashboard = await (await call('/usage')).json() as UsageDashboard;
  assert.equal(dashboard.monthly.knownUsd, 0.006);
  assert.equal(dashboard.recent.length, 3);
  assert.equal(dashboard.recent.find(row => row.operation === 'discovery')?.inputTokens, 2000);
  assert.ok(!JSON.stringify(dashboard).includes(story.id));
  assert.ok(!JSON.stringify(dashboard).includes('Private editorial direction'));
});

test('a hosted automatic check needs headroom for both publications before starting either', async t => {
  const { checkV32Workflow } = await import('../server/check-v32-workflow.ts');
  const dir = await mkdtemp(join(tmpdir(), 'mi-preflight-'));
  const config = configuration({ MI_DB_PATH: join(dir, 'temporary.sqlite') });
  const store = new Store(config.databasePath, false, config.brands);
  t.after(async () => { store.db.close(); await rm(dir, { recursive: true, force: true }); });
  const ledger = new UsageLedger(store);
  const calls = t.mock.method(ledger, 'run', async () => { throw new Error('no dispatch permitted'); });
  for (const limits of [{ dailyUsd: .74, monthlyUsd: null }, { dailyUsd: null, monthlyUsd: .74 }]) {
    ledger.saveLimits(limits);
    const events: Record<string, unknown>[] = [];
    await checkV32Workflow(config, store, ledger, event => events.push(event), undefined, 'studio-production');
    assert.equal(events.find(event => event.stage === 'fresh_budget')?.allowed, false);
    assert.equal(calls.mock.callCount(), 0);
    assert.deepEqual(ledger.dashboard().limits, limits);
  }
});
