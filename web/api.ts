import type { OperationCost } from '../shared/api-usage.ts';

export class RequestError extends Error {
  readonly status: number;
  readonly code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function api<T>(path: string, options: { method?: string; body?: unknown; signal?: AbortSignal; onUsage?: (cost: OperationCost) => void } = {}): Promise<T> {
  const { method = 'GET', body, signal } = options;
  const form = body instanceof FormData;
  const file = body instanceof Blob;
  const headers: Record<string, string> = { 'X-MI-Action': '1' };
  if (body !== undefined && !form) headers['Content-Type'] = file ? body.type : 'application/json';
  if (body instanceof File && body.type === 'application/pdf') headers['X-MI-Report-Name'] = encodeURIComponent(body.name.slice(0, 140));
  const response = await fetch('/api' + path, {
    method, headers, body: form || file ? body : body === undefined ? undefined : JSON.stringify(body),
    credentials: 'same-origin', signal,
  });
  const usage = response.headers.get('X-MI-Usage');
  if (usage && options.onUsage) options.onUsage(JSON.parse(decodeURIComponent(usage)) as OperationCost);
  if (!response.ok) {
    const result = await response.json().catch(() => ({}));
    if (response.status === 401 && path !== '/session') window.dispatchEvent(new Event('mi-session-expired'));
    throw new RequestError(response.status, result.message || 'This request could not be completed.', result.error);
  }
  return response.status === 204 ? undefined as T : await response.json() as T;
}

export function message(error: unknown) {
  return error instanceof Error ? error.message : 'The request could not be completed.';
}

export const brandPath = (brand: string) => '/brands/' + encodeURIComponent(brand);
