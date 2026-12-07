import { createHash } from 'node:crypto';
import { AppError } from '../errors.ts';

type Lane = 'search' | 'model';
type Restriction = 'rate' | 'quota' | 'project' | 'unknown';
type Pause = { reason: Restriction; until: number };

export function limitResponse(body: unknown, headers?: Headers) {
  const payload = body as { error?: { code?: unknown; type?: unknown; message?: unknown } } | undefined;
  const raw = payload?.error;
  const markers = [raw?.code, raw?.type, raw?.message].filter(value => typeof value === 'string').join(' ').toLowerCase();
  const after = headers?.get('retry-after');
  const retry = after ? /^\d+(?:\.\d+)?$/.test(after) ? Number(after) * 1000 : Date.parse(after) - Date.now() : 0;
  const window = Math.max(0, Number.isFinite(retry) ? retry : 0);
  const reason: Restriction = /billing.hard.limit|project.budget|spend.limit|usage_limit_reached|credit.balance|blocked.organization/.test(markers) ? 'project' :
    /insufficient.quota|exceeded your current quota|check your plan and billing/.test(markers) ? 'quota' :
    /rate.limit.exceeded|rate.limit.reached|tokens per min|requests per min|too many requests/.test(markers) || window > 0 ? 'rate' : 'unknown';
  return { reason, retryMs: window };
}

function unavailable(reason: Restriction) {
  if (reason === 'quota') return new AppError(503, 'openai_quota', 'OpenAI reported insufficient API quota. Check the linked project’s billing and credits.');
  if (reason === 'project') return new AppError(503, 'openai_project_limit', 'OpenAI reported a project or account usage restriction. Check the project limits and billing.');
  if (reason === 'rate') return new AppError(429, 'openai_rate_limit', 'OpenAI reached a request or token rate limit. Retry after the current window.');
  return new AppError(429, 'openai_throttled', 'OpenAI rejected this request with HTTP 429 and gave no confirmed cause. Retry later or check the project limits.');
}

export class OpenAILimits {
  private active = 0;
  private searches = 0;
  private waiting: Array<{ lane: Lane; resolve: () => void; reject: (error: AppError) => void; timer: NodeJS.Timeout }> = [];
  private limits = new Map<Lane | 'all', Pause>();

  private restriction(lane: Lane) {
    for (const key of ['all', lane] as const) {
      const pause = this.limits.get(key);
      if (pause && pause.until > Date.now()) return pause.reason;
      if (pause) this.limits.delete(key);
    }
  }

  paused(search: boolean) { return this.restriction(search ? 'search' : 'model'); }

  pause(search: boolean, reason: Restriction, retryMs: number) {
    const key = reason === 'quota' || reason === 'project' ? 'all' : search ? 'search' : 'model';
    const defaultMs = key === 'all' ? 300_000 : reason === 'unknown' ? 90_000 : 30_000;
    this.limits.set(key, { reason, until: Date.now() + Math.min(600_000, retryMs || defaultMs) });
    this.drain();
    return unavailable(reason);
  }

  private drain() {
    for (let index = 0; index < this.waiting.length;) {
      const next = this.waiting[index];
      const pause = this.restriction(next.lane);
      if (!pause && (this.active >= 2 || (next.lane === 'search' && this.searches >= 1))) { index++; continue; }
      this.waiting.splice(index, 1);
      clearTimeout(next.timer);
      if (pause) next.reject(unavailable(pause));
      else {
        this.active++;
        if (next.lane === 'search') this.searches++;
        next.resolve();
      }
    }
  }

  async run<T>(search: boolean, call: () => Promise<T>) {
    const lane = search ? 'search' : 'model';
    if (this.waiting.length >= 10) throw new AppError(503, 'openai_busy', 'AI research is busy. Retry shortly.');
    await new Promise<void>((resolve, reject) => {
      const next: (typeof this.waiting)[number] = { lane, resolve, reject, timer: setTimeout(() => {
        this.waiting = this.waiting.filter(item => item !== next);
        reject(new AppError(503, 'openai_busy', 'AI research is busy. Retry shortly.'));
      }, 73_000) };
      this.waiting.push(next);
      this.drain();
    });
    try { return await call(); }
    finally {
      this.active--;
      if (search) this.searches--;
      this.drain();
    }
  }
}

const gates = new Map<string, OpenAILimits>();
export function limitsFor(key: string | undefined) {
  if (!key) return new OpenAILimits();
  const id = createHash('sha256').update(key).digest('hex');
  let gate = gates.get(id);
  if (!gate) { gate = new OpenAILimits(); gates.set(id, gate); }
  return gate;
}
