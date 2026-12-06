import { load } from 'cheerio';
import { z } from 'zod';
import type { Idea, PhotoEvidence, Preset, RightsEvidence } from '../../shared/domain.ts';
import { AppError, measured } from '../errors.ts';
import { imageRights } from '../rights.ts';
import { originalHost, publicUrl, PublicHttp } from './http.ts';

type Json = Record<string, unknown>;
type SourceAdapter = {
  matches(url: URL): boolean;
  get(url: URL, http: PublicHttp): Promise<PhotoEvidence | null>;
};
const string = (value: unknown) => typeof value === 'string' ? value.trim() : '';
const object = (value: unknown): Json => value && typeof value === 'object' && !Array.isArray(value) ? value as Json : {};
const array = (value: unknown) => Array.isArray(value) ? value as unknown[] : [];
const licenseUri = (value: unknown) => string(value) || string(object(value).url || object(value)['@id']);
export const plain = (value: string) => (/[<&]/.test(value) ? load(value, {}, false).text() : value).replace(/\s+/g, ' ').trim();
const limited = (value: unknown, length = 1000) => plain(string(value).slice(0, length * 6)).slice(0, length);
const clean = (value: unknown, base: string) => {
  if (typeof value !== 'string' || !value.trim()) return '';
  try { return publicUrl(value, base).href; } catch { return ''; }
};

export function normalized(text: string) {
  return text.normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}
const contains = (hay: string, needle: string) => needle.length > 2 && (' ' + hay + ' ').includes(' ' + needle + ' ');
const rasterFile = /\.(?:jpeg|jpg|png|webp|gif)$/i;
const digitalArtifact = (value: string) => /\b(screenshots?|screen captures?|capturas? de tela|capturas? de pantalla|captures? d ecran|pixel sprites?|game sprites?|mobile (?:phone )?wallpapers?|(?:cell ?phone|handset|desktop|phone) backgrounds?|phone wallpapers?|(?:papeis|papel) de parede (?:de|para) celular|fondos? de pantalla|fonds? d ecran)\b/.test(normalized(value));
export const concernsDigitalArtifact = (idea: Idea) => digitalArtifact([idea.title, idea.subject, ...idea.aliases, ...idea.context, idea.visuals.note].join(' '));
const hobbyScenes = [
  { topic: /\b(varzea|amateur football|community soccer|futebol amador)\b/, subject: /\b(futebol|football|soccer)\b/, view: /\b(campo|partida|jogo|field|pitch|match)\b/, pt: 'futebol de várzea campo jogo', en: 'amateur football pitch match' },
  { topic: /\b(skateboard|skateboarding|pista de skate|cena do skate)\b/, subject: /\b(skate|skateboard|skateboarding)\b/, view: /\b(pista|manobra|park|ramp|rampa)\b/, pt: 'skate pista manobra', en: 'skateboarding park ramp' },
  { topic: /\b(baile funk|pancadao|funk parties|paredoes de som)\b/, subject: /\b(funk|pancadao)\b/, view: /\b(baile|paredao|paredoes|sound system|speakers)\b/, pt: 'baile funk paredão caixas som', en: 'funk party sound system speakers' },
  { topic: /\b(sarau|slam poetry|poetry slam|slam de poesia)\b/, subject: /\b(sarau|slam|poetry|poesia)\b/, view: /\b(microfone|palco|publico|microphone|stage|audience)\b/, pt: 'slam poesia público palco', en: 'poetry slam microphone audience' },
];
const sceneWords = (idea: Idea) => normalized([idea.subject, idea.title, idea.commission?.sketch?.familiarEntry].filter(Boolean).join(' '));
const namedSceneExclusions = /\b(museum exhibition|exhibition panel|administrative meeting|committee meeting|chapel|exposicao de museu|reuniao administrativa|capela)\b/;
const scene = (idea: Idea) => hobbyScenes.find(entry => entry.topic.test(sceneWords(idea)));

export function visualSearchPlan(idea: Idea, local: boolean) {
  const place = idea.place.split(/[,/]/)[0]?.trim();
  const activity = scene(idea);
  const shot = idea.commission?.cover || idea.visuals.note;
  const query = activity ? [local ? activity.pt : activity.en, place].filter(Boolean).join(' ')
    : [idea.aliases[0] || idea.subject, place].filter(Boolean).join(' ');
  return {
    query,
    shots: [shot, concernsDigitalArtifact(idea) ? 'Original file or a documented period display' :
      activity ? 'A wider frame of the activity and its setting' : 'A second view that shows the documented detail in use'],
  };
}

export function sceneContext(idea: Idea, photo: PhotoEvidence) {
  if (idea.kind !== 'place' && (idea.kind === 'event' || idea.commission?.sketch?.grain !== 'ritual')) return;
  if (idea.commission?.items.length || photo.pageContextOnly) return;
  const activity = scene(idea);
  const place = idea.place.split(/[,/]/)[0]?.trim();
  if (!activity || !place || place.length < 4) return;
  const wording = normalized(photo.title + ' ' + photo.description);
  if (!contains(wording, normalized(place)) || !activity.subject.test(wording) || !activity.view.test(wording) ||
    namedSceneExclusions.test(wording) || /\b(stock photo|recreation|reenactment|ai generated)\b/.test(wording)) return;
  return place;
}

const months = [
  'jan january janeiro enero janvier', 'feb february fevereiro febrero fevrier', 'mar march marco marzo mars',
  'apr april abril avril', 'may maio mayo mai', 'jun june junho junio juin', 'jul july julho julio juillet',
  'aug august agosto aout', 'sep sept september setembro septiembre septembre', 'oct october outubro octubre octobre',
  'nov november novembro noviembre novembre', 'dec december dezembro diciembre decembre',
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
  const byline = ['artwork', 'collection', 'object'].includes(idea.kind) && idea.subject.match(/^(.+?)\s+by\s+(.+)$/i);
  const workAndMaker = Boolean(byline && contains(wording, normalized(byline[1])) &&
    contains(wording + ' ' + normalized(photo.creator), normalized(byline[2])));
  const hits = workAndMaker || names.some(name => contains(wording, name));
  const years = [...idea.date.matchAll(/\b(?:1[0-9]{3}|20[0-9]{2})\b/g)].map(match => match[0]);
  const recordYears = [...photo.date.matchAll(/\b(?:1[0-9]{3}|20[0-9]{2})\b/g)].map(match => match[0]);
  const places = [idea.place, ...idea.place.split(/[,/]/).slice(0, 1)].map(normalized).filter(label => label.length >= 4);
  const day = dateKey(idea.date);
  const when = day ? dateKey(photo.date) === day || dateKey(photo.description) === day : years.some(year => contains(recordDate, year));
  const where = places.some(place => contains(wording, place));
  if (/\b(reenactment|reenacted|inspired by|replica of|stock photo|ai generated)\b/.test(wording)) {
    return { relevance: 'rejected', matchNote: 'The original record describes a reenactment, derivative or illustrative substitute.' } as const;
  }
  const genericTitle = /^(untitled|sem titulo|sin titulo|sans titre|unknown|unidentified)( \d+)?$/.test(normalized(idea.subject));
  const namedAlias = idea.aliases.some(alias => contains(wording, normalized(alias)));
  const matchingMaker = idea.context.some(name => contains(normalized(photo.creator), normalized(name)));
  if (!hits || (genericTitle && !namedAlias && !(when && where && matchingMaker))) {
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
  if (idea.kind === 'collection' && !when && !where && !workAndMaker && !names.some(name => name.split(' ').length >= 3 && contains(wording, name))) {
    return { relevance: 'contextual', matchNote: 'The record does not establish the specific collection or edition.' } as const;
  }
  if (photo.pageContextOnly) {
    return { relevance: 'contextual', matchNote: 'The original page identifies the subject. The frame needs its own identifying record.' } as const;
  }
  return { relevance: 'exact', matchNote: 'The original image record identifies the specific subject' + (idea.kind === 'event' ? ', date and location.' : '.') } as const;
}

export function subjectsFor(idea: Idea): Idea[] {
  return idea.commission?.items.length ? idea.commission.items.map(item => ({
    ...idea, ...item, context: [],
  })) : [idea];
}

export function identify(idea: Idea, photo: PhotoEvidence) {
  const priority = { exact: 3, contextual: 2, uncertain: 1, rejected: 0 };
  const matched = subjectsFor(idea).map(subject => ({ subject, ...classify(subject, photo) }))
    .sort((a, b) => priority[b.relevance] - priority[a.relevance]);
  const best = matched[0];
  if (matched[1]?.relevance === 'exact' && best.relevance === 'exact') {
    return { subject: best.subject, relevance: 'contextual' as const, matchNote: 'The page describes multiple items without identifying which one this image shows.' };
  }
  if (best.relevance === 'uncertain' && !photo.pageContextOnly &&
      scene(idea) && namedSceneExclusions.test(normalized(photo.title + ' ' + photo.description))) {
    return { subject: best.subject, relevance: 'rejected' as const, matchNote: 'The source describes a different scene.' };
  }
  return best;
}

export function orderPhotoCandidates(entries: { photo: PhotoEvidence; subject: Idea }[], coverSource?: string) {
  const importance = { exact: 30, contextual: 20, uncertain: 10, rejected: 0 };
  const options = entries.map(entry => ({
    entry, origin: entry.photo.sourceName.replace(/^www\./, '').toLowerCase(),
    rank: importance[entry.photo.relevance] + (imageRights(entry.photo, true).status === 'ready' ? 5 : 0)
      + (entry.photo.rights.kind !== 'lead' ? 2 : 0) + (entry.photo.source === coverSource ? 1 : 0),
  }));
  const seen = new Map<string, number>();
  const sorted: typeof entries = [];
  const score = (option: typeof options[number]) => option.rank - Math.min(3, seen.get(option.origin) || 0);
  while (options.length) {
    const best = options.reduce((index, option, current) => score(option) > score(options[index]) ? current : index, 0);
    const [{ entry, origin }] = options.splice(best, 1);
    sorted.push(entry);
    seen.set(origin, (seen.get(origin) || 0) + 1);
  }
  return sorted;
}

export function confirmSparseRecord(subject: Idea, photo: PhotoEvidence, visibleIdentity: string | null) {
  if (!visibleIdentity || photo.relevance === 'rejected' || photo.pageContextOnly) return false;
  const names = [subject.subject, ...subject.aliases].map(normalized).filter(name => name.length >= 5);
  const record = normalized(photo.title + ' ' + photo.description);
  const visible = normalized(visibleIdentity);
  // The bytes must add independent identity evidence, and must agree with the original's subject record.
  return names.some(name => contains(record, name) && contains(visible, name))
    && classify(subject, { ...photo, description: photo.description + ' ' + visibleIdentity }).relevance === 'exact';
}

export function photoQueries(idea: Idea, direction: string, example?: PhotoEvidence, preset?: Preset) {
  const name = idea.subject.replace(/"/g, '');
  const year = idea.date.match(/\b\d{4}\b/)?.[0] || '';
  const exact = ['"' + name + '"', year, idea.place, ...idea.context.slice(0, 2)].filter(Boolean).join(' ');
  const specialist = { event: 'photographer event gallery contact sheet photo credit', artwork: 'artist studio installation views original documentation', collection: 'official lookbook runway production photo credits', person: 'photographer portrait series magazine photo credit', place: 'architect photographer original photographs', object: 'designer maker original product photographs catalogue' };
  const localized = { 'pt-BR': 'acervo fotográfico fotos originais crédito fotógrafo', en: 'original photo photographer credit portfolio', es: 'fotos originales crédito fotógrafo portafolio', fr: 'photos originales crédit photographe portfolio' };
  const files = { 'pt-BR': 'arquivo original captura de tela download', en: 'original file screenshot download pixel dimensions', es: 'archivo original captura de pantalla descarga', fr: 'fichier original capture écran téléchargement' };
  const languages = preset?.researchLanguages.length ? preset.researchLanguages
    : /\bbrazil\b|brasil|recife|são paulo/i.test(idea.place + ' ' + idea.context.join(' ')) ? ['pt-BR'] as const : ['en'] as const;
  const local = languages.slice(0, 3).map((language, index) => {
    const alias = idea.aliases[index] || idea.aliases[0] || name;
    return ['"' + alias.replace(/"/g, '') + '"', year, idea.place, localized[language]].filter(Boolean).join(' ');
  });
  const maker = idea.commission?.sketch?.imageMaker;
  const byline = maker ? '"' + maker.replace(/"/g, '') + '" "' + name + '" ' + year : '';
  const artifact = concernsDigitalArtifact(idea);
  const nativeFiles = artifact ? '"' + name + '" ' + files[languages[0]] : '';
  const alias = idea.aliases[0] ? '"' + idea.aliases[0].replace(/"/g, '') + '" ' + year : exact;
  const frame = example ? [alias, example.viewpoint, example.source.startsWith('https://') ? new URL(example.source).hostname : ''].filter(Boolean).join(' ') : '';
  return [...new Set([byline, nativeFiles, direction ? alias + ' ' + direction : '', frame, exact, ...local,
    alias + ' ' + specialist[idea.kind]].filter(Boolean))].slice(0, 7);
}

export function factualExcerpt(html: string, phrase: string) {
  const page = load(html);
  page('script,style,noscript,nav,footer,header,aside,[hidden],[aria-hidden=true]').remove();
  const scope = page('main').first().length ? page('main').first() : page('body');
  const terms = [...new Set(normalized(phrase).split(' ').filter(word => word.length >= 4))];
  const sections = scope.find('h1,h2,p,figcaption,blockquote,dl').slice(0, 160).toArray()
    .map(node => limited(page(node).text(), 720)).filter(part => part.length >= 24);
  const matches = sections.map((part, index) => {
    const words = new Set(normalized(part).split(' '));
    return { index, hits: terms.filter(term => words.has(term)).length };
  }).sort((a, b) => b.hits - a.hits || a.index - b.index);
  const chosen = matches.filter(match => match.hits > 0).slice(0, 4).sort((a, b) => a.index - b.index);
  const title = limited(page('meta[property="og:title"]').attr('content') || page('title').text(), 180);
  const description = limited(page('meta[name=description]').attr('content'), 350);
  return [...new Set([title, description, ...chosen.map(entry => sections[entry.index])].filter(Boolean))].join('\n').slice(0, 2200);
}

function evidence(source: string, fields: Pick<PhotoEvidence, 'imageUrl' | 'title' | 'description' | 'creator' | 'date'>, rights?: RightsEvidence): PhotoEvidence {
  return {
    ...fields, source, sourceName: new URL(source).hostname.replace(/^www\./, ''),
    relevance: 'uncertain', matchNote: '', vision: false, visualScore: 0, viewpoint: 'other',
    ...(digitalArtifact(fields.title + ' ' + fields.description) ? { medium: 'digital-artifact' as const } : {}),
    rights: rights || { kind: 'lead', url: source, license: '', statement: '', flags: [], checkedAt: new Date().toISOString() },
  };
}

function itemRights(url: string, license: string, statement: string, flags: string[] = [], kind: RightsEvidence['kind'] = 'item-record'): RightsEvidence {
  return { kind, url, license, statement, flags, checkedAt: new Date().toISOString() };
}

const commonsFile = (url: URL) => url.hostname === 'commons.wikimedia.org' && /^\/wiki\/File:[^/]+\.(?:jpe?g|png|webp)$/i.test(url.pathname);

async function commonsOriginal(url: URL, http: PublicHttp): Promise<PhotoEvidence | null> {
  const title = decodeURIComponent(url.pathname.slice('/wiki/'.length)).replace(/_/g, ' ');
  const endpoint = new URL('https://commons.wikimedia.org/w/api.php');
  endpoint.search = new URLSearchParams({ action: 'query', titles: title, prop: 'imageinfo', iiprop: 'url|size|extmetadata',
    iiurlwidth: '1600', format: 'json', formatversion: '2' }).toString();
  const response = object(await http.json(endpoint));
  const record = object(array(object(response.query).pages)[0]);
  if (normalized(string(record.title)) !== normalized(title)) return null;
  const file = object(array(record.imageinfo)[0]);
  const imageUrl = clean(file.thumburl || file.url, url.href);
  if (!imageUrl || new URL(imageUrl).hostname !== 'upload.wikimedia.org') return null;
  const metadata = object(file.extmetadata);
  const field = (name: string, length = 1000) => limited(object(metadata[name]).value, length);
  const license = field('LicenseUrl', 280);
  const restriction = field('Restrictions');
  const attribution = field('Attribution', 180);
  const flags = restriction && !/^(?:none|no restrictions)$/i.test(restriction) ? ['The file has additional restrictions.'] :
    restrictions(field('Permission'));
  return evidence(url.href, { imageUrl, creator: attribution || field('Artist', 180),
    title: field('ObjectName', 230) || title.slice(5, -4), date: field('DateTimeOriginal', 100),
    description: [field('ImageDescription'), field('Credit')].filter(Boolean).join(' · ').slice(0, 1500) },
  itemRights(url.href, license, license ? 'License recorded for this file by the source repository.' : '', flags));
}

const stripLayout = (html: string) => html.replace(
  /<script\b(?![^>]*\bapplication\/ld\+json\b)[^>]*>[\s\S]*?<\/script\s*>|<(style|svg)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '',
);

export function flickrOriginal(html: string, source: string): PhotoEvidence | null {
  const url = new URL(source);
  const id = url.pathname.match(/^\/photos\/[^/]+\/(\d+)\/?$/)?.[1];
  if (!id || !['www.flickr.com', 'flickr.com'].includes(url.hostname)) return null;
  const $ = load(stripLayout(html));
  const meta = (key: string) => $('meta[property="' + key + '"],meta[name="' + key + '"]').first().attr('content');
  const image = clean(meta('og:image:secure_url') || meta('og:image'), source);
  if (!image || !/^https:\/\/(?:live|farm\d+)\.staticflickr\.com$/.test(new URL(image).origin) ||
      !new URL(image).pathname.split('/').at(-1)?.startsWith(id + '_')) return null;
  const title = limited(meta('og:title'), 230);
  if (!title) return null;
  const creator = limited(meta('author') || $('.owner-name').first().text() || $('[itemprop=creator]').first().text(), 180);
  const description = limited($('.description').first().text() || meta('og:description'), 1200);
  const licenses = [...new Set($('[rel~=license],.photo-license-url,.cc-license').slice(0, 20).toArray()
    .map(node => clean($(node).attr('href'), source)).filter(link => /^https:\/\/creativecommons\.org\//i.test(link)))];
  const license = licenses.length === 1 ? licenses[0] : '';
  const flags = licenses.length > 1 ? ['The photo page lists conflicting licenses.'] : [];
  return evidence(source, { imageUrl: image, title, creator, description,
    date: limited($('time[datetime]').first().attr('datetime') || meta('datePublished'), 100) },
  license || flags.length ? itemRights(source, license, 'License shown on the originating Flickr photograph page.', flags, 'image-object') : undefined);
}

function restrictions(record: string) {
  return /all rights reserved|permission (?:is )?required|third.party rights|subject to additional restrictions|not (?:licensed|for commercial|for publication)|no derivatives|non.commercial use only|privacy or publicity rights|todos os direitos reservados|direitos de terceiros|vedado o uso comercial|todos los derechos reservados|derechos de terceros|tous droits réservés|droits de tiers/i.test(record)
    ? ['The original record flags additional rights or restrictions.'] : [];
}

function socialGrantScope(value: string) {
  const grant = normalized(value);
  return /\b(authoriz(?:e|es|ed)|grant(?:s|ed)?|permit(?:s|ted)?|permission|autoriz(?:a|am|ado|amos|acao)|permit(?:e|imos|ido)|permissao|autorisation|autorise)\b/.test(grant)
    && /\b(commercial|comercial)\b/.test(grant)
    && /\b(instagram|social media|social channels|redes sociales|redes sociais|reseaux sociaux)\b/.test(grant)
    && /\b(crop|cropping|edit|edits|editing|adaptation|adaptations|recorte|recortes|edicao|edicoes|edicion|ediciones|adaptacao|adaptacoes|recadrage|modification)\b/.test(grant)
    && /\b(distribute|distribution|redistribute|redistribution|distribuir|distribuicao|distribucion|redistribuir|redistribuicao|difusao|diffusion)\b/.test(grant)
    && !/\b(no (?:commercial|use|edits?|cropping|rights?|distribution|permission)|not|non ?commercial|except|unless|only|prohibited|revoked|nao|salvo|exceto|apenas|somente|proibido|prohibido|interdit|uniquement|sauf)\b/.test(grant);
}

function privateThumbnailGrant(value: string) {
  const grant = normalized(value);
  return /\b(may (?:display|reproduce)|permit(?:s|ted)? (?:display|reproduction)|autoriza a (?:exibicao|reproducao))\b/.test(grant)
    && /\b(thumbnails?|miniaturas?)\b/.test(grant)
    && /\b(private research|pesquisa privada)\b/.test(grant)
    && !/\b(no|not|except|unless|prohibited|revoked|nao|exceto|proibido)\b/.test(grant);
}

const licenseKey = (license: string) => license.toLowerCase().replace(/^http:/, 'https:')
  .replace(/\/(?:deed|legalcode)(?:\.[a-z_/-]+)?\/?$/, '').replace(/\/$/, '');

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

const rijksItem = (url: URL) => url.hostname === 'www.rijksmuseum.nl' &&
  /^\/(?:en|nl)\/(?:collection|collectie)\/object\/[^/]+--[a-f0-9]{32}\/?$/i.test(url.pathname);

async function rijksOriginal($: ReturnType<typeof load>, source: string, http: PublicHttp): Promise<PhotoEvidence | null> {
  const scope = $('main').first();
  const title = limited(scope.find('h1').first().text() || $('h1').first().text(), 230);
  const ids = [...new Set(scope.find('a[href^="https://id.rijksmuseum.nl/"]').toArray()
    .map(node => $(node).attr('href')).filter(link => /^https:\/\/id\.rijksmuseum\.nl\/\d+$/.test(link || '')))];
  if (!title || ids.length !== 1 || !ids[0]) return null;

  let atRights = false;
  const licenses = [...new Set(scope.find('h2, a[href]').toArray().flatMap(node => {
    const element = $(node);
    if (element.is('h2')) atRights = /^(acquisition and rights|verwerving en rechten|verwerving en auteursrecht)$/.test(normalized(element.text()));
    if (!atRights || !element.is('a')) return [];
    const license = clean(element.attr('href'), source);
    return /^https:\/\/creativecommons\.org\//.test(license) ? [license] : [];
  }))];
  const linkedRecord = async (id: string) => {
    const match = id.match(/^https:\/\/id\.rijksmuseum\.nl\/(\d+)$/);
    if (!match) return {};
    const data = object(await http.json(new URL('https://data.rijksmuseum.nl/' + match[1] + '?_profile=la-framed')));
    return data.id === id ? data : {};
  };
  const objectRecord = await linkedRecord(ids[0]);
  const views = array(objectRecord.shows).map(object).filter(item => item.type === 'VisualItem');
  if (views.length !== 1) return null;
  const visual = await linkedRecord(string(views[0].id));
  const files = array(visual.digitally_shown_by).map(object).filter(item => item.type === 'DigitalObject');
  if (files.length !== 1) return null;
  const file = await linkedRecord(string(files[0].id));
  const points = array(file.access_point).map(entry => string(object(entry).id));
  const imageIds = [...new Set(points.flatMap(url => {
    const match = url.match(/^https:\/\/iiif\.micr\.io\/([A-Za-z0-9]+)\/full\//);
    return match ? [match[1]] : [];
  }))];
  if (imageIds.length !== 1) return null;

  const production = object(objectRecord.produced_by);
  const makers = array(production.carried_out_by).map(entry => string(object(entry)._label)).filter(Boolean).join(' and ');
  const creator = limited(makers, 160) || 'Rijksmuseum';
  const date = limited(object(production.timespan)._label, 100);
  const license = licenses.length === 1 ? licenses[0] : '';
  const flags = licenses.length > 1 ? ['The item lists conflicting licenses.'] : [];
  return evidence(source, { imageUrl: 'https://iiif.micr.io/' + imageIds[0] + '/full/!1600,1600/0/default.jpg',
    title, creator, date, description: factualExcerpt($.html(), title).slice(0, 1500) },
  itemRights(source, license, license ? 'The item’s Copyright section documents reuse and the Linked Art record identifies its sole digital image.' : '', flags));
}

function imageObjects(node: unknown, remaining = 5): Json[] {
  if (remaining < 0) return [];
  if (Array.isArray(node)) return node.slice(0, 30).flatMap(value => imageObjects(value, remaining - 1));
  const entry = object(node);
  const types = [entry['@type'], ...array(entry['@type'])].map(string);
  const own = types.some(type => type === 'ImageObject' || type === 'https://schema.org/ImageObject') ? [entry] : [];
  return [...own, ...['@graph', 'image', 'associatedMedia', 'primaryImageOfPage', 'mainEntity'].flatMap(key => imageObjects(entry[key], remaining - 1))];
}

function iiifText(value: unknown): string {
  if (typeof value === 'string') return limited(value);
  if (!value || typeof value !== 'object') return '';
  if (Array.isArray(value)) return value.slice(0, 8).map(iiifText).filter(Boolean).join(' · ');
  const entry = object(value);
  if (entry['@value']) return limited(entry['@value']);
  return iiifText(entry.pt || entry['pt-BR'] || entry.en || entry.none || Object.values(entry)[0]);
}

export function parseManifest(json: unknown, url: string, source = url): PhotoEvidence[] {
  const manifest = object(json);
  const contexts = [manifest['@context'], ...array(manifest['@context'])].map(string);
  if (!contexts.some(context => /^https?:\/\/iiif\.io\/api\/presentation\/[23]\//.test(context))
      || !['Manifest', 'sc:Manifest'].includes(string(manifest.type || manifest['@type']))) return [];
  const title = iiifText(manifest.label);
  const summary = iiifText(manifest.summary || manifest.description);
  const metadata = array(manifest.metadata).slice(0, 14).map(value => {
    const item = object(value);
    return { label: normalized(iiifText(item.label)), value: iiifText(item.value) };
  });
  const field = (pattern: RegExp) => metadata.find(entry => pattern.test(entry.label))?.value || '';
  const date = field(/^(date|data|created|data de criacao|date created)$/);
  const creator = field(/^(creator|criador|author|autor|photographer|fotografo|artist|artista)$/);
  const credit = [iiifText(object(manifest.requiredStatement).value), iiifText(manifest.attribution), field(/^(rights|credit|copyright|direitos)$/)].filter(Boolean).join(' · ');
  const canvases = [...array(manifest.items), ...array(object(array(manifest.sequences)[0]).canvases)].slice(0, 8);
  return canvases.flatMap(value => {
    const canvas = object(value);
    const paintings = array(canvas.items).slice(0, 3).flatMap(page => array(object(page).items).slice(0, 4))
      .concat(array(canvas.images).slice(0, 4)).map(object)
      .filter(item => ['painting', 'sc:painting'].includes(string(item.motivation)));
    return paintings.flatMap(painting => {
      const image = object(painting.body || painting.resource);
      if (!['Image', 'dctypes:Image'].includes(string(image.type || image['@type'])) && !/^image\//.test(string(image.format))) return [];
      const service = object(array(image.service)[0] || image.service);
      const serviceId = clean(service.id || service['@id'], url);
      const isV3 = service.type === 'ImageService3';
      const isV2 = service.type === 'ImageService2' || /\/image\/2\//.test(string(service['@context']));
      const width = typeof image.width === 'number' && image.width > 0 ? Math.min(image.width, 1600) : 1600;
      const imageUrl = serviceId && (isV2 || isV3) ? serviceId.replace(/\/$/, '') + '/full/' + width + ',/0/default.jpg'
        : clean(image.id || image['@id'], url);
      if (!imageUrl) return [];
      // A collection, manifest or canvas statement can describe other material. Only a
      // declaration on this painting body establishes automatic image reuse.
      const license = licenseUri(image.rights || image.license);
      const sourceFlags = restrictions([credit, iiifText(canvas.requiredStatement), iiifText(image.rights), iiifText(image.license)].join(' '));
      if (license && [manifest.rights, manifest.license, canvas.rights, canvas.license].map(licenseUri)
        .some(declaration => declaration && declaration.replace(/\/$/, '') !== license.replace(/\/$/, ''))) {
        sourceFlags.push('The IIIF record has conflicting rights declarations.');
      }
      return [evidence(source, {
        imageUrl, title: limited(iiifText(image.label) || iiifText(canvas.label) || (canvases.length === 1 ? title : ''), 230),
        description: [canvases.length === 1 ? title : '', canvases.length === 1 ? summary : '', ...metadata.filter(entry => /place|location|local|description|descricao/.test(entry.label)).map(entry => entry.value)].filter(Boolean).join(' · ').slice(0, 1500),
        creator: creator.slice(0, 180), date: date.slice(0, 100),
      }, itemRights(url, license, license ? 'The painting resource in this original IIIF manifest declares its own license.' : credit.slice(0, 1100), sourceFlags, license ? 'image-object' : 'lead'))];
    });
  }).slice(0, 12);
}

export function parseOriginalPage(html: string, url: string, $ = load(html)): PhotoEvidence[] {
  const meta = (key: string) => $('meta[property="' + key + '"]').attr('content') || $('meta[name="' + key + '"]').attr('content');
  const og = clean(meta('og:image:secure_url') || meta('og:image'), url);
  const content = $('main, article, [role=main]').first();
  const pageTitle = limited(content.find('h1').first().text() || $('h1').first().text() || meta('og:title'), 230);
  const pageSummary = limited(meta('description') || meta('og:description'));
  function imageSource(image: ReturnType<typeof $>) {
    const picture = image.closest('picture').find('source:not([media])').first();
    const sets = [image.attr('data-srcset'), image.attr('srcset'), picture.attr('data-srcset'), picture.attr('srcset')];
    const variants = sets.filter(Boolean).flatMap(set => set!.split(',').slice(0, 16))
      .map(value => value.trim().split(/\s+/)).filter(parts => /^\d+w$/.test(parts[1] || ''))
      .map(([value, size]) => ({ url: clean(value, url), width: parseInt(size, 10) })).filter(entry => entry.url && entry.width <= 2400)
      .sort((a, b) => b.width - a.width);
    const resized = variants.find(entry => entry.width >= 800 && entry.width <= 1800) || variants.find(entry => entry.width >= 800);
    const original = clean(image.closest('a[href]').attr('href'), url);
    return [
      resized?.url, image.attr('data-full'), image.attr('data-original'),
      original && rasterFile.test(new URL(original).pathname) ? original : '',
      image.attr('data-src'), image.attr('data-lazy-src'), image.attr('src'), variants[0]?.url,
    ].map(value => clean(value, url)).find(Boolean) || '';
  }
  const linkedData = $('script[type="application/ld+json"]').slice(0, 18).toArray().flatMap(node => {
    try { return [JSON.parse($(node).text()) as unknown]; } catch { return []; }
  });
  const entries = linkedData.flatMap(item => imageObjects(item))
    .map(item => ({ item, image: clean(item.contentUrl || item.url, url) })).filter(item => item.image);
  const articles = linkedData.flatMap(item => Array.isArray(item) ? item : [item, ...array(object(item)['@graph'])])
    .map(object).filter(item => [item['@type'], ...array(item['@type'])].some(type =>
      ['Article', 'NewsArticle', 'BlogPosting', 'VisualArtwork', 'Product', 'Photograph'].includes(string(type).split('/').at(-1) || '')));
  const declared = articles.flatMap(item => {
    const images = Array.isArray(item.image) ? item.image : [item.image];
    return images.slice(0, 2).map(value => clean(typeof value === 'string' ? value : object(value).url || object(value).contentUrl, url));
  }).filter(Boolean);
  const figures = $('body img').slice(0, 90).toArray().flatMap(node => {
    const image = $(node);
    if (image.closest('nav,footer,aside,[hidden],[aria-hidden=true],.site-header,.advertisement').length) return [];
    const src = imageSource(image);
    const figure = image.closest('figure,.wp-caption,[itemtype$="/ImageObject"]');
    const caption = figure.find('figcaption,.wp-caption-text,[itemprop=caption]').first();
    const scoped = figure.length && figure.find('img').length === 1;
    const figureText = limited((scoped ? caption.text() : '') || image.attr('data-caption'));
    const alt = limited(image.attr('alt'), 230);
    const width = parseInt(image.attr('width') || '', 10);
    const height = parseInt(image.attr('height') || '', 10);
    if (width > 0 && height > 0 && Math.min(width, height) <= 48 && !digitalArtifact(figureText + ' ' + alt)) return [];
    if (!src || (!figureText && !alt) || (!figureText && /^(logo|icon|banner|avatar|placeholder|thumbnail|foto|imagem|image|photo)\s*\d*$/i.test(alt))) return [];
    const creditNode = scoped ? figure.find('[itemprop=creator],[itemprop=creditText],.photo-credit,.credit').first() : $();
    return [{
      src, figureText, alt,
      credit: limited(creditNode.attr('content') || creditNode.text() || image.attr('data-credit') ||
        figureText.match(/(?:^|·\s*)(?:foto|photograph|photo|imagem|cr[eé]dito)\s*:\s*([^·|;]+)/i)?.[1], 160),
      date: limited(scoped ? figure.find('[itemprop=dateCreated],time[datetime]').first().attr('datetime') ||
        figure.find('[itemprop=dateCreated]').first().attr('content') : undefined, 100),
      license: scoped ? clean(figure.find('a[rel~=license],a[itemprop=license],link[itemprop=license]').first().attr('href'), url) : '',
      usage: scoped ? limited(figure.find('[itemprop=usageInfo]').first().text(), 1100) : '',
    }];
  }).slice(0, 26);
  const primaryAlt = limited(meta('og:image:alt'), 230);
  // A site-wide social preview without specific metadata stays outside the candidate list.
  const visiblePrimary = figures.some(figure => figure.src === og && (figure.figureText || figure.alt));
  const labelledPrimary = og && pageTitle && (primaryAlt || visiblePrimary) ? og : '';
  const itemTitle = pageTitle || limited(articles[0]?.headline || articles[0]?.name, 230);
  // A publisher's article-image association allows a bounded fetch for research.
  // It does not identify the contents of the frame or grant permission.
  return [...new Set([labelledPrimary, ...entries.map(entry => entry.image), ...figures.map(figure => figure.src),
    ...(itemTitle ? declared : [])].filter(Boolean))]
    .slice(0, 18).flatMap(imageUrl => {
      const records = entries.filter(entry => entry.image === imageUrl).map(entry => entry.item);
      const matches = figures.filter(figure => figure.src === imageUrl);
      const record = records.find(item => licenseUri(item.license)) || records[0] || {};
      const figure = matches.find(item => item.license) || matches[0];
      const imageTitle = limited(record.name || record.caption || figure?.alt || figure?.figureText || (imageUrl === labelledPrimary ? primaryAlt : ''), 230);
      const description = [limited(record.description), limited(record.caption), figure?.figureText,
        limited(object(record.contentLocation).name)].filter(Boolean).join(' · ').slice(0, 1500);
      if (!imageTitle && !description) {
        if (!itemTitle || !declared.includes(imageUrl)) return [];
        return [{ ...evidence(url, { imageUrl, title: itemTitle, description: pageSummary, creator: '', date: '' }),
          pageContextOnly: true }];
      }
      const author = record.creator || record.author || record.copyrightHolder;
      const credit = limited(string(record.creditText) || string(object(author).name) || string(object(array(author)[0]).name)
        || string(author) || figure?.credit, 160);
      const license = licenseUri(record.license) || figure?.license || '';
      const imageUsage = records.map(item => limited(item.usageInfo, 1100))
        .concat(matches.flatMap(item => [item.usage, item.figureText])).filter(value => value.length > 0);
      const rightsText = [...records.flatMap(item => [limited(item.copyrightNotice), limited(item.conditionsOfAccess), limited(item.acquireLicensePage)]),
        ...imageUsage].filter(Boolean).join(' ');
      const flags = restrictions(rightsText);
      const photoPermits = records.map(item => licenseUri(item.license)).concat(matches.map(item => item.license));
      if (photoPermits.some(declaration => declaration && licenseKey(declaration) !== licenseKey(license))) {
        flags.push('The original image has conflicting license declarations.');
      }
      const grant = credit && imageUsage.find(statement => socialGrantScope(statement) && contains(normalized(statement), normalized(credit)));
      if (record.acquireLicensePage && !license && !grant) flags.push('The original page requires obtaining a separate license.');
      const rights = license ? itemRights(url, license, 'The original page associates this license with the specific image record.', flags, 'image-object')
        : grant ? itemRights(url, 'Documented social reuse', grant, flags, 'permission')
        : itemRights(url, '', rightsText.slice(0, 1100), flags, 'lead');
      const photo = evidence(url, {
        imageUrl, title: imageTitle || description.slice(0, 200), creator: credit,
        date: limited(record.dateCreated || figure?.date, 100),
        description,
      }, rights);
      if (imageUsage.some(privateThumbnailGrant)) photo.previewAllowed = true;
      return [photo];
    });
}

const brasilianaHost = 'brasilianafotografica.bn.gov.br';
const isBrasilianaItem = (url: URL) => url.hostname === brasilianaHost && /^\/brasiliana\/handle\/[\w.]+\/\d+\/?$/.test(url.pathname);

export function parseBrasilianaItem(html: string, url: string, $ = load(html)): PhotoEvidence | null {
  if (!isBrasilianaItem(publicUrl(url))) return null;
  const meta = (names: string[]) => {
    const wanted = new Set(names.map(name => name.toLowerCase()));
    return $('meta[name][content]').toArray().flatMap(node => wanted.has(($(node).attr('name') || '').toLowerCase())
      ? [limited($(node).attr('content'))] : []).filter(Boolean);
  };
  const title = meta(['dc.title', 'dc.title.alternative', 'citation_title'])[0] || limited($('h1').first().text(), 230);
  const links = $('a[href]').slice(0, 200).toArray().flatMap(node => {
    const href = clean($(node).attr('href'), url);
    if (!href) return [];
    const file = new URL(href);
    return file.hostname === brasilianaHost && /^\/brasiliana\/bitstream\//.test(file.pathname)
      && /\.(jpeg|jpg|png|webp)$/i.test(file.pathname) ? [href] : [];
  });
  // DSpace item rights are usable only when they name a supported license URL
  // and the item and original image file have an unambiguous one-to-one association.
  const originals = [...new Set(links)];
  if (!title || originals.length !== 1) return null;
  const terms = meta(['dc.rights', 'dc.rights.uri']);
  const licenses = [...new Set(terms.filter(term => /^https?:\/\/creativecommons\.org\//i.test(term)).map(term => term.replace(/\/$/, '')))];
  const permission = licenses.length === 1 ? licenses[0] : '';
  const flags = restrictions(terms.join(' · '));
  if (licenses.length > 1) flags.push('The catalogue item contains different license declarations.');
  return evidence(url, {
    imageUrl: originals[0], title: title.slice(0, 230),
    creator: (meta(['dc.creator', 'dc.contributor.author', 'citation_author'])[0] || '').slice(0, 180),
    date: (meta(['dc.date.created', 'dc.date.issued', 'dc.date.original', 'citation_date'])[0] || '').slice(0, 100),
    description: [title, ...meta(['dc.description', 'dc.description.abstract', 'dc.coverage.spatial', 'dc.subject'])].join(' · ').slice(0, 1500),
  }, itemRights(url, permission, terms.join(' · ').slice(0, 1100), flags, permission ? 'item-record' : 'lead'));
}

const archiveAdapters = [artInstitute, libraryOfCongress, metMuseum];
const Openverse = z.object({ results: z.array(z.object({ foreign_landing_url: z.string().nullish() })).max(50) });

export class OriginalSources {
  readonly http: PublicHttp;
  constructor(http: PublicHttp) { this.http = http; }

  async support(url: string, phrase: string) {
    const reply = await this.http.get(url, 1_400_000, 'text/html,application/xhtml+xml');
    if (!/text\/html|application\/xhtml\+xml/i.test(reply.contentType)) return null;
    return factualExcerpt(stripLayout(reply.bytes.toString('utf8')), phrase) || null;
  }

  async searchIndex(query: string, subject: string, creator?: string) {
    const url = new URL('https://api.openverse.org/v1/images/');
    const exact: Record<string, string> = creator ? { title: query.slice(0, 200), creator: creator.slice(0, 200) } : { q: query.slice(0, 200) };
    url.search = new URLSearchParams({ ...exact, license: 'cc0,pdm,by', page_size: '5', filter_dead: 'true' }).toString();
    return measured('openverse', 'original_leads', async () => {
      const secondary: string[] = [];
      const sources = Openverse.parse(await this.http.json(url)).results.flatMap(result => {
        const normalizedUrl = clean(result.foreign_landing_url, url.href);
        if (!normalizedUrl) return [];
        const original = new URL(normalizedUrl);
        if (commonsFile(original)) {
          let title = '';
          try { title = decodeURIComponent(original.pathname); } catch { return []; }
          if (contains(normalized(title), normalized(subject))) secondary.push(normalizedUrl);
          return [];
        }
        return originalHost(normalizedUrl, subject) ? [normalizedUrl] : [];
      });
      return [...sources, ...secondary.slice(0, 1)];
    });
  }

  async searchArchive(idea: Idea, preset?: Preset) {
    if (scene(idea) || (idea.commission?.sketch?.era === 'contemporary' && !['object', 'artwork'].includes(idea.kind))) return [];
    if (preset?.researchLanguages.includes('pt-BR') && /brasil|brazil/i.test(idea.place + ' ' + preset.geography)) {
      const url = new URL('https://' + brasilianaHost + '/brasiliana/discover');
      url.search = new URLSearchParams({ query: '"' + (idea.aliases[0] || idea.subject).replace(/"/g, '') + '"', rpp: '8' }).toString();
      return measured('brasiliana', 'item_search', async () => {
        const response = await this.http.get(url.href, 2_000_000, 'text/html');
        const $ = load(response.bytes.toString('utf8'));
        const links = $('a[href]').slice(0, 350).toArray().flatMap(node => {
          const candidate = clean($(node).attr('href'), response.url);
          const label = normalized($(node).text());
          return candidate && isBrasilianaItem(new URL(candidate))
            && [idea.subject, ...idea.aliases].some(name => contains(label, normalized(name))) ? [candidate] : [];
        });
        return [...new Set(links)].slice(0, 5);
      });
    }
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
    if (commonsFile(parsed)) {
      const photo = await commonsOriginal(parsed, this.http);
      return photo ? [photo] : [];
    }
    if (!originalHost(parsed.href, subject)) return [];
    const adapter = archiveAdapters.find(item => item.matches(parsed));
    if (adapter) {
      const photo = await adapter.get(parsed, this.http);
      return photo ? [photo] : [];
    }
    let source: string, photos: PhotoEvidence[], manifestLinks: string[];
    {
      const result = await this.http.get(parsed.href, 2_500_000, 'text/html,application/xhtml+xml,application/ld+json,application/json');
      source = result.url;
      if (!originalHost(source, subject)) return [];
      const type = result.contentType.toLowerCase();
      if (type.includes('json')) return parseManifest(JSON.parse(result.bytes.toString('utf8')), source);
      if (!/text\/html|application\/xhtml\+xml/.test(type)) return [];
      const html = stripLayout(result.bytes.toString('utf8'));
      const flickr = flickrOriginal(html, source);
      if (flickr) return [flickr];
      const $ = load(html);
      if (rijksItem(new URL(source))) {
        const original = await rijksOriginal($, source, this.http).catch(() => null);
        if (original) return [original];
      }
      const item = parseBrasilianaItem(html, source, $);
      photos = [...(item ? [item] : []), ...parseOriginalPage(html, source, $)];
      manifestLinks = $('link[href], a[href], [data-iiif-manifest]').slice(0, 350).toArray().flatMap(node => {
        const link = $(node);
        const manifest = link.attr('data-iiif-manifest');
        const href = link.attr('href');
        const tagged = /iiif|manifest/i.test([link.attr('rel'), link.attr('type'), link.text()].join(' '));
        const candidate = clean(manifest || (tagged ? href : ''), source);
        return candidate && (manifest || /manifest/i.test(candidate) || /iiif/i.test(candidate))
          && originalHost(candidate, subject) ? [candidate] : [];
      });
    }
    const manifests = await Promise.allSettled([...new Set(manifestLinks)].slice(0, 2).map(async link => {
      const response = await this.http.get(link, 2_500_000, 'application/ld+json,application/json');
      if (!response.contentType.toLowerCase().includes('json') || !originalHost(response.url, subject)) return [];
      return parseManifest(JSON.parse(response.bytes.toString('utf8')), response.url, source);
    }));
    const failed = manifests.find(response => response.status === 'rejected');
    if (!photos.length && failed && manifests.every(response => response.status === 'rejected')) throw failed.reason;
    const combined = [...manifests.flatMap(response => response.status === 'fulfilled' ? response.value : []), ...photos];
    const byImage = new Map<string, PhotoEvidence>();
    for (const photo of combined) {
      if (!photo.imageUrl) continue;
      const prior = byImage.get(photo.imageUrl);
      if (!prior) { byImage.set(photo.imageUrl, photo); continue; }
      const better = prior.rights.kind === 'lead' && photo.rights.kind !== 'lead' ? photo : prior;
      const flags = [...new Set([...prior.rights.flags, ...photo.rights.flags])];
      if (prior.rights.license && photo.rights.license &&
          licenseKey(prior.rights.license) !== licenseKey(photo.rights.license)) {
        flags.push('The original source has conflicting item-license declarations.');
      }
      byImage.set(photo.imageUrl, { ...better, rights: { ...better.rights, flags } });
    }
    return [...byImage.values()];

  }

  async permission(asset: PhotoEvidence, request: { url: string; holder: string; grant: string }) {
    if (!asset.imageUrl) throw new AppError(422, 'permission_original', 'Add a publicly retrievable original before recording permission.');
    const reply = await this.http.get(request.url, 1_000_000, 'text/html');
    if (!reply.contentType.includes('text/html')) throw new AppError(422, 'permission_source', 'Use a public page containing the applicable written grant.');
    const $ = load(reply.bytes.toString('utf8'));
    const body = normalized($('body').text());
    const grant = normalized(request.grant);
    const linkedImage = parseOriginalPage(reply.bytes.toString('utf8'), reply.url).some(image => image.imageUrl === asset.imageUrl)
      || $('a[href],img[src]').toArray().some(node => clean($(node).attr('href') || $(node).attr('src'), reply.url) === asset.imageUrl);
    const onOriginalHost = new URL(reply.url).hostname === new URL(asset.source).hostname;
    const valid = linkedImage && onOriginalHost && contains(body, grant) && contains(grant, normalized(request.holder))
      && (!asset.creator || normalized(asset.creator) === normalized(request.holder)) && socialGrantScope(grant);
    if (!valid) throw new AppError(422, 'permission_scope', 'The linked source must identify the original image and state who permits commercial social use, edits and distribution.');
    return {
      ...asset, creator: asset.creator || request.holder,
      rights: itemRights(reply.url, 'Documented social reuse', request.grant, asset.rights.flags, 'permission'),
    };
  }
}
