import { load } from 'cheerio';
import { z } from 'zod';
import type { Idea, PhotoEvidence, Preset, RightsEvidence } from '../../shared/domain.ts';
import { AppError, measured } from '../errors.ts';
import { publicUrl, PublicHttp } from './http.ts';
import { originalHost } from './openai.ts';

type Json = Record<string, unknown>;
type SourceAdapter = {
  matches(url: URL): boolean;
  get(url: URL, http: PublicHttp): Promise<PhotoEvidence | null>;
};
const string = (value: unknown) => typeof value === 'string' ? value.trim() : '';
const object = (value: unknown): Json => value && typeof value === 'object' && !Array.isArray(value) ? value as Json : {};
const array = (value: unknown) => Array.isArray(value) ? value as unknown[] : [];
const licenseUri = (value: unknown) => string(value) || string(object(value).url || object(value)['@id']);
export const plain = (value: string) => load(value, {}, false).text().replace(/\s+/g, ' ').trim();
const limited = (value: unknown, length = 1000) => plain(string(value)).slice(0, length);
const clean = (value: unknown, base: string) => {
  if (typeof value !== 'string' || !value.trim()) return '';
  try { return publicUrl(value, base).href; } catch { return ''; }
};

export function normalized(text: string) {
  return text.normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}
const contains = (hay: string, needle: string) => needle.length > 2 && (' ' + hay + ' ').includes(' ' + needle + ' ');

const months = [
  'jan january janeiro enero', 'feb february fevereiro febrero', 'mar march marco marzo',
  'apr april abril', 'may maio mayo', 'jun june junho junio', 'jul july julho julio',
  'aug august agosto', 'sep sept september setembro septiembre', 'oct october outubro octubre',
  'nov november novembro noviembre', 'dec december dezembro diciembre',
].flatMap((words, index) => words.split(' ').map(word => [word, index + 1] as const));
const monthByWord = new Map(months);

function dateKey(value: string) {
  const iso = value.match(/\b((?:1[0-9]{3}|20[0-9]{2}))[-/](\d{1,2})[-/](\d{1,2})\b/);
  if (iso) return [Number(iso[1]), Number(iso[2]), Number(iso[3])].join('-');
  const words = normalized(value).split(' ').filter(word => word !== 'de' && word !== 'of');
  const year = words.find(word => /^(?:1[0-9]{3}|20[0-9]{2})$/.test(word));
  const month = words.findIndex(word => monthByWord.has(word));
  const day = [words[month - 1], words[month + 1]].find(word => /^\d{1,2}$/.test(word || ''));
  return year && month >= 0 && day ? [year, monthByWord.get(words[month]), Number(day)].join('-') : '';
}

export function classify(idea: Idea, photo: PhotoEvidence) {
  const wording = normalized(photo.title + ' ' + photo.description);
  const recordDate = normalized(photo.date + ' ' + photo.description);
  const names = [idea.subject, ...idea.aliases].map(normalized).filter(name => name.length >= 5);
  const hits = names.some(name => contains(wording, name));
  const years = [...idea.date.matchAll(/\b(?:1[0-9]{3}|20[0-9]{2})\b/g)].map(match => match[0]);
  const recordYears = [...photo.date.matchAll(/\b(?:1[0-9]{3}|20[0-9]{2})\b/g)].map(match => match[0]);
  const places = [idea.place, ...idea.place.split(/[,/]/).slice(0, 1)].map(normalized).filter(label => label.length >= 4);
  const day = dateKey(idea.date);
  const when = day ? dateKey(photo.date) === day || dateKey(photo.description) === day : years.some(year => contains(recordDate, year));
  const where = places.some(place => contains(wording, place));
  if (/\b(reenactment|reenacted|inspired by|replica of|stock photo|ai generated)\b/.test(wording)) {
    return { relevance: 'rejected', matchNote: 'The original record describes a reenactment, derivative or illustrative substitute.' } as const;
  }
  if (!hits) {
    return { relevance: 'uncertain', matchNote: 'The original image record does not identify this exact subject.' } as const;
  }
  if (['artwork', 'collection', 'event'].includes(idea.kind) && years.length && recordYears.length && !years.some(year => recordYears.includes(year))) {
    return { relevance: 'rejected', matchNote: 'The original image record dates this to a different event, work or edition.' } as const;
  }
  if (idea.kind === 'event' && day && dateKey(photo.date) && dateKey(photo.date) !== day) {
    return { relevance: 'rejected', matchNote: 'The image record identifies a different day of the event.' } as const;
  }
  if (idea.kind === 'event' && (!when || !where)) {
    return { relevance: 'contextual', matchNote: 'The record names the subject but lacks confirming date or location evidence.' } as const;
  }
  if (idea.kind === 'collection' && !when && !where && !names.some(name => name.split(' ').length >= 3 && contains(wording, name))) {
    return { relevance: 'contextual', matchNote: 'The record does not establish the specific collection or edition.' } as const;
  }
  return { relevance: 'exact', matchNote: 'The original image record identifies the specific subject' + (idea.kind === 'event' ? ', date and location.' : '.') } as const;
}

export function photoQueries(idea: Idea, direction: string, example?: PhotoEvidence, preset?: Preset) {
  const name = idea.subject.replace(/"/g, '');
  const year = idea.date.match(/\b\d{4}\b/)?.[0] || '';
  const exact = ['"' + name + '"', year, idea.place, ...idea.context.slice(0, 2)].filter(Boolean).join(' ');
  const specialist = { event: 'photographer archive original contact sheet', artwork: 'exhibition installation views gallery archive', collection: 'lookbook runway archive photographer', person: 'photographer original portrait archive', place: 'architect archive original photographs', object: 'catalogue collection original photograph' };
  const localized = { 'pt-BR': 'acervo fotográfico fotografia de época', en: 'original photographic archive', es: 'archivo fotográfico colección original', fr: 'archives photographiques fonds original' };
  const languages = preset?.researchLanguages.length ? preset.researchLanguages
    : /\bbrazil\b|brasil|recife|são paulo/i.test(idea.place + ' ' + idea.context.join(' ')) ? ['pt-BR'] as const : ['en'] as const;
  const local = languages.slice(0, 3).map((language, index) => {
    const alias = idea.aliases[index] || idea.aliases[0] || name;
    return ['"' + alias.replace(/"/g, '') + '"', year, idea.place, localized[language]].filter(Boolean).join(' ');
  });
  return [...new Set([exact, ...local, direction ? exact + ' ' + direction : '',
    example ? exact + ' ' + example.viewpoint + ' ' + new URL(example.source).hostname : '',
    exact + ' ' + specialist[idea.kind]].filter(Boolean))].slice(0, 7);
}

function evidence(source: string, fields: Pick<PhotoEvidence, 'imageUrl' | 'title' | 'description' | 'creator' | 'date'>, rights?: RightsEvidence): PhotoEvidence {
  return {
    ...fields, source, sourceName: new URL(source).hostname.replace(/^www\./, ''),
    relevance: 'uncertain', matchNote: '', vision: false, visualScore: 0, viewpoint: 'other',
    rights: rights || { kind: 'lead', url: source, license: '', statement: '', flags: [], checkedAt: new Date().toISOString() },
  };
}

function itemRights(url: string, license: string, statement: string, flags: string[] = [], kind: RightsEvidence['kind'] = 'item-record'): RightsEvidence {
  return { kind, url, license, statement, flags, checkedAt: new Date().toISOString() };
}

function restrictions(record: string) {
  return /all rights reserved|permission (?:is )?required|third.party rights|subject to additional restrictions|not (?:licensed|for commercial|for publication)|no derivatives|non.commercial use only|privacy or publicity rights|todos os direitos reservados|vedado o uso comercial|todos los derechos reservados/i.test(record)
    ? ['The original record flags additional rights or restrictions.'] : [];
}

const artInstitute: SourceAdapter = {
  matches: url => ['www.artic.edu', 'api.artic.edu'].includes(url.hostname) && /\/artworks\/\d+/.test(url.pathname),
  async get(url, http) {
    const id = url.pathname.match(/\/artworks\/(\d+)/)?.[1];
    const record = new URL('https://api.artic.edu/api/v1/artworks/' + id);
    record.searchParams.set('fields', 'id,title,image_id,is_public_domain,artist_display,artist_title,date_display,place_of_origin,description,credit_line,copyright_notice,alt_text');
    const item = object(object(await http.json(record)).data);
    const imageId = string(item.image_id);
    if (String(item.id) !== id || !/^[0-9a-f-]{36}$/i.test(imageId)) return null;
    const source = 'https://www.artic.edu/artworks/' + id;
    const license = item.is_public_domain === true ? 'https://creativecommons.org/publicdomain/zero/1.0/' : '';
    return evidence(source, {
      imageUrl: 'https://www.artic.edu/iiif/2/' + imageId + '/full/1686,/0/default.jpg',
      title: limited(item.title, 230), creator: limited(item.artist_title || item.artist_display, 180), date: limited(item.date_display, 100),
      description: [limited(item.title), limited(item.artist_display), limited(item.place_of_origin), limited(item.description)].filter(Boolean).join(' · ').slice(0, 1500),
    }, itemRights(record.href, license, license ? 'Item ' + id + ' flags its associated image as public domain under the museum Open Access policy.' : '',
      restrictions(string(item.copyright_notice))));
  },
};

const libraryOfCongress: SourceAdapter = {
  matches: url => ['www.loc.gov', 'loc.gov'].includes(url.hostname) && /\/item\//.test(url.pathname),
  async get(url, http) {
    const api = new URL(url);
    api.search = 'fo=json';
    const data = object(await http.json(api));
    const item = object(data.item);
    const imageUrl = array(item.image_url || data.image_url)
      .map(value => clean(value, url.href)).filter(value => value && !value.includes('image-not-available')).reverse()[0];
    if (!imageUrl) return null;
    const advisory = [item.rights_advisory, item.rights, data.rights, ...array(item.rights), ...array(data.rights)].map(limitedString).filter(Boolean).join(' ');
    const license = /(?:this (?:photograph|image|item|work) is (?:in the )?public domain|no copyright[\s–-]+united states)/i.test(advisory)
      ? 'https://creativecommons.org/publicdomain/mark/1.0/' : '';
    return evidence(url.href, {
      imageUrl, title: limited(item.title, 230),
      creator: limited(array(item.contributors)[0] || array(item.creator)[0], 180),
      date: limited(item.date, 100),
      description: [item.title, ...array(item.description), ...array(item.summary), ...array(item.location)].map(limitedString).filter(Boolean).join(' · ').slice(0, 1500),
    }, itemRights(url.href, license, advisory.slice(0, 1100), restrictions(advisory)));
  },
};
const limitedString = (value: unknown) => limited(value);

const metMuseum: SourceAdapter = {
  matches: url => ['www.metmuseum.org', 'metmuseum.org', 'collectionapi.metmuseum.org'].includes(url.hostname)
    && /\/(?:art\/collection\/search|objects)\/\d+(?:\/|$)/.test(url.pathname),
  async get(url, http) {
    const id = url.pathname.match(/\/(\d+)\/?$/)?.[1];
    const api = new URL('https://collectionapi.metmuseum.org/public/collection/v1/objects/' + id);
    const item = object(await http.json(api));
    const imageUrl = clean(item.primaryImage, api.href);
    if (String(item.objectID) !== id || !imageUrl) return null;
    const canonical = 'https://www.metmuseum.org/art/collection/search/' + id;
    const license = item.isPublicDomain === true ? 'https://creativecommons.org/publicdomain/zero/1.0/' : '';
    const creditedArtists = array(item.constituents).map(object).filter(entry => /artist|photographer/i.test(string(entry.role)))
      .map(entry => limited(entry.name, 100)).filter(Boolean).join(' and ');
    return evidence(canonical, {
      imageUrl, title: limited(item.title, 230), creator: creditedArtists.slice(0, 180) || limited(item.artistDisplayName, 180),
      date: limited(item.objectDate, 100),
      description: [item.title, item.objectDate, item.artistDisplayName, item.city, item.culture, item.medium, item.creditLine]
        .map(limitedString).filter(Boolean).join(' · ').slice(0, 1500),
    }, itemRights(api.href, license, license ? 'The Met Open Access object record marks this specific primary image public domain.' : ''));
  },
};

function imageObjects(node: unknown, remaining = 5): Json[] {
  if (remaining < 0) return [];
  if (Array.isArray(node)) return node.slice(0, 30).flatMap(value => imageObjects(value, remaining - 1));
  const entry = object(node);
  const own = (entry['@type'] === 'ImageObject' || array(entry['@type']).includes('ImageObject')) ? [entry] : [];
  return [...own, ...['@graph', 'image', 'associatedMedia', 'primaryImageOfPage', 'mainEntity'].flatMap(key => imageObjects(entry[key], remaining - 1))];
}

export function parseOriginalPage(html: string, url: string): PhotoEvidence[] {
  const $ = load(html);
  const og = clean($('meta[property="og:image"]').attr('content'), url);
  const entries = $('script[type="application/ld+json"]').slice(0, 18).toArray().flatMap(node => {
    try { return imageObjects(JSON.parse($(node).text())); } catch { return []; }
  }).map(item => ({ item, image: clean(item.contentUrl || item.url, url) })).filter(item => item.image);
  const figures = $('figure').slice(0, 36).toArray().flatMap(node => {
    const image = $(node).find('img').first();
    const src = clean(image.attr('data-src') || image.attr('src'), url);
    const caption = $(node).find('figcaption').first();
    const figureText = limited(caption.text());
    if (!src || !figureText) return [];
    return [{
      src, figureText, alt: limited(image.attr('alt'), 230),
      credit: limited(caption.find('[itemprop=creator], .photo-credit, .credit').first().text(), 160),
      date: limited(caption.find('time[datetime]').first().attr('datetime'), 100),
      license: clean(caption.find('a[rel~=license]').first().attr('href'), url),
    }];
  });
  return [...new Set([og, ...entries.map(entry => entry.image), ...figures.map(figure => figure.src)].filter(Boolean))]
    .slice(0, 18).flatMap(imageUrl => {
      const record = entries.find(entry => entry.image === imageUrl)?.item || {};
      const figure = figures.find(item => item.src === imageUrl);
      const imageTitle = limited(record.name || record.caption || figure?.alt || figure?.figureText, 230);
      const description = [limited(record.description), limited(record.caption), figure?.figureText].filter(Boolean).join(' · ').slice(0, 1500);
      if (!imageTitle && !description) return [];
      const credit = limited(record.creditText || object(record.creator).name || object(array(record.creator)[0]).name || record.creator || figure?.credit, 160);
      const license = licenseUri(record.license) || figure?.license || '';
      const rightsText = [limited(record.copyrightNotice), limited(record.usageInfo), limited(record.conditionsOfAccess), limited(record.acquireLicensePage), figure?.figureText].filter(Boolean).join(' ');
      const flags = restrictions(rightsText);
      const photoPermits = entries.filter(entry => entry.image === imageUrl).map(entry => licenseUri(entry.item.license));
      if ([...photoPermits, figure?.license].some(declaration => declaration && declaration !== license)) {
        flags.push('The original image has conflicting license declarations.');
      }
      if (record.acquireLicensePage && !license) flags.push('The original page requires obtaining a separate license.');
      return [evidence(url, {
        imageUrl, title: imageTitle || description.slice(0, 200), creator: credit,
        date: limited(record.dateCreated || record.datePublished || figure?.date, 100),
        description,
      }, license ? itemRights(url, license, 'The original page associates this license with the specific image record.', flags, 'image-object')
        : itemRights(url, '', rightsText, flags, 'lead'))];
    });
}

const archiveAdapters = [artInstitute, libraryOfCongress, metMuseum];
const Openverse = z.object({ results: z.array(z.object({ foreign_landing_url: z.string().nullish() })).max(50) });

export class OriginalSources {
  readonly http: PublicHttp;
  constructor(http: PublicHttp) { this.http = http; }

  async searchIndex(query: string, subject: string) {
    const url = new URL('https://api.openverse.org/v1/images/');
    url.search = new URLSearchParams({ q: query, license: 'cc0,pdm,by', page_size: '5' }).toString();
    return measured('openverse', 'original_leads', async () => Openverse.parse(await this.http.json(url)).results
      .flatMap(result => {
        const normalizedUrl = clean(result.foreign_landing_url, url.href);
        return normalizedUrl && originalHost(normalizedUrl, subject) ? [normalizedUrl] : [];
      }));
  }

  async searchArchive(idea: Idea) {
    if (idea.kind === 'artwork' || idea.kind === 'object') {
      const url = new URL('https://api.artic.edu/api/v1/artworks/search');
      url.search = new URLSearchParams({ q: idea.subject, fields: 'id,title', limit: '5' }).toString();
      return measured('art-institute', 'original_records', async () => array(object(await this.http.json(url)).data)
        .flatMap(record => {
          const item = object(record);
          const title = normalized(string(item.title));
          return typeof item.id === 'number' && [idea.subject, ...idea.aliases].some(name => contains(title, normalized(name)))
            ? ['https://www.artic.edu/artworks/' + item.id] : [];
        }));
    }
    const url = new URL('https://www.loc.gov/photos/');
    url.search = new URLSearchParams({ q: '"' + idea.subject + '" ' + (idea.date.match(/\d{4}/)?.[0] || ''), fo: 'json', c: '5' }).toString();
    return measured('library-of-congress', 'original_records', async () => array(object(await this.http.json(url)).results)
      .map(record => clean(object(record).id, url.href)).filter(link => /^https:\/\/www\.loc\.gov\/item\//.test(link)));
  }

  async originals(url: string, subject: string): Promise<PhotoEvidence[]> {
    const parsed = publicUrl(url);
    if (!originalHost(parsed.href, subject)) return [];
    const adapter = archiveAdapters.find(item => item.matches(parsed));
    if (adapter) {
      const photo = await adapter.get(parsed, this.http);
      return photo ? [photo] : [];
    }
    const result = await this.http.get(parsed.href, 2_000_000, 'text/html');
    if (!result.contentType.toLowerCase().includes('text/html') || !originalHost(result.url, subject)) return [];
    return parseOriginalPage(result.bytes.toString('utf8'), result.url);
  }

  async permission(asset: PhotoEvidence, request: { url: string; holder: string; grant: string }) {
    if (!asset.imageUrl) throw new AppError(422, 'permission_original', 'Add a publicly retrievable original before recording permission.');
    const reply = await this.http.get(request.url, 1_000_000, 'text/html');
    if (!reply.contentType.includes('text/html')) throw new AppError(422, 'permission_source', 'Use a public page containing the applicable written grant.');
    const $ = load(reply.bytes.toString('utf8'));
    const body = normalized($('body').text());
    const grant = normalized(request.grant);
    const linkedImage = $('a[href],img[src]').toArray().some(node =>
      clean($(node).attr('href') || $(node).attr('src'), reply.url) === asset.imageUrl);
    const onOriginalHost = new URL(reply.url).hostname === new URL(asset.source).hostname;
    const valid = linkedImage && onOriginalHost && contains(body, grant) && contains(grant, normalized(request.holder))
      && (!asset.creator || normalized(asset.creator) === normalized(request.holder))
      && /\b(authorize|grant|permit|permission)\b/.test(grant)
      && /\bcommercial\b/.test(grant) && /\b(instagram|social media)\b/.test(grant)
      && /\b(crop|cropping|edits|adaptation|adaptations)\b/.test(grant)
      && /\b(distribute|distribution|redistribute|redistribution)\b/.test(grant)
      && !/\b(no|not|noncommercial|except|unless|only|prohibited|revoked)\b/.test(grant);
    if (!valid) throw new AppError(422, 'permission_scope', 'The linked source must identify the original image and state who permits commercial social use, edits and distribution.');
    return {
      ...asset, creator: asset.creator || request.holder,
      rights: itemRights(reply.url, 'Documented social reuse', request.grant, asset.rights.flags, 'permission'),
    };
  }
}
