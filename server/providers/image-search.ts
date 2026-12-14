import { AppError, measured } from '../errors.ts';
import type { Store } from '../db.ts';
import { credentialedJson, originalHost, PublicHttp, publicUrl, retailImageLead } from './http.ts';
import type { PhotoTrace } from './types.ts';

export type DedicatedImageSearch = 'brave' | 'serpapi';
export type ImageSearchName = 'openverse' | DedicatedImageSearch;
export type ImageSearchQuery = { query: string; language?: string; creator?: string };
export type ImageSearchHit = {
  page: string; file: string; title: string; creator: string; tags: string; bytes?: number;
  dimensions?: { width: number; height: number };
};
export interface ImageSearchProvider {
  readonly name: ImageSearchName;
  search(query: ImageSearchQuery, trace?: PhotoTrace): Promise<ImageSearchHit[]>;
}

type Json = Record<string, unknown>;
const record = (value: unknown): Json => value && typeof value === 'object' && !Array.isArray(value) ? value as Json : {};
const string = (value: unknown, limit = 230) => typeof value === 'string' ? value.trim().slice(0, limit) : '';
const positive = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined;
const stock = /(?:^|\.)(?:stocksnap\.io|pixabay\.com|pexels\.com|unsplash\.com|depositphotos\.com|shutterstock\.com|rawpixel\.com|gettyimages\.com|alamy\.com|stock\.adobe\.com)$/i;
const proxy = /(?:^|\.)(?:serpapi\.com|imgs\.search\.brave\.com|gstatic\.com|openverse\.org|openverse\.engineering)$/i;

function safeUrl(value: unknown) {
  try { return publicUrl(string(value, 1800)).href; } catch { return ''; }
}

function hit(page: unknown, file: unknown, title: unknown, creator?: unknown, width?: unknown, height?: unknown, tags = '', bytes?: unknown): ImageSearchHit | null {
  const landing = safeUrl(page);
  if (!landing || !originalHost(landing, string(title)) || stock.test(new URL(landing).hostname) ||
      proxy.test(new URL(landing).hostname) || retailImageLead(landing, string(title))) return null;
  const x = positive(width);
  const y = positive(height);
  const image = safeUrl(file);
  return { page: landing, file: image && !proxy.test(new URL(image).hostname) ? image : '', title: string(title), creator: string(creator, 180), tags,
    dimensions: x && y && x < 100_000 && y < 100_000 ? { width: x, height: y } : undefined, bytes: positive(bytes) };
}

export function parseImageResults(provider: ImageSearchName, body: unknown, trace?: PhotoTrace) {
  const payload = record(body);
  const results = provider === 'serpapi' ? payload.images_results : payload.results;
  if (!Array.isArray(results)) {
    if (provider === 'serpapi' && !payload.error && record(payload.search_information).images_results_state === 'Fully empty') return [];
    throw new AppError(502, 'image_search_response', 'The image search provider returned an unexpected response.');
  }
  return results.slice(0, 30).flatMap(value => {
    const row = record(value);
    if (provider === 'openverse' && row.mature === true) return [];
    const properties = record(row.properties);
    const parsed = provider === 'brave' ? hit(row.url, properties.url, row.title, undefined, properties.width, properties.height)
      : provider === 'serpapi' ? hit(row.link, row.original, row.title, undefined, row.original_width, row.original_height)
      : hit(row.foreign_landing_url, row.url, row.title, row.creator, row.width, row.height,
        Array.isArray(row.tags) ? row.tags.slice(0, 12).map(tag => string(record(tag).name, 75)).join(' ') : '', row.filesize);
    if (!parsed && trace) {
      const source = safeUrl(provider === 'brave' ? row.url : provider === 'serpapi' ? row.link : row.foreign_landing_url);
      const file = safeUrl(provider === 'brave' ? properties.url : provider === 'serpapi' ? row.original : row.url);
      trace({ stage: 'index', outcome: source && retailImageLead(source, string(row.title)) ? 'retail-filter' : 'provider-source-filter',
        source: source || undefined, file: file || undefined, detail: string(row.title) });
    }
    return parsed ? [parsed] : [];
  });
}

export function openverseImageSearch(http: PublicHttp): ImageSearchProvider {
  return { name: 'openverse', search: (input, trace) => measured('openverse', 'original_leads', async () => {
    const terms: Record<string, string> = input.creator ? { title: input.query.slice(0, 200), creator: input.creator.slice(0, 200) } : { q: input.query.slice(0, 200) };
    const url = new URL('https://api.openverse.org/v1/images/');
    url.search = new URLSearchParams({ ...terms, license: 'cc0,pdm,by', page_size: '16', filter_dead: 'true' }).toString();
    return parseImageResults('openverse', await http.json(url), trace);
  }) };
}

export type ImageSearchConfig = { provider: DedicatedImageSearch; key: string; daily: number; monthly: number };

const usageDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', dateStyle: 'short' });

export function imageSearchAllowance(store: Store, config: Pick<ImageSearchConfig, 'provider' | 'daily' | 'monthly'>, now = Date.now()) {
  const day = usageDay.format(now);
  const start = usageDay.format(now - 31 * 24 * 60 * 60_000);
  const prefix = 'image-search/' + config.provider + '/';
  const key = prefix + day;
  const daily = Number(store.db.prepare('SELECT value FROM workspace_meta WHERE key=?').get(key)?.value || 0);
  const rolling = Number(store.db.prepare('SELECT COALESCE(SUM(CAST(value AS INTEGER)),0) AS used FROM workspace_meta WHERE key BETWEEN ? AND ?')
    .get(prefix + start, key)?.used || 0);
  return { day, daily, rolling, dailyLimit: config.daily, rollingLimit: config.monthly,
    blocked: daily >= config.daily ? 'daily' as const : rolling >= config.monthly ? 'rolling' as const : null };
}

export function reserveImageSearch(store: Store, config: ImageSearchConfig, now = Date.now()) {
  return store.transaction(() => {
    const { day, daily, blocked } = imageSearchAllowance(store, config, now);
    if (blocked) {
      throw new AppError(429, 'image_search_quota', 'Dedicated image search reached its workspace limit. Other source routes are still available.');
    }
    store.db.prepare('INSERT INTO workspace_meta VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
      .run('image-search/' + config.provider + '/' + day, String(daily + 1));
  });
}

export function configuredImageSearch(config: ImageSearchConfig | undefined, store: Store) {
  return config ? dedicatedImageSearch(config, () => reserveImageSearch(store, config)) : undefined;
}

export function dedicatedImageSearch(config: ImageSearchConfig, reserve: () => void): ImageSearchProvider {
  const { provider, key } = config;
  let pauseUntil = 0;
  let inFlight = false;
  return { name: provider, search: (input, trace) => measured(provider, 'image_search', async () => {
    if (inFlight) throw new AppError(429, 'image_search_busy', 'Dedicated image search is already running. Other source routes are still available.');
    if (pauseUntil > Date.now()) throw new AppError(429, 'image_search_paused', 'Dedicated image search is paused after a provider limit.');
    const local = input.language === 'pt-BR';
    const language = (input.language || 'en').split('-')[0];
    const query = [input.query, input.creator ? '"' + input.creator.replace(/"/g, '') + '"' : ''].filter(Boolean).join(' ').slice(0, 300);
    const headers: Record<string, string> = { Accept: 'application/json' };
    const url = provider === 'brave' ? new URL('https://api.search.brave.com/res/v1/images/search') : new URL('https://serpapi.com/search.json');
    if (provider === 'brave') {
      url.search = new URLSearchParams({ q: query, count: '20', country: local ? 'BR' : 'US', search_lang: language, safesearch: 'strict', spellcheck: 'false' }).toString();
      headers['X-Subscription-Token'] = key;
    } else {
      url.search = new URLSearchParams({ engine: 'google_images', q: query, gl: local ? 'br' : 'us', hl: language, safe: 'active', api_key: key }).toString();
    }
    reserve();
    inFlight = true;
    try {
      const result = await credentialedJson(url.href, { headers }, provider === 'serpapi' && local ? 12_000 : 8_000);
      if (!result.ok) {
        if ([401, 403, 429].includes(result.status)) pauseUntil = Date.now() + 5 * 60_000;
        throw new AppError(502, [401, 403].includes(result.status) ? 'image_search_access' : result.status === 429 ? 'image_search_rate' : 'image_search_response',
          'The dedicated image search is unavailable. Other source routes are still available.');
      }
      return parseImageResults(provider, result.body, trace);
    } catch (error) {
      // The SerpApi key is a query parameter. Never surface a provider URL or its raw error.
      if (error instanceof AppError) throw error;
      if (error instanceof Error && ['TimeoutError', 'AbortError'].includes(error.name)) {
        throw new AppError(504, 'image_search_timeout', 'The dedicated image search exceeded its deadline. Original source routes are still available.');
      }
      throw new AppError(502, 'image_search_unavailable', 'The dedicated image search could not be reached.');
    } finally { inFlight = false; }
  }) };
}
