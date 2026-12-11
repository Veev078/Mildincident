import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import { isIP } from 'node:net';
import ipaddr from 'ipaddr.js';
import { AppError } from '../errors.ts';
import { ImageBudget } from '../image-budget.ts';

export const PHOTO_BYTES_MAX = 10 * 1024 * 1024;
const publicError = () => new AppError(422, 'source_unavailable', 'The public original could not be verified. Try the original source page or a different image.');
const unsafe = () => new AppError(400, 'unsafe_source', 'Use a public HTTPS source on a supported host.');
const tooLarge = () => new AppError(413, 'image_size', 'The original exceeds the allowed download size.');
const pageRequests = new ImageBudget(4, 40, 30_000);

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

type PublicReply = { status: number; redirect?: string; contentType: string; bytes: Buffer };

// Pin the validated DNS result to the connection. When using a managed proxy, only its
// operator-configured public origins can be used and the proxy retains its egress enforcement.
export class PublicHttp {
  readonly allowed: Set<string>;
  readonly contact: string;
  readonly proxy: boolean;

  constructor(hosts: string[], contact: string) {
    this.allowed = new Set(hosts);
    this.contact = contact;
    this.proxy = Boolean(process.env.HTTPS_PROXY || process.env.https_proxy);
  }

  get(input: string, max: number, accept: string) {
    if (max === PHOTO_BYTES_MAX) return this.download(input, max, accept);
    return pageRequests.run('page', () => this.download(input, max, accept));
  }

  private async download(input: string, max: number, accept: string): Promise<{ url: string; contentType: string; bytes: Buffer }> {
    let url = publicUrl(input);
    const signal = AbortSignal.timeout(12_000);
    for (let hop = 0; hop < 4; hop++) {
      try {
        const headers = { Accept: accept, 'User-Agent': this.contact };
        let reply: PublicReply;
        if (this.proxy) {
          if (!this.allowed.has(url.hostname)) {
            throw new AppError(422, 'source_host_disabled', 'This original source host is unavailable in this environment.');
          }
          const response = await fetch(url, { headers, redirect: 'manual', signal });
          reply = {
            status: response.status, redirect: response.headers.get('location') || undefined,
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
                resolve({ status, redirect: response.headers.location, contentType: '', bytes: Buffer.alloc(0) });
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
          continue;
        }
        throw publicError();
      } catch (error) {
        if (error instanceof AppError) throw error;
        throw publicError();
      }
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
