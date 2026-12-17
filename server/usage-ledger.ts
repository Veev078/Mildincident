import { createHash, randomUUID } from 'node:crypto';
import type { Response } from 'express';
import type { OperationCost, SpendingLimits, UsageActivity, UsageDashboard, UsageOperation, UsageOutcome, UsagePeriod, UsageTotals } from '../shared/api-usage.ts';
import type { Store } from './db.ts';
import { AppError } from './errors.ts';
import { emptyModelUsage, estimatedOpenAICost, knownOpenAIMicros, recordModelUsage, type OpenAIUsage } from './openai-usage.ts';
import { currentOpenAIUsage, hasOpenAIAudit, measureOpenAI, type UsageAudit, type UsageLimits } from './providers/openai.ts';

type Context = { operation: UsageOperation; brandId?: string; presetId?: string; storyId?: string };
type Observation<T> = {
  maxRequests?: number; providerLimits?: UsageLimits; maxUsd?: number | (() => number);
  outcome?: (value: T) => 'success' | 'partial' | 'failed';
  onComplete?: (cost: OperationCost) => void;
};
type Row = {
  id: string; operation: UsageOperation; brand_id: string | null; preset_id: string | null; started_at: string;
  duration_ms: number | null; outcome: UsageOutcome; error_code: string | null;
  usage: string; known_micros: number; complete: number;
};
type Totals = { known: number; operations: number; incomplete: number; priced: number; pricedSum: number; guarded: number };

const microsPerDollar = 1_000_000;
const leaseMs = 30 * 60_000;
const dayFormat = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', dateStyle: 'short' });
const budgetDay = (date: number) => dayFormat.format(date);
const storyKey = (id: string) => createHash('sha256').update(id).digest('hex');
const budgetKey = 'openai_application_limits';
const rangeTotals = `
  COALESCE(SUM(known_micros),0) AS known,
  COUNT(*) FILTER (WHERE outcome!='running') AS operations,
  COUNT(*) FILTER (WHERE outcome!='running' AND complete=0) AS incomplete,
  COUNT(*) FILTER (WHERE outcome!='running' AND complete=1) AS priced,
  COALESCE(SUM(known_micros) FILTER (WHERE outcome!='running' AND complete=1),0) AS pricedSum,
  COALESCE(SUM(known_micros + unconfirmed_micros),0) AS guarded
`;

function totals(row: Totals): UsageTotals {
  return { knownUsd: row.known / microsPerDollar, operations: row.operations, incompleteOperations: row.incomplete,
    averageUsd: row.priced ? row.pricedSum / row.priced / microsPerDollar : null };
}

export function usageHeader(res: Response) {
  return (cost: OperationCost) => {
    if (!res.headersSent && !res.destroyed) res.set('X-MI-Usage', encodeURIComponent(JSON.stringify(cost)));
  };
}

function operationCost(row: Row, usage = JSON.parse(row.usage) as OpenAIUsage): OperationCost {
  const cost = estimatedOpenAICost(usage);
  return { operation: row.operation, blockedBy: usage.blockedBy, outcome: row.outcome, errorCode: row.error_code, requests: usage.requests, rejectedRequests: usage.rejectedRequests,
    estimatedUsd: row.complete ? row.known_micros / microsPerDollar : null,
    knownUsd: row.known_micros / microsPerDollar, missingUsage: cost.responsesMissingTokenUsage,
    unknownModels: cost.unknownPricingModels };
}

export class UsageLedger {
  private readonly store: Store;
  private readonly clock: () => number;

  constructor(store: Store, clock = Date.now) {
    this.store = store;
    this.clock = clock;
  }

  private get db() { return this.store.db; }

  private expire(now: number) {
    const before = new Date(now - leaseMs).toISOString();
    if (!this.db.prepare("SELECT 1 FROM api_usage WHERE outcome='running' AND updated_at < ? LIMIT 1").get(before)) return;
    this.db.prepare(`UPDATE api_usage SET outcome='interrupted', complete=0, error_code='operation_interrupted',
      duration_ms=CAST(ROUND((julianday(updated_at)-julianday(started_at))*86400000) AS INTEGER),
      unconfirmed_micros=unconfirmed_micros + reserved_micros, reserved_micros=0
      WHERE outcome='running' AND updated_at < ?`).run(before);
  }

  limits(): SpendingLimits {
    const row = this.db.prepare('SELECT value FROM workspace_meta WHERE key=?').get(budgetKey);
    return row ? JSON.parse(String(row.value)) as SpendingLimits : { dailyUsd: null, monthlyUsd: null };
  }

  saveLimits(limits: SpendingLimits) {
    this.db.prepare('INSERT INTO workspace_meta VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
      .run(budgetKey, JSON.stringify(limits));
    return this.dashboard();
  }

  private calendar(now: number) {
    const day = budgetDay(now);
    return { day, month: day.slice(0, 7) + '-01' };
  }

  private inFlight() {
    return Number(this.db.prepare("SELECT COALESCE(SUM(reserved_micros),0) AS total FROM api_usage WHERE outcome='running'").get()?.total);
  }

  private guard(now: number, micros: number | null, usage: OpenAIUsage) {
    const limits = this.limits();
    if (limits.dailyUsd === null && limits.monthlyUsd === null) return;
    if (micros === null) throw new AppError(429, 'api_pricing_unknown', 'The app spending limit cannot cover this model because its price is unknown.');
    this.expire(now);
    const { day, month } = this.calendar(now);
    const inFlight = this.inFlight();
    for (const [label, start, cap] of [['daily', day, limits.dailyUsd], ['monthly', month, limits.monthlyUsd]] as const) {
      if (cap === null) continue;
      const row = this.db.prepare('SELECT COALESCE(SUM(known_micros + unconfirmed_micros),0) AS spent FROM api_usage WHERE day BETWEEN ? AND ?').get(start, day);
      const priorRunning = this.db.prepare(`SELECT COALESCE(SUM(known_micros + unconfirmed_micros),0) AS spent
        FROM api_usage WHERE outcome='running' AND day < ?`).get(start);
      const counted = Number(row?.spent) + Number(priorRunning?.spent) + inFlight;
      if (counted + micros > Math.round(cap * microsPerDollar)) {
        usage.blockedBy = { period: label, limitUsd: cap, countedUsd: counted / microsPerDollar,
          inFlightUsd: inFlight / microsPerDollar, requestedUsd: micros / microsPerDollar };
        throw new AppError(429, 'api_spend_limit', 'The next AI request would exceed the ' + label + ' app limit. Check API Usage in Insights.');
      }
    }
  }

  async run<T>(context: Context, work: (usage: OpenAIUsage) => Promise<T>, options: Observation<T> = {}): Promise<T> {
    // Hosted verification calls the app over a private socket. Keep one persisted audit and its original request cap.
    if (hasOpenAIAudit()) return work(currentOpenAIUsage()!);
    const id = randomUUID();
    const start = this.clock();
    const stamp = new Date(start).toISOString();
    this.db.prepare(`INSERT INTO api_usage (id,operation,brand_id,preset_id,story_key,started_at,day,updated_at,usage)
      VALUES (?,?,?,?,?,?,?,?,?)`).run(id, context.operation, context.brandId ?? null, context.presetId ?? null,
      context.storyId ? storyKey(context.storyId) : null, stamp, budgetDay(start), stamp,
      JSON.stringify({ ...emptyModelUsage(), models: {} }));
    let final: { outcome: UsageOutcome; errorCode: string | null } | undefined;
    let pending = 0;
    let reserved = 0;
    let unconfirmed = 0;
    let blocked: AppError | undefined;
    const save = (usage: OpenAIUsage, outcome: UsageOutcome, errorCode: string | null = null) => {
      const timestamp = this.clock();
      const complete = outcome !== 'interrupted' && estimatedOpenAICost(usage).estimatedUsd !== null;
      const duration = outcome === 'running' ? null : Math.max(0, timestamp - start);
      this.db.prepare(`UPDATE api_usage SET updated_at=?,duration_ms=?,outcome=?,error_code=?,usage=?,
        known_micros=?,complete=?,reserved_micros=?,unconfirmed_micros=? WHERE id=?`)
        .run(new Date(timestamp).toISOString(), duration, outcome, errorCode, JSON.stringify(usage),
          knownOpenAIMicros(usage), Number(complete), reserved, unconfirmed, id);
    };
    const audit: UsageAudit = {
      reserve: (usage, model, micros) => {
        if (final) throw new AppError(409, 'api_operation_closed', 'This operation already finished. Retry it from the workspace.');
        const amount = micros ?? 0;
        this.store.transaction(() => {
          try {
            const ceiling = typeof options.maxUsd === 'function' ? options.maxUsd() : options.maxUsd;
            if (ceiling !== undefined && (micros === null ||
              knownOpenAIMicros(usage) + reserved + unconfirmed + amount > Math.round(ceiling * microsPerDollar))) {
              if (micros !== null) usage.blockedBy = { period: 'verification', limitUsd: ceiling,
                countedUsd: (knownOpenAIMicros(usage) + reserved + unconfirmed) / microsPerDollar,
                inFlightUsd: reserved / microsPerDollar, requestedUsd: micros / microsPerDollar };
              throw new AppError(429, 'api_verification_limit', 'This verification reached its own spending allowance.');
            }
            this.guard(this.clock(), micros, usage);
          }
          catch (error) { if (error instanceof AppError) blocked = error; throw error; }
          pending++;
          reserved += amount;
          recordModelUsage(usage, model, { requests: 1 });
          save(usage, 'running');
        });
        return (receipt, accountedMicros = 0) => {
          pending--;
          reserved -= amount;
          if (receipt === 'uncertain') unconfirmed += Math.max(0, amount - accountedMicros);
          save(usage, final && !pending ? final.outcome : 'running', final?.errorCode);
        };
      },
    };
    return measureOpenAI(options.maxRequests ?? Infinity, async usage => {
      let outcome: UsageOutcome = 'success';
      let errorCode: string | null = null;
      try {
        const value = await work(usage);
        outcome = blocked ? 'partial' : options.outcome?.(value) ?? 'success';
        errorCode = blocked?.code ?? null;
        return value;
      } catch (error) {
        outcome = 'failed';
        errorCode = blocked?.code ?? (error instanceof AppError ? error.code : 'operation_failed');
        throw blocked ?? error;
      } finally {
        final = { outcome, errorCode };
        // An early exit can leave sibling calls in flight. Let the last receipt close out the operation.
        save(usage, pending ? 'running' : outcome, errorCode);
        if (!pending && options.onComplete) {
          const row = this.db.prepare('SELECT * FROM api_usage WHERE id=?').get(id) as unknown as Row;
          options.onComplete(operationCost(row, usage));
        }
      }
    }, options.providerLimits, audit);
  }

  storyCosts(brand: string, story: string): OperationCost[] {
    this.expire(this.clock());
    return (this.db.prepare(`SELECT * FROM (
      SELECT *, ROW_NUMBER() OVER (PARTITION BY operation ORDER BY started_at DESC,rowid DESC) AS rank
      FROM api_usage WHERE story_key=? AND brand_id=? AND outcome!='running'
    ) WHERE rank=1 ORDER BY started_at DESC`).all(storyKey(story), brand) as unknown as Row[]).map(row => operationCost(row));
  }

  dashboard(): UsageDashboard {
    const now = this.clock();
    this.expire(now);
    const { day, month } = this.calendar(now);
    const limits = this.limits();
    const inFlight = this.inFlight();
    const period = (from: string, limitUsd: number | null): UsagePeriod => {
      const row = this.db.prepare('SELECT ' + rangeTotals + ' FROM api_usage WHERE day BETWEEN ? AND ?').get(from, day) as unknown as Totals;
      const priorRunning = this.db.prepare(`SELECT COALESCE(SUM(known_micros + unconfirmed_micros),0) AS spent
        FROM api_usage WHERE outcome='running' AND day < ?`).get(from);
      const guardedUsd = (row.guarded + Number(priorRunning?.spent) + inFlight) / microsPerDollar;
      const percent = limitUsd ? guardedUsd / limitUsd * 100 : 0;
      return { ...totals(row), limitUsd, guardedUsd, warning: percent >= 100 ? 100 : percent >= 80 ? 80 : percent >= 50 ? 50 : null };
    };
    const breakdown = (this.db.prepare(`SELECT operation, ${rangeTotals},
      SUM(JSON_EXTRACT(usage,'$.requests')) AS requests, SUM(JSON_EXTRACT(usage,'$.searchRequests')) AS webSearches
      FROM api_usage WHERE day BETWEEN ? AND ? GROUP BY operation ORDER BY known DESC,operation`)
      .all(month, day) as unknown as (Totals & { operation: UsageOperation; requests: number; webSearches: number })[])
      .map(row => ({ ...totals(row), operation: row.operation, requests: row.requests, webSearches: row.webSearches }));
    const recent = (this.db.prepare('SELECT * FROM api_usage ORDER BY rowid DESC LIMIT 30').all() as unknown as Row[]).map((row): UsageActivity => {
      const usage = JSON.parse(row.usage) as OpenAIUsage;
      return { ...operationCost(row, usage), id: row.id, presetId: row.preset_id, brandId: row.brand_id, startedAt: row.started_at,
        durationMs: row.duration_ms, inputTokens: usage.inputTokens, cachedInputTokens: usage.cachedInputTokens,
        outputTokens: usage.outputTokens, reasoningTokens: usage.reasoningTokens, models: Object.keys(usage.models),
        webSearches: usage.searchRequests, estimatedSearchResponses: usage.estimatedSearchResponses };
    });
    return { limits, daily: period(day, limits.dailyUsd), monthly: period(month, limits.monthlyUsd),
      inFlightUsd: inFlight / microsPerDollar, breakdown, recent };
  }
}
