import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import { isIP } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import ipaddr from 'ipaddr.js';
import { AppError } from '../errors.ts';
import { ImageBudget } from '../image-budget.ts';

export const PHOTO_BYTES_MAX = 10 * 1024 * 1024;
const publicError = () => new AppError(422, 'source_unavailable', 'The public original could not be verified. Try the original source page or a different image.');
const unsafe = () => new AppError(400, 'unsafe_source', 'Use a public HTTPS source on a supported host.');
const tooLarge = () => new AppError(413, 'image_size', 'The original exceeds the allowed download size.');
const sourceLimited = () => new AppError(429, 'source_rate_limited', 'The original source asked us to slow down. Try again later.');
const pageRequests = new ImageBudget(4, 40, 30_000);
const inlineWaitMs = 3_000;
const wikimediaMedia = new Set(['upload.wikimedia.org', 'thumb.wikimedia.org']);

function retryDelay(value: string | undefined, now: number) {
  if (!value) return 1_000;
  const milliseconds = /^\d+$/.test(value.trim()) ? Math.min(Number.MAX_SAFE_INTEGER - now, Number(value) * 1_000) : Date.parse(value) - now;
  return Number.isFinite(milliseconds) ? Math.max(250, milliseconds) : 1_000;
}

export function publicAddress(address: string) {
  return ipaddr.isValid(address) && ipaddr.process(address).range() === 'unicast';
}

export function publicUrl(input: string, base?: string) {
  let url: URL;
  try { url = new URL(input, base); } catch { throw unsafe(); }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || isIP(url.hostname.replace(/^\[|\]$/g, ''))
      || !url.hostname.includes('.') || url.hostname.endsWith('.') || /\.(local|localhost|internal|invalid|test|example|onion)$/i.test(url.hostname)) {
    throw unsafe();
  }
  url.hash = '';
  return url;
}

class LimitedBody {
  private size = 0;
  private target: Buffer | null;
  private readonly parts: Buffer[] = [];
  private readonly max: number;

  constructor(max: number, declared: number) {
    if (declared > max) throw tooLarge();
    this.max = max;
    this.target = Number.isInteger(declared) && declared > 0 ? Buffer.allocUnsafe(declared) : null;
  }

  append(part: Uint8Array) {
    const next = this.size + part.length;
    if (next > this.max) throw tooLarge();
    if (this.target && this.target.length >= next) {
      this.target.set(part, this.size);
    } else {
      if (this.target) {
        this.parts.push(this.target.subarray(0, this.size));
        this.target = null;
      }
      this.parts.push(Buffer.from(part.buffer, part.byteOffset, part.byteLength));
    }
    this.size = next;
  }

  read() {
    if (this.target) return this.target.subarray(0, this.size);
    if (this.parts.length === 1) return this.parts[0];
    return Buffer.concat(this.parts, this.size);
  }
}

async function limitedBody(response: Response, max: number) {
  const reader = response.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  try {
    const declared = response.headers.get('content-encoding') ? 0 : Number(response.headers.get('content-length') || 0);
    const body = new LimitedBody(max, declared);
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return body.read();
      body.append(value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

type PublicReply = { status: number; redirect?: string; retryAfter?: string; contentType: string; bytes: Buffer };
type Download = { url: string; contentType: string; bytes: Buffer };

// Pin the validated DNS result to the connection. When using a managed proxy, only its
// operator-configured public origins can be used and the proxy retains its egress enforcement.
export class PublicHttp {
  readonly allowed: Set<string>;
  readonly contact: string;
  readonly proxy: boolean;
  private readonly pending = new Map<string, Promise<Download>>();
  private readonly pauseUntil = new Map<string, number>();
  private nextMediaRequest = 0;

  constructor(hosts: string[], contact: string) {
    this.allowed = new Set(hosts);
    this.contact = contact;
    this.proxy = Boolean(process.env.HTTPS_PROXY || process.env.https_proxy);
  }

  async get(input: string, max: number, accept: string) {
    const url = publicUrl(input);
    const keyUrl = new URL(url);
    if (wikimediaMedia.has(url.hostname)) {
      for (const field of ['utm_source', 'utm_campaign', 'utm_content']) keyUrl.searchParams.delete(field);
    }
    const key = [keyUrl.href, max, accept].join('|');
    const current = this.pending.get(key);
    if (current) return current;
    const start = () => this.download(url, max, accept);
    const task = (max === PHOTO_BYTES_MAX ? start() : pageRequests.run('page', start)).finally(() => this.pending.delete(key));
    this.pending.set(key, task);
    return task;
  }

  private async admit(origin: string, media: boolean, signal: AbortSignal) {
    const deadline = Date.now() + inlineWaitMs;
    for (;;) {
      const now = Date.now();
      const resumeAt = Math.max(this.pauseUntil.get(origin) || 0, media ? this.nextMediaRequest : 0);
      if (resumeAt > deadline) throw sourceLimited();
      if (resumeAt <= now) {
        this.pauseUntil.delete(origin);
        if (media) this.nextMediaRequest = now + 1_000;
        return;
      }
      await delay(resumeAt - now, undefined, { signal });
    }
  }

  private async download(url: URL, max: number, accept: string): Promise<Download> {
    const signal = AbortSignal.timeout(12_000);
    let retried = false;
    try {
      for (let hop = 0; hop < 4;) {
        if (this.proxy && !this.allowed.has(url.hostname)) {
          throw new AppError(422, 'source_host_disabled', 'This original source host is unavailable in this environment.');
        }
        const media = wikimediaMedia.has(url.hostname);
        // Originals and derivatives share Wikimedia's media service and its cooldown.
        const origin = media ? 'wikimedia-media' : url.origin;
        await this.admit(origin, media, signal);
        const headers: Record<string,string> = ['www.artic.edu','api.artic.edu'].includes(url.hostname) ? { Accept: accept, 'AIC-User-Agent': 'Mildincident/1.0 (' + this.contact + ')' } : { Accept: accept, 'User-Agent': this.contact };
        let reply: PublicReply;
        if (this.proxy) {
          const response = await fetch(url, { headers, redirect: 'manual', signal });
          reply = {
            status: response.status, redirect: response.headers.get('location') || undefined,
            retryAfter: response.headers.get('retry-after') || undefined,
            contentType: response.headers.get('content-type') || '',
            bytes: response.ok ? await limitedBody(response, max) : Buffer.alloc(0),
          };
          if (!response.ok) await response.body?.cancel();
        } else {
          const addresses = await Promise.race([
            lookup(url.hostname, { all: true }),
            new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(publicError()), { once: true })),
          ]);
          if (!addresses.length || addresses.some(({ address }) => !publicAddress(address))) throw unsafe();
          const target = addresses.find(a => a.family === 4) || addresses[0];
          reply = await new Promise<PublicReply>((resolve, reject) => {
            const req = request(url, {
              headers, signal, family: target.family,
              lookup: (_hostname, _options, callback) => callback(null, target.address, target.family),
            }, response => {
              const status = response.statusCode ?? 0;
              if (status < 200 || status >= 300) {
                response.destroy();
                resolve({ status, redirect: response.headers.location, retryAfter: response.headers['retry-after'], contentType: '', bytes: Buffer.alloc(0) });
                return;
              }
              response.on('error', reject);
              let body: LimitedBody;
              try { body = new LimitedBody(max, Number(response.headers['content-length'] || 0)); }
              catch (error) { response.destroy(); reject(error); return; }
              response.on('data', (part: Buffer) => {
                try { body.append(part); }
                catch (error) { response.destroy(); reject(error); }
              });
              response.on('end', () => resolve({
                status, contentType: response.headers['content-type'] || '', bytes: body.read(),
              }));
            });
            req.on('error', reject);
            req.end();
          });
        }
        if (reply.status >= 200 && reply.status < 300) return { url: url.href, contentType: reply.contentType, bytes: reply.bytes };
        if (reply.status >= 300 && reply.status < 400 && reply.redirect) {
          url = publicUrl(reply.redirect, url.href);
          hop++;
          continue;
        }
        if (reply.status === 429 || (reply.status === 503 && reply.retryAfter)) {
          const now = Date.now();
          for (const [host, until] of this.pauseUntil) if (until <= now) this.pauseUntil.delete(host);
          const resumeAt = Math.max(this.pauseUntil.get(origin) || 0, now + retryDelay(reply.retryAfter, now));
          this.pauseUntil.set(origin, resumeAt);
          if (retried || resumeAt - now > inlineWaitMs) throw sourceLimited();
          retried = true;
          continue;
        }
        throw publicError();
      }
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw publicError();
    }
    throw publicError();
  }

  async json(url: URL) {
    const res = await this.get(url.href, 2_500_000, 'application/json');
    try { return JSON.parse(res.bytes.toString('utf8')) as unknown; }
    catch { throw publicError(); }
  }
}

export async function credentialedJson(url: string, options: RequestInit, wait = 15_000): Promise<{
  status: number; ok: boolean; body: unknown; headers?: Headers;
}> {
  const response = await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(wait) });
  const bytes = await limitedBody(response, 6_000_000);
  let body: unknown;
  try { body = JSON.parse(bytes.toString('utf8')); }
  catch (error) { if (response.ok) throw error; }
  return { status: response.status, ok: response.ok, body, headers: response.headers };
}

export function originalHost(url: string, subject: string) {
  let address: URL;
  try { address = publicUrl(url); } catch { return false; }
  const { hostname: host, pathname } = address;
  if (host === 'commons.wikimedia.org' &&
      /^\/wiki\/(?:File:[^/]+\.(?:jpe?g|png|webp)|Category:[^/:]+)$/i.test(pathname)) return true;
  if (host === 'artsandculture.google.com' && pathname.startsWith('/asset/')) return true;
  if (/(^|\.)(wikipedia\.org|wikimedia\.org|pinterest\.com|unsplash\.com|pexels\.com|openverse\.org|google\.com|bing\.com)$/.test(host)) return false;
  return !/(^|\.)nasa\.gov$/.test(host) || /\b(nasa|apollo|space shuttle|skylab|voyager|gemini|hubble|mars rover)\b/i.test(subject);
}


export function retailImageLead(url: string, title = '') {
  const address = publicUrl(url);
  const host = address.hostname;
  const path = address.pathname;
  // Recognize transactions, not the fact that an editorial page discusses a product.
  return /(?:^|\.)(?:amazon\.[a-z.]+|mercadolivre\.com\.br|mercadolibre\.[a-z.]+|shopee\.[a-z.]+|ebay\.[a-z.]+|aliexpress\.com)$/i.test(host) ||
    /(?:^|\/)(?:produtos|products|product-page|produto|checkout|cart|carrinho)(?:\/|$)/i.test(path) ||
    /\b(?:comprar (?:online|agora)|adicione ao carrinho|add to (?:cart|basket)|free shipping|frete gr[aá]tis|order now|buy online)\b/i.test(title);
}
