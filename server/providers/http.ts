import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import { isIP } from 'node:net';
import ipaddr from 'ipaddr.js';
import { AppError } from '../errors.ts';

export const PHOTO_BYTES_MAX = 10 * 1024 * 1024;
const publicError = () => new AppError(422, 'source_unavailable', 'The public original could not be verified. Try the original source page or a different image.');
const unsafe = () => new AppError(400, 'unsafe_source', 'Use a public HTTPS source on a supported host.');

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

async function limitedBody(response: Response, max: number) {
  if (Number(response.headers.get('content-length') || 0) > max) {
    await response.body?.cancel();
    throw new AppError(413, 'image_size', 'The original exceeds the allowed download size.');
  }
  const reader = response.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (!reader) return Buffer.alloc(0);
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks, size);
      size += value.length;
      if (size > max) throw new AppError(413, 'image_size', 'The original exceeds the allowed download size.');
      chunks.push(value);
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

  async get(input: string, max: number, accept: string): Promise<{ url: string; contentType: string; bytes: Buffer }> {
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
              const parts: Buffer[] = [];
              let size = 0;
              if (status < 200 || status >= 300) {
                response.destroy();
                resolve({ status, redirect: response.headers.location, contentType: '', bytes: Buffer.alloc(0) });
                return;
              }
              response.on('data', (part: Buffer) => {
                size += part.length;
                if (size > max) response.destroy(new AppError(413, 'image_size', 'The original exceeds the allowed download size.'));
                else parts.push(part);
              });
              response.on('end', () => resolve({
                status, contentType: response.headers['content-type'] || '', bytes: Buffer.concat(parts, size),
              }));
              response.on('error', reject);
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

export async function credentialedJson(url: string, options: RequestInit, wait = 15_000) {
  const response = await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(wait) });
  const bytes = await limitedBody(response, 6_000_000);
  return { status: response.status, ok: response.ok, body: JSON.parse(bytes.toString('utf8')) as unknown };
}

export function originalHost(url: string, subject: string) {
  const { hostname: host, pathname } = publicUrl(url);
  if (host === 'artsandculture.google.com' && pathname.startsWith('/asset/')) return true;
  if (/(^|\.)(wikipedia\.org|wikimedia\.org|pinterest\.com|unsplash\.com|pexels\.com|openverse\.org|google\.com|bing\.com)$/.test(host)) return false;
  return !/(^|\.)nasa\.gov$/.test(host) || /\b(nasa|apollo|space shuttle|skylab|voyager|gemini|hubble|mars rover)\b/i.test(subject);
}
