import { load } from 'cheerio';
import type { Idea, PhotoEvidence, Preset, RightsEvidence, VisualMedia, VisualRelation } from '../../shared/domain.ts';
import { AppError, measured } from '../errors.ts';
import { IMAGE_PIXELS_MAX } from '../image-budget.ts';
import { hasUsableCredit, imageRights, instagramPlatformGrant, shareAlikeVersion, sourceRestrictions } from '../rights.ts';
import { originalHost, PHOTO_BYTES_MAX, publicUrl, PublicHttp, retailImageLead } from './http.ts';
import { openverseImageSearch, type ImageSearchHit, type ImageSearchProvider, type ImageSearchQuery } from './image-search.ts';
import type { PhotoTrace } from './types.ts';

type Json = Record<string, unknown>;
export type PhotoCandidate = PhotoEvidence & {
  sourceSize?: { width: number; height: number };
  alternateFiles?: string[];
  catalogueCategories?: string[];
  catalogueAliases?: string[];
  catalogueContext?: string;
};
type SourceAdapter = {
  matches(url: URL): boolean;
  get(url: URL, http: PublicHttp): Promise<PhotoCandidate | null>;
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
export const visualKey = (text: string) => normalized(text).replace(/\bbrazil\b/g, 'brasil');
const contains = (hay: string, needle: string) => needle.length > 2 && (' ' + hay + ' ').includes(' ' + needle + ' ');
const rasterFile = /\.(?:jpeg|jpg|png|webp|gif)$/i;
const digitalArtifact = (value: string) => /\b(screenshots?|screen captures?|interface captures?|web page captures?|capturas? de tela|capturas? de pantalla|captures? d ecran|pixel sprites?|game sprites?|desktop icons?|mobile (?:phone )?wallpapers?|(?:cell ?phone|handset|desktop|phone) backgrounds?|phone wallpapers?|(?:papeis|papel) de parede (?:de|para) celular|fondos? de pantalla|fonds? d ecran|original meme template|modelo original do meme)\b/.test(normalized(value));
const conceptRender = (value: string) => /\b(?:concept(?:ual)? render(?:ing)?|architectural (?:render(?:ing)?|visuali[sz]ation)|render(?:izacao)? conceitual|render arquitectonico|rendu architectural)\b/.test(normalized(value));
const movingImage = /\b(documentary|documentario|documental|documentaire|feature film|short film|filme|film|motion picture|music video|lyric video|videoclipe|cinema)\b/;
const stillLabel = /\b(?:film still|movie still|documentary still|production still|(?:film|documentary) frame|still (?:from|of|do|da|de)|frame (?:from|de|do|da)|cena (?:do filme|do documentario|del documental)|foto de cena|fotograma(?: de| do| del)?)\b/;
const posterLabel = /\b(?:poster|cartaz|afiche|affiche|key art|lobby card)\b/;
const pressLabel = /\b(?:press image|press photograph|publicity still|publicity photo|production photo|on set|behind the scenes|bastidores|foto de divulgacao|material de imprensa)\b/;

export function visualMediaType(value: string): VisualMedia | undefined {
  const text = normalized(value);
  if (digitalArtifact(value)) return /\b(whatsapp|instagram|tiktok|twitter|tuit|tweet|social media|rede social)\b/.test(text) ? 'social' : 'digital';
  if (conceptRender(value) || /\b(design sketch|croqui|esboco|design drawing)\b/.test(text)) return 'design';
  if (stillLabel.test(text)) return 'film-still';
  if (pressLabel.test(text)) return 'press-image';
  if (posterLabel.test(text) || /\b(magazine (?:cover|page)|capa de revista|pagina de revista|brochure|program booklet)\b/.test(text)) return 'print';
  if (/\b(fashion editorial|lookbook|runway|desfile|editorial de moda|fashion week)\b/.test(text)) return 'fashion';
  if (/\b(vintage ad|advertisement|campaign image|campaign photo|print ad|anuncio publicitario|campanha publicitaria)\b/.test(text)) return 'campaign';
  if (/\b(woodcut|engraving|lithograph|illustration|ilustracao|xilogravura|gravura)\b/.test(text)) return 'illustration';
  if (/\b(installation view|art installation|instalacao artistica|original artwork|artwork|escultura|sculpture)\b/.test(text)) return 'artwork';
  if (/\b(map|mapa|diagram|diagrama|infographic|infografico|blueprint|floor plan|planta baixa)\b/.test(text)) return 'evidence';
  if (/\b(product photograph|product image|packshot|foto de produto)\b/.test(text)) return 'product';
  if (/\b(archival (?:photo|image)|historical photograph|foto historica|albumen print|daguerreotype)\b/.test(text)) return 'archival';
  return undefined;
}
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

const visualRoutes = [
  { test: /\b(whatsapp|telegram|group chat|grupo de mensagens|calendario digital)\b/, en: 'organizer public schedule original announcement documented interface screenshot',
    pt: 'agenda pública do organizador arte original programação captura autorizada', supporting: 'The organizer’s original public schedule or a documented, shareable screenshot of the exact announcement' },
  { test: /\b(arcade|videogame|video games?|jogos eletronicos|console|cartridge|fliperama)\b/, en: 'original publisher flyer scan cabinet game archive', pt: 'folheto original jogo fliperama catálogo acervo', supporting: 'A dated advert, manual or documented hardware view' },
  { test: /\b(fashion|streetwear|runway|fashion show|moda|desfile|roupa|colecao)\b/, en: 'original designer lookbook campaign photographer production credits', pt: 'lookbook original estilista campanha fotógrafo créditos', supporting: 'A documented garment detail or second campaign frame' },
  { test: /\b(music|concert|nightlife|album|gig|label|musica|baile|show|turne|gravadora)\b/, en: 'label sleeve archive artist concert photographer event gallery', pt: 'capa do disco gravadora fotógrafo galeria do show acervo', supporting: 'A credited sleeve, venue frame or documented scene detail' },
  { test: movingImage, en: 'film still press kit director production company', pt: 'foto de cena still cartaz produtora direção material de imprensa', supporting: 'An original still, poster, filmmaker portrait or production document' },
  { test: /\b(meme|memes|social media|internet|forum|rede social|viral|early web)\b/, en: 'original meme image post archive screenshot creator original', pt: 'meme original primeira postagem captura arquivo criador', supporting: 'A traceable original post or contemporary capture with its date and source' },
  { test: /\b(poster|print|printed|illustrated|magazine|newspaper|advertising|cartaz|revista|gravura|ilustrado)\b/, en: 'digitized original edition pages archive collection advertising poster illustrator', pt: 'edição digitalizada páginas acervo cartaz anúncio ilustrador coleção', supporting: 'A separately catalogued page, cover, advertisement or production sketch' },
  { test: /\b(map|atlas|mapa|diagram|diagrama|cartograph\w*|coordinates)\b/, en: 'original map dated survey diagram atlas map collection', pt: 'mapa original data levantamento diagrama acervo cartográfico', supporting: 'An authentic map or evidence graphic with a readable legend' },
  { test: /\b(skate|sport|football|futebol|fandom|torcida|esporte|tournament)\b/, en: 'event photographer local team match day gallery original programme', pt: 'fotógrafo do evento clube partida galeria local', supporting: 'A wider scene or a first-hand event record with date and place' },
  { test: /\b(prototype|concept render|design study|prototipo|render|demonstrator)\b/, en: 'maker studio prototype photographs launch documentation labelled concept render', pt: 'fotos do protótipo oficina autor documentação lançamento', supporting: 'A verified prototype detail or explicitly labelled concept render' },
  { test: /\b(sculpture|installation|exhibition|architecture|studio|escultura|instalacao|exposicao|arquitetura)\b/, en: 'creator studio installation photos photographer project documentation', pt: 'estúdio autor fotos da instalação fotógrafo documentação do projeto', supporting: 'A credited project detail, production view or documented setting' },
];
const visualRoute = (idea: Idea) => {
  const identity = normalized([idea.subject, idea.title, ...idea.aliases, ...idea.context, idea.commission?.sketch?.familiarEntry].filter(Boolean).join(' '));
  if (namedVisualSubject(idea)?.kind === 'film') return visualRoutes.find(route => route.test === movingImage);
  return visualRoutes.find(route => route.test.test(identity));
};

// Catalogue titles often omit the story's descriptive nouns or translate them.
export function modelIdentity(idea: Idea) {
  if (idea.kind !== 'object') return '';
  for (const name of [idea.subject, ...idea.aliases]) {
    const match = name.match(/\b([\p{L}][\p{L}\d'’-]{1,32}\s+[\p{L}\d-]*\d[\p{L}\d-]*)\b/iu);
    if (match && !/\b(?:1[89]|20)\d{2}$/.test(match[1]) && !/^(?:the|an|model|type|a)\s/i.test(match[1])) return match[1];
  }
  return '';
}

function citedProductionTitle(idea: Idea) {
  if (idea.commission?.items.length) return;
  for (const source of idea.sources) {
    const path = URL.parse(source.url)?.pathname.match(/\/(?:films?|filmes|documentaries|documentarios|documentaires|short-films|music-videos)\/([^/]+)\/?$/i);
    if (!path) continue;
    let title: string;
    try { title = decodeURIComponent(path[1]).replace(/[-_]+/g, ' '); } catch { continue; }
    const key = visualKey(title);
    if (key.length < 4 || !/\p{L}/u.test(key)) continue;
    const name = [idea.subject, idea.title, ...(idea.sources.length === 1 ? idea.aliases : [])].find(name => visualKey(name) === key);
    if (name) return name;
    if (idea.sources.length === 1 && contains(visualKey(source.title), key)) {
      return source.title.split(/\s+[|–—:-]\s+/).find(part => visualKey(part) === key) || title;
    }
  }
}

export function namedVisualSubject(idea: Idea) {
  const subject = idea.subject.trim();
  const citedFilm = citedProductionTitle(idea);
  if (citedFilm) return { title: citedFilm, aliases: [], kind: 'film' as const };
  const film = movingImage.test(normalized(subject)) || !idea.commission?.items.length && ['artwork', 'event'].includes(idea.kind) &&
    movingImage.test(normalized([idea.title, ...idea.aliases].join(' ')));
  const digital = /\b(?:meme|viral (?:image|post)|internet project)\b/.test(normalized(subject));
  const project = /\b(?:creative project|art project|projeto artistico|installation|instalacao|exhibition|exposicao)\b/.test(normalized(subject));
  if (!film && !digital && !project && idea.kind !== 'artwork') return;

  const subjectKey = visualKey(subject);
  const descriptor = /\s+(?:feature film|short film|lyric video|music video|documentary|document[aá]rio|documental|filme|videoclipe|meme|artwork|creative project|projeto art[ií]stico)\b.*$/i;
  const quoted = subject.match(/[“«"]([^”»"]{3,100})[”»"]/)?.[1];
  const literal = quoted || (film || digital || project ? subject.replace(descriptor, '') : subject).trim();
  const literalKey = visualKey(literal);
  const placeNames = new Set(idea.place.split(/[,/]/).map(visualKey));
  const sourceTitles = idea.sources.map(source => visualKey(source.title));
  const names = idea.aliases.map(name => name.trim()).filter(name => {
    const key = visualKey(name);
    return key.length >= 4 && !placeNames.has(key) &&
      !/^(?:brasil|brazilian|world|rio|documentary|documentario|filme?|cinema|meme|projeto|project|artwork|internet|pop fandom)$/.test(key) &&
      (contains(subjectKey, key) || contains(key, subjectKey) ||
        sourceTitles.some(source => contains(source, literalKey) && contains(source, key)));
  });
  const embedded = names.filter(name => {
    const key = visualKey(name);
    return literalKey.startsWith(key + ' by ') || literalKey.startsWith(key + ' por ') ||
      film && /\b(?:music video|lyric video|videoclipe)\b/.test(subjectKey) &&
        [' in the ', ' in ', ' no ', ' na '].some(joiner => literalKey.endsWith(joiner + key));
  }).sort((a, b) => b.length - a.length);
  const title = names.find(name => visualKey(name) === literalKey) || embedded[0] || literal || subject;
  return { title, aliases: [...new Set([subject, ...names])].filter(name => visualKey(name) !== visualKey(title)),
    kind: film ? 'film' as const : digital ? 'digital' as const : 'work' as const };
}

function subjectNames(idea: Idea) {
  const work = namedVisualSubject(idea);
  return work ? [work.title, ...work.aliases] : [...new Set([idea.subject, ...idea.aliases, modelIdentity(idea)].filter(Boolean))];
}

export function visualIdentity(idea: Idea) {
  return namedVisualSubject(idea)?.title || modelIdentity(idea) || idea.aliases.find(alias => /\p{L}{2}/u.test(alias) && alias.trim().length >= 6 &&
    !/^(?:brazil|brasil|world|film|museum|museu|documentary|documentario|instagram|carnival|carnaval|collection|sports?)$/i.test(alias.trim())) || idea.subject;
}

// Keep compact names separate from editorial sentences. A catalogue can name the
// pictured object without knowing the angle, location or date the story discusses.
export function catalogueNames(idea: Idea) {
  const work = namedVisualSubject(idea);
  if (work) return [work.title, ...work.aliases].slice(0, 3);
  const noise = /^(?:the|o|a|os|as|um|uma|de|da|do|in|no|na)$/iu;
  const generic = /^(?:photo|image|fotografia|imagem|film|filme|archive|acervo|carnival|carnaval|brazil|brasil|payphone|phone booth|design|street|telephone)$/iu;
  const candidates = subjectNames(idea).map(value => value.replace(/["“”]/g, '').trim())
    .filter(value => value.length >= 5 && value.length <= 100 && !generic.test(value));
  const compact = candidates.filter(value => value.split(/\s+/).filter(word => !noise.test(word)).length <= 3);
  const primary = compact.find(name => visualKey(name) === visualKey(idea.subject));
  const ordered = [modelIdentity(idea), primary, ...compact.sort((a, b) => a.length - b.length), ...candidates];
  const names = new Map<string, string>();
  for (const name of ordered) {
    if (name && !names.has(normalized(name))) names.set(normalized(name), name);
  }
  return [...names.values()].slice(0, 3);
}

function widerPractice(idea: Idea) {
  if (idea.kind !== 'event') return '';
  const label = idea.subject.split(/\s+(?:no|na|nos|nas|em|durante|in|at|on|during)\s+/i)[0]?.trim();
  return label && label !== idea.subject && label.length >= 6 && !/^(?:the )?(?:festival|concert|exhibition|meeting|performance|premiere|estreia|exibicao|evento|dança|show)$/i.test(label) ? label : '';
}

export function visualSearchPlan(idea: Idea, local: boolean) {
  const named = namedVisualSubject(idea);
  const place = idea.place.split(/[,/]/)[0]?.trim();
  const activity = named ? undefined : scene(idea);
  const shot = idea.commission?.cover || idea.visuals.note;
  const coverQuestion = idea.commission?.sketch?.coverQuestion;
  const route = visualRoute(idea);
  const identity = visualIdentity(idea);
  const work = named?.kind === 'film';
  const practice = named ? '' : widerPractice(idea);
  const clip = /\b(music video|lyric video|videoclipe)\b/.test(normalized(idea.subject));
  const specific = clip ? idea.aliases.find(name => visualKey(name).includes(visualKey(identity)) && visualKey(name) !== visualKey(identity)) ||
    idea.subject.replace(/\b(?:in the|in|no|na|lyric video|music video|videoclipe)\b/gi, ' ').replace(/\s+/g, ' ').trim() : '';
  const query = named ? '"' + identity.replace(/"/g, '') + '"' : modelIdentity(idea) || (activity ? [local ? activity.pt : activity.en, place].filter(Boolean).join(' ')
    : idea.kind === 'event' ? [idea.aliases[0] || idea.subject, place].filter(Boolean).join(' ') : idea.aliases[0] || idea.subject);
  const variants = idea.kind === 'object' ? [
    'A documented photograph of the exact object that makes the design legible.',
    'The same object in use, with location and photographer where documented.',
    'An original design drawing, period advertisement, manufacturing or maker archive record tied to this model.',
  ] : work || practice ? [
    'First-hand images of the named event or work.',
    'Publisher-identified production still, poster, or credited behind-the-scenes image when relevant.',
    'A separately documented view of the practice or wider scene, clearly labelled as context.',
  ] : [];
  return {
    query: !named && (idea.kind === 'object' || idea.kind === 'artwork') ? catalogueNames(idea)[0] || query : query,
    identity,
    secondaryNames: [...new Set([...(named?.aliases ?? idea.aliases), practice])].filter(name => name && visualKey(name) !== visualKey(identity)).slice(0, 3),
    dedicatedQuery: ['"' + identity.replace(/"/g, '') + '"',
      clip ? [visualKey(specific).replace(visualKey(identity), '').trim(), local ? 'videoclipe' : 'music video'].join(' ')
        : work ? local ? 'filme foto de cena' : 'film still'
          : named?.kind === 'digital' ? local ? 'meme original captura arquivo' : 'original post screenshot archive'
            : idea.kind === 'object' ? local ? 'fotografia acervo -comprar -frete' : 'photograph archive -buy -shop'
            : practice ? local ? 'fotos filme galeria -site:tiktok.com -site:youtube.com' : 'photographs film gallery -site:tiktok.com -site:youtube.com' : ''].filter(Boolean).join(' '),
    shots: [...new Set([...variants, shot, coverQuestion, concernsDigitalArtifact(idea) ? 'Original file or a documented period display' :
      activity ? 'A wider frame of the activity and its setting' : route?.supporting || 'A second view that shows the documented detail in use'].filter((value): value is string => Boolean(value)))],
  };
}

export function sceneContext(idea: Idea, photo: PhotoEvidence) {
  if (namedVisualSubject(idea)) return;
  if (idea.kind !== 'place' && (idea.kind === 'event' || idea.commission?.sketch?.grain !== 'ritual')) return;
  if (idea.commission?.items.length || photo.pageContextOnly) return;
  const place = idea.place.split(/[,/]/)[0]?.trim();
  if (!place || place.length < 4) return;
  const wording = normalized(photo.title + ' ' + photo.description);
  if (!contains(wording, normalized(place)) || namedSceneExclusions.test(wording) || /\b(stock photo|recreation|reenactment|ai generated)\b/.test(wording)) return;
  const activity = scene(idea);
  if (activity) return activity.subject.test(wording) && activity.view.test(wording) ? place : undefined;
  if (idea.kind !== 'place') return;
  const location = new Set(normalized(idea.place).split(' '));
  const generic = /^(?:culture|cultura|bairro|neighborhood|street|photos?|fotografia|city|cidade|place|historic|historical|since|after|before|practice|tradic\w*|ritual|popular|local|design)$/;
  const activityWords = [...new Set(normalized([idea.subject, idea.commission?.sketch?.familiarEntry || ''].join(' ')).split(' '))]
    .filter(word => word.length >= 5 && !location.has(word) && !generic.test(word));
  if (activityWords.filter(word => contains(wording, word)).length < 2) return;
  return place;
}

const illustrativePhoto = /\b(?:imagem ilustrativa|foto ilustrativa|fotografia ilustrativa|illustrative (?:image|photo)|illustration only|imagen ilustrativa)\b/;

export function publisherFrameContext(idea: Idea, photo: PhotoEvidence) {
  const frame = photo.articleFrame;
  if (!frame || !photo.imageUrl || !photo.sourceTitle || photo.pageContextOnly || photo.creditRole === 'courtesy' || namedVisualSubject(idea)) return;
  const caption = normalized(frame.caption);
  if (illustrativePhoto.test(caption) || /\b(?:file photo|foto de arquivo|imagem de arquivo|foto de stock|stock photo)\b/.test(caption)) return;
  const reporting = visualKey([photo.sourceTitle, frame.context, caption].join(' '));
  const place = idea.place.split(/[,/;()–—]/).map(part => part.trim()
    .replace(/^(?:periferias? d[eoas]+|neighbou?rhoods? of)\s+/i, '')
    .replace(/(?:['’]s)?\s+(?:neighbou?rhoods?|peripher(?:y|ies)|metro area)$/i, '')).find(part => visualKey(part).length >= 5 &&
    !/^(?:brasil|united states|estados unidos|england|united kingdom|reino unido|argentina|france|franca|portugal|spain|espanha)$/.test(visualKey(part)) &&
    contains(reporting, visualKey(part)));
  if (!place) return;
  const year = idea.date.match(/\b(?:19|20)\d{2}\b/)?.[0];
  const picturedYear = photo.date.match(/\b(?:19|20)\d{2}\b/)?.[0];
  if (idea.kind === 'event' && year && (picturedYear || frame.publishedOn.slice(0, 4)) !== year) return;
  const sourceKey = originalPageKey(photo.source);
  const requiresCitation = frame.citedOnly || !['event', 'place', 'collection'].includes(idea.kind);
  const sources = requiresCitation ? idea.sources : [...idea.sources, ...idea.visuals.leads];
  const cited = sources.some(source => originalPageKey(source.url) === sourceKey);
  if (requiresCitation && !cited) return;
  const placeWords = new Set(visualKey(idea.place).split(' '));
  const topicWords = [...new Set(visualKey([idea.subject, ...idea.aliases].join(' ')).split(' '))].filter(word =>
    word.length >= 5 && !placeWords.has(word) &&
    !/^(?:world|bairro|neighborhood|cultura|culture|cultural|street|community|cidade|public[oa]|espa[cç]os?|transform\w*|imagens?)$/.test(word));
  if (!cited && topicWords.filter(word => contains(reporting, word)).length < 2) return;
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

type SubjectMatch = Pick<PhotoEvidence, 'relevance' | 'matchNote' | 'visualRelation'>;
const genericFrameName = /^(?:(?:untitled|sem titulo|sin titulo|sans titre|unknown|unidentified|teapot|vase|chair|lamp|portrait|photograph|boleira|bule|vaso|cadeira|retrato|lampara|silla|tetera)|(?:dinner|street|fashion|photo|portrait|film|music|studio|dance|lunch|table|jantar|moda|danca) (?:series|series de|session|project|collection|study|serie|sessao|projeto|colecao))(?: \d+)?$/;
const streetLabel = /\b(street (?:sign|name|address|plate)|road sign|address plaque|placa (?:de|da|na) rua|nome da rua|letrero de (?:la )?calle|plaque de rue)\b/;
const declaredLocation = /\s@\s|\b(?:location|local|localiza[cç][aã]o):\s/i;

function objectNamedOnlyAsLocation(idea: Idea, photo: PhotoEvidence) {
  if (idea.kind !== 'object' && idea.kind !== 'collection') return false;
  const names = subjectNames(idea).map(normalized).filter(name => name.length >= 4);
  const labelled = [photo.title, photo.description].filter(value => declaredLocation.test(value));
  const hasName = (record: string) => names.some(name => contains(normalized(record), name));
  const addresses = labelled.map(record => normalized(record.split(declaredLocation)[1]?.split(/[,;.!|]/)[0] || '')).filter(Boolean);
  return addresses.some(hasName) && ![photo.title, photo.description].some(record => {
    const description = ' ' + normalized(record.split(declaredLocation)[0]) + ' ';
    const remaining = addresses.reduce((text, address) => text.replaceAll(' ' + address + ' ', ' '), description);
    return hasName(remaining);
  });
}

export function objectAddressInscription(idea: Idea, inscription: string | null, observation: string | null) {
  if ((idea.kind !== 'object' && idea.kind !== 'collection') || !observation) return false;
  const focalDetail = normalized(observation).split(' ').slice(0, 7).join(' ');
  if (streetLabel.test(normalized(idea.subject)) || !streetLabel.test(focalDetail)) return false;
  const text = normalized(inscription || observation);
  return subjectNames(idea).some(name => {
    const identity = normalized(name);
    return identity.length >= 4 && contains(text, identity);
  });
}

function documentedWork(idea: Idea, photo: PhotoEvidence): SubjectMatch | undefined {
  if (photo.pageContextOnly) return;
  const named = namedVisualSubject(idea);
  const names = subjectNames(idea).map(visualKey).filter(name => name.length >= 6 && !genericFrameName.test(name) &&
    !/^(?:brazil|brasil|documentary|documentario|netflix|cinema)$/.test(name));
  if (photo.productionTitle) {
    const production = visualKey(photo.productionTitle);
    const exactTitle = named?.kind === 'film' ? [named.title, ...named.aliases].some(name => visualKey(name) === production)
      : Boolean(named && production === visualKey(named.title)) || names.some(name => name === production || contains(production, name));
    if (named?.kind === 'film' && !exactTitle) return { relevance: 'rejected', matchNote: 'The original record identifies a different production.' };
    const practice = named ? '' : widerPractice(idea);
    if (practice && contains(production, visualKey(practice)) && !contains(production, visualKey(idea.subject))) {
      const basis = 'The publisher identifies this visual with the film “' + photo.productionTitle +
        '” about the wider practice. It does not document the named event, place or date.';
      return { relevance: 'contextual', matchNote: basis, visualRelation: { role: 'reference', subject: photo.title, basis } };
    }
    if (exactTitle && (idea.kind !== 'event' || named?.kind === 'film')) {
      const basis = 'The publisher identifies this visual as original promotional imagery for the named work.';
      return { relevance: 'exact', matchNote: basis, visualRelation: { role: 'supporting', subject: photo.title, basis } };
    }
  }
  if (named?.kind !== 'film') return;
  const words = visualKey(photo.title + ' ' + photo.description);
  const partOfWork = names.some(name => contains(words, name));
  const labelledWorkPage = Boolean(photo.sourceTitle && names.some(name => contains(visualKey(photo.sourceTitle!), name)));
  const filmStill = photo.visualType === 'film-still' || stillLabel.test(words);
  const basename = photo.imageUrl ? visualKey(new URL(photo.imageUrl).pathname.split('/').at(-1) || '') : '';
  const creditedRelease = photo.creditRole === 'courtesy' && photo.creator && labelledWorkPage && names.some(name => contains(basename, name));
  const reelFrame = filmStill && (partOfWork || creditedRelease);
  const productionFigure = (partOfWork || creditedRelease) && photo.visualType === 'press-image';
  const poster = partOfWork && photo.visualType === 'print' && posterLabel.test(words);
  const director = partOfWork && /\b(?:portrait of|retrato de|director portrait|portrait du)\b/.test(words) &&
    /\b(director|diretor|diretora|realizador|cineasta|realisateur|directora)\b/.test(words);
  if (!reelFrame && !productionFigure && !poster && !director) return;
  const support = poster || director || /\b(premiere|premiered|screening|estreia|exibicao|premi[eè]re|proyeccion)\b/.test(normalized(idea.subject));
  const basis = reelFrame ? 'The original source identifies a still from the named production.' :
    poster ? 'The original source identifies this as a poster for the named production.' :
    director ? 'The original source names the person in the portrait and their connection to the production.' :
    'The original source links this publicity or production image to the named work.';
  return { relevance: 'exact', matchNote: basis, visualRelation: { role: support ? 'supporting' : 'primary', subject: photo.title, basis,
    ...(reelFrame ? { contribution: 'documentary' as const } : {}) } };
}

export function classify(idea: Idea, photo: PhotoEvidence): SubjectMatch {
  const wording = normalized(photo.title + ' ' + photo.description);
  const named = namedVisualSubject(idea);
  const recordDate = normalized(photo.date + ' ' + photo.description);
  const names = subjectNames(idea).map(normalized).filter(name => name.length >= 4);
  const byline = ['artwork', 'collection', 'object'].includes(idea.kind) && idea.subject.match(/^(.+?)\s+by\s+(.+)$/i);
  const workAndMaker = Boolean(byline && contains(wording, normalized(byline[1])) &&
    contains(wording + ' ' + normalized(photo.creator), normalized(byline[2])));
  const years = [...idea.date.matchAll(/\b(?:1[0-9]{3}|20[0-9]{2})\b/g)].map(match => match[0]);
  const recordYears = [...photo.date.matchAll(/\b(?:1[0-9]{3}|20[0-9]{2})\b/g)].map(match => match[0]);
  const places = [idea.place, ...idea.place.split(/[,/]/).slice(0, 1)].map(normalized).filter(label => label.length >= 4);
  const day = dateKey(idea.date);
  const when = day ? dateKey(photo.date) === day || dateKey(photo.description) === day : years.some(year => contains(recordDate, year));
  const where = places.some(place => contains(wording, place));
  if (illustrativePhoto.test(wording)) {
    const basis = 'The publisher labels the image as illustrative material.';
    return { relevance: 'contextual', matchNote: basis, visualRelation: { role: 'reference', subject: photo.title, basis, contribution: 'illustration' } };
  }
  if (/\b(reenactment|reenacted|replica of|stock photo|ai generated)\b/.test(wording) ||
      /\b(?:illustration|reproduction|reenactment|tribute) inspired by\b/.test(wording)) {
    return { relevance: 'rejected', matchNote: 'The original record describes a reenactment, derivative or illustrative substitute.' } as const;
  }
  if (objectNamedOnlyAsLocation(idea, photo)) {
    return { relevance: 'rejected', matchNote: 'The record uses this name as a location. It does not identify the pictured object.' } as const;
  }
  const work = documentedWork(idea, photo);
  if (work) return work;
  if (named?.kind === 'film') {
    const heading = visualKey(photo.sourceTitle || '');
    const title = visualKey(named.title);
    const fromProduction = heading === title || contains(heading, title) && movingImage.test(heading) ||
      idea.sources.some(source => originalPageKey(source.url) === originalPageKey(photo.source));
    const labelledFrame = stillLabel.test(wording) || pressLabel.test(wording) || posterLabel.test(wording);
    if (!fromProduction && !labelledFrame) {
      return { relevance: 'rejected', matchNote: 'The image record has no documented connection to the named production.' };
    }
  }
  if (named) {
    const identifiesWork = (label: string) => [named.title, ...named.aliases].some(name =>
      visualKey(label) === visualKey(name) || contains(visualKey(label), visualKey(name)));
    const frameIdentified = identifiesWork(wording);
    const pageIdentified = identifiesWork(photo.sourceTitle || '') || identifiesWork(photo.productionTitle || '');
    if (!frameIdentified && !pageIdentified && !workAndMaker) {
      return { relevance: idea.commission?.items.length ? 'uncertain' : 'rejected', matchNote: 'The original record does not identify the named work.' };
    }
    if (named.kind === 'film' || !frameIdentified && !workAndMaker) {
      return { relevance: 'uncertain', matchNote: 'The source concerns the named work. This individual image still needs a documented connection.' };
    }
  }
  const specificName = names.some(name => !genericFrameName.test(name) && contains(wording, name));
  const matchingMaker = workAndMaker || idea.context.some(name => contains(normalized(photo.creator), normalized(name)));
  const corroboratedLabel = names.some(name => contains(wording, name)) && when && where && matchingMaker;
  const targetModel = modelIdentity(idea);
  const picturedModel = targetModel ? modelIdentity({ ...idea, subject: photo.title, aliases: [] }) : '';
  if (targetModel && picturedModel && normalized(targetModel) !== normalized(picturedModel) &&
      normalized(targetModel).split(' ')[0] === normalized(picturedModel).split(' ')[0]) {
    return { relevance: 'rejected', matchNote: 'The original image title identifies a different model from the same maker.' } as const;
  }
  if (!specificName && !(workAndMaker && byline && !genericFrameName.test(normalized(byline[1]))) && !corroboratedLabel) {
    return { relevance: 'uncertain', matchNote: 'The original image record does not identify this exact subject.' } as const;
  }
  const datedInstallation = idea.kind === 'artwork' &&
    /\b(installations?|instalacao|exhibitions?|exposicao|exposicion|biennale|bienal|temporary work)\b/.test(normalized(
      [idea.subject, idea.title, idea.angle, ...idea.context, photo.title, photo.description].join(' ')));
  const scopedEdition = idea.kind === 'event' || idea.kind === 'collection' || datedInstallation;
  if (scopedEdition && years.length && recordYears.length && !years.some(year => recordYears.includes(year)) &&
      (idea.kind === 'event' || !when)) {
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
  const reference = /\b(?:curatorial comparison|visual reference|referencia visual|comparacao curatorial|referencia artistica)\b/.test(wording);
  const use = photo.visualType === 'evidence' || photo.visualType === 'design' ||
    idea.kind === 'object' && ['campaign', 'print', 'illustration'].includes(photo.visualType || '');
  const basis = 'The original image record identifies the specific subject' + (idea.kind === 'event' ? ', date and location.' : '.');
  const comparison = idea.kind === 'object' && years.length > 0 && recordYears.length > 0 && !years.some(year => recordYears.includes(year));
  return { relevance: 'exact', matchNote: basis, visualRelation: reference || use || comparison || idea.kind === 'event' ? {
    role: reference ? 'reference' : use || comparison ? 'supporting' : 'primary', subject: photo.title, basis,
    ...(comparison ? { contribution: 'comparison' as const } : idea.kind === 'event' && !reference && !use ? { contribution: 'documentary' as const } : {}),
  } : undefined };
}

export function stripCandidateHints(photo: PhotoCandidate): PhotoEvidence {
  const { sourceSize: _size, alternateFiles: _variants, catalogueCategories: _categories, catalogueAliases: _aliases,
    catalogueContext: _context, ...evidence } = photo;
  return evidence;
}

export function subjectsFor(idea: Idea): Idea[] {
  return idea.commission?.items.length ? idea.commission.items.map(item => ({
    ...idea, ...item, context: [],
  })) : [idea];
}

export function identify(idea: Idea, photo: PhotoCandidate) {
  const priority = { exact: 3, contextual: 2, uncertain: 1, rejected: 0 };
  const subjects = subjectsFor(idea);
  const matched = subjects.map(subject => {
    // A translated label needs both a verified item category and an image title that names it.
    const translatedNames = photo.catalogueAliases?.filter(alias => contains(visualKey(photo.title), visualKey(alias))) || [];
    const mayTranslate = subjects.length === 1 && translatedNames.length && ['object', 'artwork'].includes(subject.kind) &&
      !movingImage.test(normalized(subject.subject)) && !['film-still', 'press-image'].includes(photo.visualType || '');
    const scoped = mayTranslate ? { ...subject, aliases: [...subject.aliases, ...translatedNames] } : subject;
    return { subject: scoped, ...classify(scoped, photo) };
  })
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

export function orderPhotoCandidates(entries: { photo: PhotoCandidate; subject: Idea }[], coverSource?: string) {
  const importance = { exact: 30, contextual: 20, uncertain: 10, rejected: 0 };
  const options = entries.map(entry => ({
    entry, origin: entry.photo.sourceName.replace(/^www\./, '').toLowerCase(),
    rank: importance[entry.photo.relevance] + (imageRights(entry.photo, true).status === 'ready' ? 10 : 0)
      + (entry.photo.rights.kind !== 'lead' ? 2 : 0) + (entry.photo.source === coverSource ? 1 : 0)
      + (entry.photo.pageContextOnly ? -12 : 0) + (entry.photo.alternateFiles?.length ? 3 : 0)
      + (entry.photo.sourceSize ? Math.min(entry.photo.sourceSize.width, entry.photo.sourceSize.height) >= 600 ? 5 : -7 : 0),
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
  if (!visibleIdentity || photo.relevance === 'rejected' || photo.pageContextOnly || objectNamedOnlyAsLocation(subject, photo)) return false;
  const names = subjectNames(subject).map(normalized).filter(name => name.length >= 5);
  const record = normalized(photo.title + ' ' + photo.description);
  const visible = normalized(visibleIdentity);
  // The bytes must add independent identity evidence, and must agree with the original's subject record.
  return names.some(name => contains(record, name) && contains(visible, name))
    && classify(subject, { ...photo, description: photo.description + ' ' + visibleIdentity }).relevance === 'exact';
}

export function photoQueries(idea: Idea, direction: string, example?: PhotoEvidence, preset?: Preset) {
  const named = namedVisualSubject(idea);
  const name = (named?.title || (idea.kind === 'object' ? visualIdentity(idea) : idea.subject)).replace(/"/g, '');
  const year = idea.date.match(/\b\d{4}\b/)?.[0] || '';
  const model = modelIdentity(idea);
  const exact = ['"' + (model || name) + '"', idea.kind === 'event' && !named ? year : '', idea.kind === 'event' && !named ? idea.place : ''].filter(Boolean).join(' ');
  const specialist = { event: 'photographer event gallery contact sheet photo credit', artwork: 'artist studio installation views original documentation', collection: 'official lookbook runway production photo credits', person: 'photographer portrait series magazine photo credit', place: 'architect photographer original photographs', object: 'designer maker original product photographs catalogue' };
  const localized = { 'pt-BR': 'acervo fotográfico fotos originais crédito fotógrafo', en: 'original photo photographer credit portfolio', es: 'fotos originales crédito fotógrafo portafolio', fr: 'photos originales crédit photographe portfolio' };
  const files = { 'pt-BR': 'arquivo original captura de tela download', en: 'original file screenshot download pixel dimensions', es: 'archivo original captura de pantalla descarga', fr: 'fichier original capture écran téléchargement' };
  const languages = preset?.researchLanguages.length ? preset.researchLanguages
    : /\bbrazil\b|brasil|recife|são paulo/i.test(idea.place + ' ' + idea.context.join(' ')) ? ['pt-BR'] as const : ['en'] as const;
  const local = languages.slice(0, 3).map((language, index) => {
    const alias = named?.title || idea.aliases[index] || idea.aliases[0] || name;
    return ['"' + alias.replace(/"/g, '') + '"', idea.kind === 'event' && !named ? year : '',
      !named && (idea.kind === 'event' || idea.kind === 'place') ? idea.place : '', localized[language]].filter(Boolean).join(' ');
  });
  const maker = example?.creator || idea.commission?.sketch?.imageMaker;
  const byline = maker ? '"' + maker.replace(/"/g, '') + '" "' + name + '" ' + year : '';
  const artifact = concernsDigitalArtifact(idea);
  const nativeFiles = artifact ? '"' + name + '" ' + files[languages[0]] : '';
  const alias = !named && idea.aliases[0] ? ['"' + idea.aliases[0].replace(/"/g, '') + '"', idea.kind === 'event' ? year : ''].filter(Boolean).join(' ') : exact;
  const frame = example ? [alias, maker, languages[0] === 'pt-BR' ? 'outras vistas galeria original' : 'other views original gallery photo series',
    example.source.startsWith('https://') ? new URL(example.source).hostname : ''].filter(Boolean).join(' ') : '';
  const route = visualRoute(idea);
  const path = route ? [alias, named ? '' : idea.place, languages[0] === 'pt-BR' ? route.pt : route.en].filter(Boolean).join(' ') : '';
  const practice = named ? '' : widerPractice(idea);
  const alternate = idea.kind === 'object' ? [
    '"' + name + '" ' + (languages[0] === 'pt-BR' ? 'em uso fotografia contexto' : 'in use photograph'),
    '"' + name + '" ' + (languages[0] === 'pt-BR' ? 'acervo fabricante anúncio desenho catálogo' : 'manufacturer archive advertisement design catalogue'),
  ] : practice ? ['"' + practice + '" ' + (languages[0] === 'pt-BR' ? 'filme dança fotógrafo galeria fotograma' : 'film photography gallery still')] : [];
  return [...new Set([byline, nativeFiles, direction ? alias + ' ' + direction : '', frame, exact, ...alternate, path, ...local,
    model && '"' + model + '" manual brochure design archive', alias + ' ' + specialist[idea.kind]].filter(Boolean))].slice(0, 7);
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
  const description = fields.title + ' ' + fields.description;
  const medium = conceptRender(description) ? 'concept-render' : digitalArtifact(description) ? 'digital-artifact' : undefined;
  const visualType = visualMediaType(description);
  return {
    ...fields, source, sourceName: new URL(source).hostname.replace(/^www\./, ''),
    relevance: 'uncertain', matchNote: '', vision: false, visualScore: 0, viewpoint: 'other',
    ...(medium ? { medium } : {}),
    ...(visualType ? { visualType } : {}),
    rights: rights || { kind: 'lead', url: source, license: '', statement: '', flags: [], checkedAt: new Date().toISOString() },
  };
}

function itemRights(url: string, license: string, statement: string, flags: string[] = [], kind: RightsEvidence['kind'] = 'item-record'): RightsEvidence {
  return { kind, url, license, statement, flags, checkedAt: new Date().toISOString() };
}

const commonsFile = (url: URL) => url.hostname === 'commons.wikimedia.org' && /^\/wiki\/File:[^/]+\.(?:jpe?g|png|webp)$/i.test(url.pathname);
const flickrRecord = (credit: unknown) => {
  const ids = [...new Set([...string(credit).matchAll(/https?:\/\/(?:www\.)?flickr\.com\/photos\/[^/\s"'<>]+\/(\d{4,20})(?=\b)/gi)].map(match => match[1]))];
  return ids.length === 1 ? 'flickr:' + ids[0] : undefined;
};
const commonsCategory = (url: URL) => url.hostname === 'commons.wikimedia.org' && /^\/wiki\/Category:[^/:]+$/i.test(url.pathname);
const commonsPhotoFields = { prop: 'imageinfo', iiprop: 'url|size|extmetadata', iiurlwidth: '1600',
  iiextmetadatamultilang: '1', format: 'json', formatversion: '2' };

function commonsItemUrl(title: string, base: string) {
  const href = clean('/wiki/' + encodeURIComponent(title.replace(/ /g, '_')).replace(/^File%3A/i, 'File:'), base);
  return href && commonsFile(new URL(href)) ? href : '';
}

export function encyclopediaMediaLead(value: string, aliases: readonly string[]) {
  try {
    const url = publicUrl(value);
    if (!/^[a-z]{2,3}\.wikipedia\.org$/.test(url.hostname)) return false;
    const title = decodeURIComponent(url.pathname).match(/^\/wiki\/([^/:]+)$/)?.[1];
    return Boolean(title && aliases.some(alias => visualKey(alias).length >= 6 && visualKey(title) === visualKey(alias)));
  } catch { return false; }
}

async function encyclopediaOriginals(page: URL, http: PublicHttp, aliases: readonly string[]) {
  const api = new URL('/w/api.php', page);
  api.search = new URLSearchParams({ action: 'query', generator: 'images', titles: decodeURIComponent(page.pathname.slice(6)),
    gimlimit: '16', prop: 'imageinfo', iiprop: 'url', format: 'json', formatversion: '2' }).toString();
  const result = object(await http.json(api));
  const items = array(object(result.query).pages).flatMap(entry => {
    const record = object(entry);
    const info = object(array(record.imageinfo)[0]);
    const landing = clean(info.descriptionurl, page.href);
    const file = clean(info.url, page.href);
    if (record.imagerepository !== 'shared' || !landing || !commonsFile(new URL(landing)) || !file ||
      !/^https:\/\/upload\.wikimedia\.org\/wikipedia\/commons\//.test(file)) return [];
    const label = visualKey(decodeURIComponent(new URL(landing).pathname).slice('/wiki/File:'.length));
    return aliases.some(alias => visualKey(alias).length >= 6 && contains(label, visualKey(alias))) ? [landing] : [];
  });
  // The article is only a lead. The file record supplies the author, original URL and reuse evidence.
  const verified = await Promise.allSettled([...new Set(items)].slice(0, 3).map(item => commonsOriginal(new URL(item), http)));
  return verified.flatMap(record => record.status === 'fulfilled' && record.value ? [record.value] : []);
}

async function commonsCollection(url: URL, http: PublicHttp, metadataOnly = false) {
  const category = decodeURIComponent(url.pathname.slice('/wiki/'.length)).replaceAll('_', ' ');
  const endpoint = new URL('https://commons.wikimedia.org/w/api.php');
  endpoint.search = new URLSearchParams({ action: 'query', generator: 'categorymembers', gcmtitle: category, gcmtype: 'file',
    gcmlimit: '10', ...commonsPhotoFields }).toString();
  const data = object(await http.json(endpoint).catch(error => {
    if (error instanceof AppError && error.code === 'source_rate_limited') throw error;
    return null;
  }));
  const records = array(object(data.query).pages).flatMap(value => {
    const item = object(value);
    const address = commonsItemUrl(string(item.title), url.href);
    const record = address && commonsRecord(new URL(address), item);
    return record ? [record] : [];
  });
  if (records.length || metadataOnly) return records;
  const reply = await http.get(url.href, 1_500_000, 'text/html');
  if (!/html/i.test(reply.contentType) || !commonsCategory(new URL(reply.url))) return [];
  const $ = load(reply.bytes.toString('utf8'));
  const files = $('#mw-category-media .gallery a[href], .gallerybox .thumb a[href]').slice(0, 32).toArray()
    .map(node => clean($(node).attr('href'), reply.url)).filter(href => href && commonsFile(new URL(href)));
  const retrieved = await Promise.allSettled([...new Set(files)].slice(0, 6).map(href => commonsOriginal(new URL(href), http)));
  return retrieved.flatMap(result => result.status === 'fulfilled' && result.value ? [result.value] : []);
}

async function commonsOriginal(url: URL, http: PublicHttp): Promise<PhotoEvidence | null> {
  const title = decodeURIComponent(url.pathname.slice('/wiki/'.length)).replace(/_/g, ' ');
  const endpoint = new URL('https://commons.wikimedia.org/w/api.php');
  endpoint.search = new URLSearchParams({ action: 'query', titles: title, ...commonsPhotoFields }).toString();
  const response = object(await http.json(endpoint).catch(error => {
    if (error instanceof AppError && error.code === 'source_rate_limited') throw error;
    return null;
  }));
  const record = object(array(object(response.query).pages)[0]);
  const metadata = normalized(string(record.title)) === normalized(title) ? commonsRecord(url, record) : null;
  if (metadata?.rights.license) return metadata;
  // Some older files and redirects are exposed by the canonical file page before the API.
  const reply = await http.get(url.href, 1_500_000, 'text/html').catch(() => null);
  const page = reply && /html/i.test(reply.contentType) ? commonsFilePage(reply.bytes.toString('utf8'), reply.url, title) : null;
  if (!metadata) return page;
  if (!page) return metadata;
  return { ...metadata, creator: metadata.creator || page.creator,
    rights: { ...page.rights, flags: [...new Set([...metadata.rights.flags, ...page.rights.flags])] } };
}

function commonsRendition(original: string, thumb: string) {
  if (!original || !thumb) return '';
  const item = new URL(original);
  const rendition = new URL(thumb);
  if (item.hostname !== 'upload.wikimedia.org' || !item.pathname.startsWith('/wikipedia/commons/')) return '';
  if (!['upload.wikimedia.org', 'thumb.wikimedia.org'].includes(rendition.hostname)) return '';
  const prefix = item.pathname.replace('/wikipedia/commons/', '/wikipedia/commons/thumb/') + '/';
  const name = item.pathname.split('/').at(-1);
  const sized = rendition.pathname.slice(prefix.length).match(/^\d+px-(.+)$/);
  return rendition.pathname.startsWith(prefix) && sized?.[1] === name ? thumb : '';
}

function commonsRecord(url: URL, record: Json): PhotoCandidate | null {
  const title = string(record.title);
  const file = object(array(record.imageinfo)[0]);
  const original = clean(file.url, url.href);
  if (!original || new URL(original).hostname !== 'upload.wikimedia.org') return null;
  const thumb = commonsRendition(original, clean(file.thumburl, url.href));
  const originalSize = sourceSize(file.width, file.height);
  const thumbSize = sourceSize(file.thumbwidth, file.thumbheight);
  const originalFits = Number(file.size || 0) <= PHOTO_BYTES_MAX &&
    (!originalSize || originalSize.width * originalSize.height <= IMAGE_PIXELS_MAX);
  const imageUrl = originalFits ? original : thumb || original;
  const metadata = object(file.extmetadata);
  const field = (name: string, length = 1000) => limited(object(metadata[name]).value, length);
  const shortLicense = field('LicenseShortName');
  const attributionLicense = shortLicense.match(/^CC BY(-SA)? (1\.0|2\.0|2\.5|3\.0|4\.0)$/i);
  const license = field('LicenseUrl', 280) || (/^CC0(?: 1\.0)?$/i.test(shortLicense)
    ? 'https://creativecommons.org/publicdomain/zero/1.0/' : attributionLicense
    ? 'https://creativecommons.org/licenses/by' + (attributionLicense[1] ? '-sa' : '') + '/' + attributionLicense[2] + '/' : '');
  const restriction = field('Restrictions').trim();
  const attribution = field('Attribution', 180);
  const flags = restrictions(field('Permission'));
  if (restriction && !/^(?:none|no restrictions|no known restrictions|n\/?a)[.]?$/i.test(restriction)) flags.push('The file has additional restrictions: ' + restriction.slice(0, 150));
  const description = object(metadata.ImageDescription).value;
  const descriptions = typeof description === 'string' ? [limited(description, 1200)] :
    ['en', 'pt', 'es', 'fr'].map(language => limited(object(description)[language], 400));
  const candidate = evidence(url.href, { imageUrl, creator: attribution || field('Artist', 180),
    title: field('ObjectName', 230) || title.slice(5, -4), date: field('DateTimeOriginal', 100),
    description: [...new Set([...descriptions, field('Credit')].filter(Boolean))].join(' · ').slice(0, 1500) },
  itemRights(url.href, license, license ? 'License recorded for this file by the source repository.' : '', flags));
  const sourceSizeHint = imageUrl === thumb ? thumbSize : originalSize;
  const alternateFiles = thumb && imageUrl !== thumb ? [thumb] : [];
  const catalogueCategories = field('Categories', 1800).split('|').filter(Boolean).slice(0, 20);
  return { ...candidate, originalRecord: flickrRecord(object(metadata.Credit).value), sourceSize: sourceSizeHint, alternateFiles, catalogueCategories };
}

function namedCommonsCategories(frame: PhotoCandidate) {
  const title = visualKey(frame.title).replace(/s$/, '');
  return (frame.catalogueCategories || []).filter(category => {
    if (!/^[\p{L}\p{N}][\p{L}\p{N} '&().-]{4,99}$/u.test(category)) return false;
    const label = visualKey(category).replace(/s$/, '');
    return label === title || contains(title, label);
  });
}

async function commonsTerminology(idea: Idea, frames: PhotoCandidate[], http: PublicHttp) {
  // A topical category can locate an item. Its labels can only be used after one matches the brief exactly.
  const categories = [...new Set(frames.flatMap(namedCommonsCategories))].slice(0, 8);
  if (!categories.length) return;

  const endpoint = new URL('https://commons.wikimedia.org/w/api.php');
  endpoint.search = new URLSearchParams({ action: 'query', titles: categories.map(category => 'Category:' + category).join('|'),
    prop: 'pageprops', ppprop: 'wikibase_item', format: 'json', formatversion: '2' }).toString();
  const pages = array(object(object(await http.json(endpoint)).query).pages).flatMap(entry => {
    const page = object(entry);
    const category = string(page.title).replace(/^Category:/i, '');
    const entity = string(object(page.pageprops).wikibase_item);
    return page.ns === 14 && categories.includes(category) && /^Q[1-9]\d{0,12}$/.test(entity) ? [{ category, entity }] : [];
  });
  if (!pages.length) return;

  endpoint.search = new URLSearchParams({ action: 'wbgetentities', ids: [...new Set(pages.map(page => page.entity))].join('|'),
    props: 'labels', languages: 'en|pt|es|fr', format: 'json', formatversion: '2' }).toString();
  const brief = new Set(subjectNames(idea).map(visualKey));
  const entities = object(object(await http.json(endpoint)).entities);
  const matches = Object.entries(entities).flatMap(([id, value]) => {
    if (!pages.some(page => page.entity === id)) return [];
    const labels = object(object(value).labels);
    const names = ['en', 'pt', 'es', 'fr'].map(language => string(object(labels[language]).value))
      .filter(name => /^[\p{L}\p{N}][\p{L}\p{N} '&().-]{4,99}$/u.test(name));
    if (!names.some(name => brief.has(visualKey(name)))) return [];
    return [{ id, primary: names.some(name => visualKey(name) === visualKey(idea.subject)),
      aliases: names.filter(name => !brief.has(visualKey(name))) }];
  });
  const primary = matches.filter(match => match.primary);
  const candidates = primary.length ? primary : matches;
  if (candidates.length !== 1 || !candidates[0].aliases.length) return;
  const match = candidates[0];
  return { aliases: match.aliases, categories: new Set(pages.filter(page => page.entity === match.id).map(page => page.category)) };
}

function commonsFilePage(html: string, address: string, requested: string): PhotoCandidate | null {
  const url = new URL(address);
  if (!commonsFile(url) || normalized(decodeURIComponent(url.pathname.slice(6))) !== normalized(requested)) return null;
  const $ = load(stripLayout(html));
  const file = $('#file a[href]').first();
  const imageUrl = clean(file.attr('href'), url.href);
  if (!imageUrl || new URL(imageUrl).hostname !== 'upload.wikimedia.org') return null;
  const licenses = [...new Set($('.licensetpl a[href], .licensetpl .licensetpl_link').slice(0, 30).toArray()
    .map(node => clean($(node).attr('href') || $(node).text().trim(), url.href))
    .filter(link => /^https:\/\/creativecommons\.org\/(?:licenses|publicdomain)\//i.test(link)).map(licenseKey))];
  const license = licenses.length === 1 ? licenses[0] : '';
  const description = limited($('#fileinfotpl_desc').closest('tr').children().last().text(), 1500);
  const creator = limited($('#fileinfotpl_aut').closest('tr').children().last().text(), 180);
  const date = limited($('#fileinfotpl_date').closest('tr').find('time[datetime]').attr('datetime') || '', 100);
  const flags = restrictions(limited($('#fileinfotpl_perm').closest('tr').children().last().text()));
  if (licenses.length > 1) flags.push('The file page has conflicting license declarations.');
  const catalogueCategories = $('#mw-normal-catlinks a[href^="/wiki/Category:"]').slice(0, 20).toArray().map(node => $(node).text().trim()).filter(Boolean);
  const photo = evidence(url.href, { imageUrl, title: requested.slice(5, -4), date, description, creator },
    license || flags.length ? itemRights(url.href, license, 'The file’s own license block documents these terms.', flags) : undefined);
  return { ...photo, originalRecord: flickrRecord($('#fileinfotpl_src').closest('tr').children().last().html()), catalogueCategories };
}

const stripLayout = (html: string) => html.replace(
  /<script\b(?![^>]*\bapplication\/ld\+json\b|[^>]*\bclass=["']w-json["']|[^>]*\bid=["']__NEXT_DATA__["'])[^>]*>[\s\S]*?<\/script\s*>|<(style|svg)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '',
);

const flickrHost = (url: URL) => ['www.flickr.com', 'flickr.com'].includes(url.hostname);
const flickrPath = /^\/photos\/[^/]+\/(\d+)(?:\/sizes\/(?:[a-z0-9]+\/)?)?\/?$/;
const flickrWidths: Record<string, number> = { z: 640, c: 800, b: 1024, h: 1600, k: 2048, '3k': 3072, '4k': 4096, f: 4096, '5k': 5120, '6k': 6144 };

function flickrFile(value: unknown, source: string) {
  const url = clean(value, source);
  if (!url || !/^(?:live|farm\d+|c\d+)\.staticflickr\.com$/.test(new URL(url).hostname)) return null;
  const parts = new URL(url).pathname.split('/').at(-1)?.match(/^(\d+)_[a-z0-9]+(?:_([a-z0-9]+))?\.(?:jpe?g|png|webp|gif)$/i);
  return parts ? { url, id: parts[1], size: parts[2] } : null;
}

function flickrVariants($: ReturnType<typeof load>, source: string, id: string) {
  const found = new Map<string, number>();
  const register = (value: unknown, width = 0) => {
    const image = flickrFile(value, source);
    if (!image || image.id !== id) return;
    const guessed = image.size === 'o' ? 0 : flickrWidths[image.size] || 500;
    found.set(image.url, Math.max(found.get(image.url) || 0, width || guessed));
  };
  const meta = (key: string) => $('meta[property="' + key + '"],meta[name="' + key + '"]').first().attr('content');
  register(meta('og:image:secure_url') || meta('og:image'), Number(meta('og:image:width')) || 0);
  $('img, picture source, a[download], .download-menu a[href], .photo-download a[href]').slice(0, 80).each((_index, node) => {
    const entry = $(node);
    register(entry.attr('src') || entry.attr('data-src') || entry.attr('href'), Number(entry.attr('width')) || 0);
    for (const encoded of [entry.attr('srcset'), entry.attr('data-srcset')]) {
      for (const candidate of encoded?.split(',').slice(0, 12) || []) {
        const [url, size] = candidate.trim().split(/\s+/, 2);
        register(url, /^\d+w$/.test(size || '') ? parseInt(size, 10) : 0);
      }
    }
  });
  // A display-size URL is used only if Flickr exposed that exact URL on the public page.
  // In particular, a larger suffix cannot be substituted into a smaller URL's secret.
  return [...found].sort((a, b) => {
    const rank = (width: number) => width >= 850 && width <= 2200 ? 10_000 + width : width > 2200 ? 4800 - Math.min(width, 4200) : width;
    return rank(b[1]) - rank(a[1]);
  });
}

export function flickrOriginal(html: string, source: string, $ = load(stripLayout(html))): PhotoCandidate | null {
  const url = new URL(source);
  const id = url.pathname.match(/^\/photos\/[^/]+\/(\d+)\/?$/)?.[1];
  if (!id || !flickrHost(url)) return null;
  const meta = (key: string) => $('meta[property="' + key + '"],meta[name="' + key + '"]').first().attr('content');
  const variants = flickrVariants($, source, id);
  const image = variants[0]?.[0];
  if (!image) return null;
  const title = limited(meta('og:title'), 230);
  if (!title) return null;
  const owner = url.pathname.split('/')[2];
  const ownerLinks = $('a[href]').not('nav a,header a,footer a,aside a').slice(0, 150).toArray().flatMap(node => {
    const link = $(node);
    const href = clean(link.attr('href'), source);
    if (!href || !flickrHost(new URL(href)) || !['/photos/' + owner, '/people/' + owner].includes(new URL(href).pathname.replace(/\/$/, ''))) return [];
    const name = limited(link.text(), 180);
    return hasUsableCredit(name) ? [{ href, name }] : [];
  });
  const ownerNames = [...new Set(ownerLinks.map(link => link.name))];
  const creator = [meta('author'), $('.owner-name,.photo-owner-name').first().text(), $('[itemprop=creator]').first().text(),
    ownerNames.length === 1 ? ownerNames[0] : ''].map(value => limited(value, 180)).find(hasUsableCredit) || '';
  const description = limited($('.description').first().text() || meta('og:description'), 1200);
  const licenses = [...new Set($('[rel~=license],.photo-license-url,.cc-license').not('nav a,header a,footer a,aside a').slice(0, 20).toArray()
    .map(node => clean($(node).attr('href'), source)).filter(link => /^https:\/\/creativecommons\.org\//i.test(link)))];
  const license = licenses.length === 1 ? licenses[0] : '';
  const flags = licenses.length > 1 ? ['The photo page lists conflicting licenses.'] : [];
  const photo = evidence(source, { imageUrl: image, title, creator, description,
    date: limited($('time[datetime]').first().attr('datetime') || meta('datePublished'), 100) },
  license || flags.length ? itemRights(source, license, 'License shown on the originating Flickr photograph page.', flags, 'image-object') : undefined);
  return { ...photo, originalRecord: 'flickr:' + id, creatorContact: ownerLinks.find(link => link.name === creator)?.href,
    alternateFiles: variants.slice(1, 3).map(([file]) => file) };
}

async function flickrCredit(photo: PhotoCandidate, http: PublicHttp) {
  const id = new URL(photo.source).pathname.match(flickrPath)?.[1];
  if (!id || photo.creator || !/^https?:\/\/creativecommons\.org\/licenses\/by\//i.test(photo.rights.license) || photo.rights.flags.length) return photo;
  const url = new URL('https://www.flickr.com/services/oembed/');
  url.search = new URLSearchParams({ url: photo.source, format: 'json' }).toString();
  const reply = object(await http.json(url).catch(() => null));
  const creator = limited(reply.author_name, 180);
  const author = clean(reply.author_url, photo.source);
  const file = flickrFile(reply.url, photo.source) || flickrFile(reply.thumbnail_url, photo.source);
  if (reply.type !== 'photo' || !file || file.id !== id || !hasUsableCredit(creator) || !author || !flickrHost(new URL(author))) return photo;
  return { ...photo, creator, creatorContact: author };
}

export function preserveArtworkRights(idea: Idea, photo: PhotoEvidence): PhotoEvidence {
  if (!flickrHost(new URL(photo.source)) || !/^https?:\/\/creativecommons\.org\/licenses\/by\//i.test(photo.rights.license)) return photo;
  const separatelyDepicted = photo.visualType === 'artwork' || photo.visualType === 'film-still' ||
    idea.kind === 'artwork' && !movingImage.test(normalized(idea.subject));
  if (!separatelyDepicted) return photo;
  const flags = [...new Set([...photo.rights.flags, 'The photo’s licence does not establish reuse of the separately depicted artwork. Check the artwork’s terms.'])];
  return { ...photo, rights: { ...photo.rights, flags } };
}

async function flickrLargerVariant($: ReturnType<typeof load>, photo: PhotoCandidate, http: PublicHttp) {
  const source = new URL(photo.source);
  const id = source.pathname.match(flickrPath)?.[1];
  if (!id || imageRights({ ...photo, relevance: 'exact' }, true).status !== 'ready' ||
      /_(?:h|k)\.jpe?g(?:\?|$)/i.test(photo.imageUrl || '')) return photo;
  const sizesPage = $('a[href*="/sizes/"]').slice(0, 24).toArray().map(node => clean($(node).attr('href'), photo.source)).find(url => {
    if (!url) return false;
    const candidate = new URL(url);
    return flickrHost(candidate) && candidate.pathname.includes('/sizes/') && candidate.pathname.match(flickrPath)?.[1] === id;
  });
  if (!sizesPage) return photo;
  try {
    const reply = await http.get(sizesPage, 1_500_000, 'text/html');
    const url = new URL(reply.url);
    if (!/text\/html/i.test(reply.contentType) || !flickrHost(url) || !url.pathname.includes('/sizes/') || url.pathname.match(flickrPath)?.[1] !== id) return photo;
    const [best] = flickrVariants(load(stripLayout(reply.bytes.toString('utf8'))), reply.url, id);
    if (!best || best[1] < 1100) return photo;
    return { ...photo, imageUrl: best[0], alternateFiles: [...new Set([photo.imageUrl!, ...(photo.alternateFiles || [])])].filter(file => file !== best[0]).slice(0, 2) };
  } catch {
    return photo;
  }
}

function restrictions(record: string) {
  return /all rights reserved|permission (?:is )?required|third.party rights|subject to additional restrictions|not (?:licensed|for commercial|for publication)|no derivatives|non.commercial use only|privacy or publicity rights|todos os direitos reservados|direitos de terceiros|vedado o uso comercial|todos los derechos reservados|derechos de terceros|tous droits réservés|droits de tiers/i.test(record)
    ? [sourceRestrictions] : [];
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

function previewConflict(terms: string) {
  return /\b(?:third.party|copyright held by another|privacy|publicity|direitos de terceiros|privacidade|no previews?|no thumbnails?|do not display|nao (?:exibir|reproduzir) miniaturas|proibida a exibicao)\b/i.test(normalized(terms));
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

const rijksHost = (url: URL) => ['www.rijksmuseum.nl', 'rijksmuseum.nl'].includes(url.hostname);
const rijksNumber = /^(?:BK|RP|SK|NG|AK|MB|KOG|HA)-[A-Z0-9][A-Z0-9.-]{2,55}$/i;
const rijksItem = (url: URL) => rijksHost(url) && (
  /^\/(?:en|nl)\/(?:collection|collectie)\/object\/[^/]+--[a-f0-9]{32}\/?$/i.test(url.pathname) ||
  /^\/(?:en|nl)\/(?:collection|collectie)\//i.test(url.pathname) && rijksNumber.test(url.pathname.split('/').filter(Boolean).at(-1) || '')
);
const rijksLocator = (url: URL) => {
  if (rijksHost(url) && /%(?:E2%80%93|E2%80%94)[a-f0-9]{32}\/?$/i.test(url.pathname)) {
    url.pathname = url.pathname.replace(/%(?:E2%80%93|E2%80%94)(?=[a-f0-9]{32}\/?$)/i, '--');
  }
  return url;
};

function catalogueNumberLinks($: ReturnType<typeof load>, page: string) {
  const url = new URL(page);
  if (url.hostname !== 'publicdomainreview.org' || !url.pathname.startsWith('/collection/')) return [];
  const credited = $('a[href*="rijksmuseum.nl"],img[alt*="Rijksmuseum" i]').length;
  if (!credited) return [];
  const directory = url.pathname.replace(/^\/collection\//, '/collections/');
  const numbers = new Set($('img').slice(0, 150).toArray().flatMap(element => {
    const image = $(element);
    const value = clean(image.attr('data-src') || image.attr('src'), page);
    if (!value) return [];
    const file = new URL(value);
    if (!file.pathname.startsWith(directory)) return [];
    const name = file.pathname.split('/').at(-1)?.replace(rasterFile, '') || '';
    return rijksNumber.test(name) ? [name] : [];
  }));
  return [...numbers].slice(0, 8).map(number => ({ number, url: 'https://www.rijksmuseum.nl/en/collection/' + encodeURIComponent(number) }));
}

async function rijksOriginal($: ReturnType<typeof load>, source: string, http: PublicHttp): Promise<PhotoCandidate | null> {
  const scope = $('main').first();
  const title = limited(scope.find('h1').first().text() || $('h1').first().text(), 230);
  const ids = [...new Set(scope.find('a[href^="https://id.rijksmuseum.nl/"]').toArray()
    .map(node => $(node).attr('href')).filter(link => /^https:\/\/id\.rijksmuseum\.nl\/\d+$/.test(link || '')))];
  if (!title || ids.length !== 1 || !ids[0]) return null;

  let atRights = false;
  const licenses = [...new Set(scope.find('h2, a[href]').toArray().flatMap(node => {
    const element = $(node);
    if (element.is('h2')) atRights = /^(acquisition and rights|copyright|rights|verwerving en rechten|verwerving en auteursrecht|auteursrecht)$/.test(normalized(element.text()));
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
  const activities = [production, ...array(production.part).map(object)];
  const makers = [...new Set(activities.flatMap(activity => array(activity.carried_out_by)
    .map(entry => string(object(entry)._label))).filter(Boolean))].join(' and ');
  const creator = limited(makers, 160);
  const date = limited(object(production.timespan)._label, 100);
  const license = licenses.length === 1 ? licenses[0] : '';
  const flags = licenses.length > 1 ? ['The item lists conflicting licenses.'] : [];
  const photo = evidence(source, { imageUrl: 'https://iiif.micr.io/' + imageIds[0] + '/full/!1800,1800/0/default.jpg',
    title, creator, date, description: factualExcerpt($.html(), title).slice(0, 1500) },
  itemRights(source, license, license ? 'The item’s Copyright section documents reuse and the Linked Art record identifies its sole digital image.' : '', flags));
  return { ...photo, sourceName: 'Rijksmuseum', alternateFiles: points.filter(url => url.startsWith('https://iiif.micr.io/' + imageIds[0] + '/full/')).slice(0, 1) };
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

export function parseManifest(json: unknown, url: string, source = url): PhotoCandidate[] {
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
    const resources = paintings.flatMap(painting => {
      const body = painting.body || painting.resource;
      const work = object(body);
      if (['Choice', 'oa:Choice'].includes(string(work.type || work['@type']))) {
        return [work.default, ...array(work.items), ...array(work.item)].filter(Boolean).slice(0, 4).map(object);
      }
      return (Array.isArray(body) ? body.slice(0, 4) : [work]).map(object);
    });
    return resources.flatMap(image => {
      if (!['Image', 'dctypes:Image'].includes(string(image.type || image['@type'])) && !/^image\//.test(string(image.format))) return [];
      const services = (Array.isArray(image.service) ? image.service.slice(0, 4) : [image.service]).map(object);
      const protects = (service: Json) => /\bauth/i.test([service.type, service['@type'], service.profile, service['@context']].map(string).join(' '));
      if (services.some(service => protects(service) || array(service.service).map(object).some(protects))) return [];
      const service = services.find(entry => /^ImageService[23]$/.test(string(entry.type)) || /\/api\/image\/2\//.test([entry['@context'], entry.profile].map(string).join(' '))) || {};
      const serviceId = clean(service.id || service['@id'], url);
      const dimensions = sourceSize(image.width, image.height);
      const width = dimensions ? Math.max(1, Math.round(dimensions.width * Math.min(1, 1800 / Math.max(dimensions.width, dimensions.height)))) : 1600;
      const direct = clean(image.id || image['@id'], url);
      const bounded = serviceId ? serviceId.replace(/\/$/, '') + '/full/' + width + ',/0/default.jpg' : '';
      const imageUrl = bounded || direct;
      if (!imageUrl) return [];
      // A collection, manifest or canvas statement can describe other material. Only a
      // declaration on this painting body establishes automatic image reuse.
      const license = licenseUri(image.rights || image.license);
      const sourceFlags = restrictions([credit, iiifText(canvas.requiredStatement), iiifText(image.rights), iiifText(image.license)].join(' '));
      if (license && [manifest.rights, manifest.license, canvas.rights, canvas.license].map(licenseUri)
        .some(declaration => declaration && licenseKey(declaration) !== licenseKey(license))) {
        sourceFlags.push('The IIIF record has conflicting rights declarations.');
      }
      const photo = evidence(source, {
        imageUrl, title: limited(iiifText(image.label) || iiifText(canvas.label) || (canvases.length === 1 ? title : ''), 230),
        description: [canvases.length === 1 ? title : '', canvases.length === 1 ? summary : '', ...metadata.filter(entry => /place|location|local|description|descricao/.test(entry.label)).map(entry => entry.value)].filter(Boolean).join(' · ').slice(0, 1500),
        creator: creator.slice(0, 180), date: date.slice(0, 100),
      }, itemRights(url, license, license ? 'The painting resource in this original IIIF manifest declares its own license.' : credit.slice(0, 1100), sourceFlags, license ? 'image-object' : 'lead'));
      return [{ ...photo, ...(dimensions ? { sourceSize: dimensions } : {}),
        ...(bounded && direct && bounded !== direct ? { alternateFiles: [direct] } : {}) }];
    });
  }).slice(0, 12);
}

function archdailyProject($: ReturnType<typeof load>, page: string): PhotoCandidate[] {
  const url = new URL(page);
  if (!/^(?:www\.)?archdaily\.(?:com|com\.br|cl|mx)$/i.test(url.hostname) ||
      !/^\/(?:[a-z]{2}\/)?\d{5,}\/[^/]+\/?$/i.test(url.pathname)) return [];
  const h1 = limited($('h1').first().text(), 200);
  if (!h1) return [];
  const hostFile = (value: unknown) => {
    const cleaned = clean(value, page);
    if (!cleaned) return '';
    const asset = new URL(cleaned);
    return asset.hostname === 'images.adsttc.com' && /^\/media\/images\/(?:[a-f0-9]{4}\/){6}(?:[a-z0-9_]+)\/[^/]+\.(?:jpe?g|webp|png)$/i.test(asset.pathname) ? cleaned : '';
  };
  const key = (value: string) => new URL(value).pathname.replace(/\/[^/]+\/([^/]+)$/, '/$1');
  const media = new Map<string, { urls: Set<string>; label: string }>();
  const add = (value: unknown, label = '') => {
    const file = hostFile(value);
    if (!file) return;
    const id = key(file);
    const prior = media.get(id) || { urls: new Set<string>(), label: '' };
    prior.urls.add(file);
    if (label && !prior.label) prior.label = label;
    media.set(id, prior);
  };
  const title = normalized(h1.split(' / ')[0]);
  let scoped = false;
  for (const node of $('script[type="application/ld+json"]').slice(0, 12).toArray()) {
    try {
      const item = object(JSON.parse($(node).text()));
      const canonical = clean(item.url || item.mainEntityOfPage, page);
      if (!canonical || new URL(canonical).pathname !== url.pathname || !normalized(limited(item.headline)).includes(title)) continue;
      scoped = true;
      for (const value of array(item.image).slice(0, 50)) add(typeof value === 'string' ? value : object(value).contentUrl || object(value).url);
    } catch {}
  }
  for (const node of $('img[data-nr-picture-id]').slice(0, 70).toArray()) {
    const image = $(node);
    const label = limited(image.attr('alt'), 230);
    if (!normalized(label).includes(title)) continue;
    for (const value of [image.attr('data-src'), image.attr('src')]) add(value, label);
  }
  if (!scoped || !media.size) return [];
  const credited = $('a[href*="/photographer/"][href*="project-specs"],.project-specs a[href*="/photographer/"]').toArray();
  const makers = [...new Map(credited.map(node => [normalized($(node).text()), node])).values()].filter(node => limited($(node).text(), 125));
  const creator = makers.length === 1 ? limited($(makers[0]).text(), 125) : '';
  const contact = creator ? clean($(makers[0]).attr('href'), page) : '';
  return [...media.values()].sort((a, b) => Number(Boolean(b.label)) - Number(Boolean(a.label))).slice(0, 24).map(({ urls, label }) => {
    const all = [...urls];
    const best = all.find(file => /\/(?:large_jpg|original)\//.test(file)) || all.find(file => /\/medium_jpg\//.test(file)) || all[0];
    // ArchDaily's public CDN variants share the same immutable frame path.
    const larger = best.replace(/\/(?:thumb_jpg|medium_jpg|newsletter|slideshow)\//, '/large_jpg/');
    const file = larger || best;
    return { ...evidence(page, { imageUrl: file, creator, title: label || h1,
      description: h1 + (label ? ' · ' + label : ' · Frame declared in the exact project gallery.'), date: '' },
      itemRights(page, '', creator ? 'Photographer credited in the project listing. Publication rights require permission.' : 'The project gallery does not supply a reuse grant.', [], 'lead')),
      creatorContact: contact || undefined, alternateFiles: [...new Set([best, ...all])].filter(value => value !== file).slice(0, 2) };
  });
}

const courtesyLine = /^(?:courtesy of|cortesia (?:de|do|da)|gentileza de|avec l aimable autorisation de)\s*[:–—-]?\s*(.+?)[.!]?$/i;

function originalWordPressFile(file: string, page: string) {
  const image = new URL(file);
  if (image.origin !== new URL(page).origin || !/^\/wp-content\/uploads\/(?:sites\/\d+\/)?\d{4}\/\d{2}\//.test(image.pathname) ||
      !rasterFile.test(image.pathname) || ![...image.searchParams.keys()].every(key => /^(?:fit|crop|resize|w|h|quality|ssl)$/.test(key))) return file;
  image.search = '';
  return image.href;
}

const excludedImages = 'nav,footer,aside,[role=complementary],[hidden],[aria-hidden=true],.site-header,.advertisement,' +
  '[class*="related-" i],[class*="recommended" i],[class*="more-stories" i],[class*="more-films" i],[class*="up-next" i]';

function linksElsewhere(link: string, page: string) {
  if (!link) return false;
  const current = new URL(page), target = new URL(link);
  return target.origin === current.origin && target.pathname !== '/' && current.pathname.replace(/\/$/, '') !== target.pathname.replace(/\/$/, '') &&
    !target.pathname.startsWith(current.pathname.replace(/\/$/, '') + '/') && !rasterFile.test(target.pathname) &&
    /\/(?:films?|feature|articles?|blog|noticias?|projects?|stories|galleries|editorial)\//i.test(target.pathname);
}

const schemaType = (item: Json, ...types: string[]) =>
  [item['@type'], ...array(item['@type'])].some(type => types.includes(string(type).split('/').at(-1) || ''));

function publisherVideo($: ReturnType<typeof load>, page: string, heading: string, records: Json[], og: string): PhotoCandidate[] {
  if (!heading) return [];
  const key = visualKey(heading);
  const filmPage = /^\/films?\/[^/]+\/?$/.test(new URL(page).pathname)
    ? $('article.film-page,main.film-page,main .film-page').filter((_index, node) => visualKey($(node).find('h1').first().text()) === key).first() : $();
  const binding = (item: Json) => {
    const titles = visualKey(string(item.name));
    const thumbnails = Array.isArray(item.thumbnailUrl) ? item.thumbnailUrl : [item.thumbnailUrl];
    return titles === key || contains(titles, key) || Boolean(og && thumbnails.some(value => clean(value, page) === og));
  };
  const video = records.find(item => schemaType(item, 'VideoObject') && binding(item));
  if (!video && !filmPage.length) return [];
  const data = video || {};
  const thumb = (Array.isArray(data.thumbnailUrl) ? data.thumbnailUrl : [data.thumbnailUrl]).slice(0, 2)
    .map(value => typeof value === 'string' ? value : object(value).url || object(value).contentUrl);
  const scope = filmPage.length ? filmPage : $('main article,main,[role=main],article').first();
  const player = 'video[poster], video-js[poster], [class*="player" i] img, [class*="video" i] img';
  const playerImages = (scope.length ? scope : $('body')).find(player + (filmPage.length ? ', img[src*=".boltdns.net/"], img[data-src*=".boltdns.net/"]' : ''))
    .slice(0, 24).toArray().flatMap(node => {
      const image = $(node);
      if (image.closest(excludedImages).length || linksElsewhere(clean(image.closest('a[href]').attr('href'), page), page)) return [];
      const file = clean(image.attr('poster') || image.attr('data-src') || image.attr('src'), page);
      return file ? [file] : [];
    });
  const name = heading;
  const byline = [data.director, ...array(data.director)].map(item => limited(object(item).name || item, 95)).filter(Boolean).join(', ');
  const files = [...new Set([...playerImages.slice(0, 2), ...thumb, og].map(value => clean(value, page)).filter(Boolean))].slice(0, 4);
  return files.map(imageUrl => {
    const dimensions = imageUrl === og ? sourceSize($('meta[property="og:image:width"]').attr('content'), $('meta[property="og:image:height"]').attr('content')) : undefined;
    return { ...evidence(page, { imageUrl, title: name + ' — official film preview', creator: '',
      date: '', description: 'The publisher identifies this image with its film “' + name + '”.' + (byline ? ' Film directed by ' + byline + '.' : '') }),
      visualType: 'press-image' as const, sourceTitle: heading, productionTitle: name, sourceSize: dimensions };
  });
}

// Next.js publisher pages may attach full-size image records to the exact story in page data.
function publishedImageRecords($: ReturnType<typeof load>, page: string, heading: string, social: string): Json[] {
  if (!heading || !social) return [];
  const base = new URL(social);
  const root = base.hostname === 'cdn.sanity.io' && base.pathname.match(/^\/images\/[a-z0-9]+\/[a-z0-9_-]+\//i)?.[0];
  if (!root) return [];
  let data: Json;
  try { data = object(object(JSON.parse($('#__NEXT_DATA__').text())).props); }
  catch { return []; }
  const rows: Json[] = [];
  const headline = visualKey(heading);
  const slug = new URL(page).pathname.replace(/\/$/, '').split('/').at(-1);
  let visited = 0;
  const walk = (value: unknown, own = false, depth = 0): void => {
    if (++visited > 800 || depth > 10 || rows.length >= 10) return;
    if (Array.isArray(value)) { for (const item of value.slice(0, 48)) walk(item, own, depth + 1); return; }
    const node = object(value);
    const name = visualKey(string(node.title || node.headline || node.name));
    const nodeSlug = string(object(node.slug).current || node.slug);
    const current = own || Boolean(name && name === headline || nodeSlug && nodeSlug === slug);
    if (current) {
      const asset = object(node.asset);
      const ref = string(asset._ref || asset._id || node.assetId);
      const id = ref.match(/^image-([a-f0-9]{32,40})-(\d{2,5})x(\d{2,5})-(jpe?g|png|webp)$/i);
      const declared = clean(asset.url || node.url || node.src, page);
      const file = declared.startsWith(base.origin + root) ? declared :
        id ? clean(base.origin + root + id[1] + '-' + id[2] + 'x' + id[3] + '.' + id[4], page) : '';
      const label = limited(node.alt || node.altText || node.caption || node.title, 230);
      if (file && (id || node.asset) && (label || file === social)) {
        rows.push({ '@type': 'ImageObject', contentUrl: file, name: label || heading,
          caption: limited(node.caption), creditText: limited(node.credit || node.creditText, 160),
          width: id?.[2], height: id?.[3] });
      }
    }
    for (const [key, child] of Object.entries(node)) {
      if (child && typeof child === 'object' && !/related|recommend|links|navigation|menu|footer|teasers|other|adjacent/i.test(key)) {
        walk(child, current, depth + 1);
      }
    }
  };
  walk(data.pageProps);
  return rows;
}

export function parseOriginalPage(html: string, url: string, $ = load(html)): PhotoCandidate[] {
  const meta = (key: string) => $('meta[property="' + key + '"]').attr('content') || $('meta[name="' + key + '"]').attr('content');
  const og = clean(meta('og:image:secure_url') || meta('og:image'), url);
  const content = $('main, article, [role=main]').first();
  const pageTitle = limited(content.find('h1').first().text() || $('h1').first().text() || meta('og:title'), 230);
  const pageSummary = limited(meta('description') || meta('og:description'));
  function imageSources(image: ReturnType<typeof $>) {
    const picture = image.closest('picture').find('source:not([media])').first();
    const declaredWidth = Number(image.attr('width')) || 0;
    const sets = [image.attr('data-srcset'), image.attr('srcset'), picture.attr('data-srcset'), picture.attr('srcset')];
    const variants = sets.filter(Boolean).flatMap(set => set!.split(',').slice(0, 16))
      .map(value => value.trim().split(/\s+/)).filter(parts => /^(?:\d+w|[\d.]+x)$/.test(parts[1] || ''))
      .map(([value, size]) => ({ url: clean(value, url), width: size.endsWith('w') ? parseInt(size, 10) : parseFloat(size) * declaredWidth }))
      .filter(entry => entry.url && entry.width > 0 && entry.width <= 2400)
      .sort((a, b) => b.width - a.width);
    const resized = variants.find(entry => entry.width >= 800 && entry.width <= 1800) || variants.find(entry => entry.width >= 800);
    const anchor = image.closest('a[download],a[data-fancybox],a[data-lightbox]');
    const original = anchor.find('img').length === 1 ? clean(anchor.attr('href'), url) : '';
    const lightbox = image.closest('a.w-lightbox');
    let galleryOriginal = '';
    if (lightbox.find('img').length === 1) {
      try {
        const items = array(object(JSON.parse(lightbox.find('script.w-json').first().text())).items);
        // A single frame in the surrounding lightbox explicitly links this display and original.
        if (items.length === 1 && string(object(items[0]).type) === 'image') galleryOriginal = clean(object(items[0]).url, url);
      } catch {}
    }
    const files = [...new Set([
      galleryOriginal, resized?.url, image.attr('data-full'), image.attr('data-original'), image.attr('data-full-src'), image.attr('data-large-file'), image.attr('data-zoom-image'),
      original && rasterFile.test(new URL(original).pathname) ? original : '',
      image.attr('data-src'), image.attr('data-lazy-src'), image.attr('src'), ...variants.map(entry => entry.url),
    ].map(value => clean(value, url)).filter(Boolean))].slice(0, 4);
    return files.length ? [...new Set([originalWordPressFile(files[0], url), ...files])] : [];
  }
  const linkedData = $('script[type="application/ld+json"]').slice(0, 18).toArray().flatMap(node => {
    if ($(node).closest(excludedImages).length) return [];
    try { return [JSON.parse($(node).text()) as unknown]; } catch { return []; }
  });
  const pageObjects = linkedData.flatMap(item => (Array.isArray(item) ? item : [item])
    .flatMap(value => [value, ...array(object(value)['@graph'])])).map(object);
  const localObjects = pageObjects.filter(item => {
    const declaredUrl = clean(item.mainEntityOfPage && (object(item.mainEntityOfPage)['@id'] || item.mainEntityOfPage) ||
      (schemaType(item, 'ImageObject', 'VideoObject') ? '' : item.url), url);
    return !declaredUrl || originalPageKey(declaredUrl) === originalPageKey(url);
  });
  const primaryObjects = localObjects.filter(item => !schemaType(item, 'Article', 'NewsArticle', 'BlogPosting') || !pageTitle ||
    !string(item.headline) || visualKey(string(item.headline)) === visualKey(pageTitle));
  const primarySale = primaryObjects.some(item => schemaType(item, 'Product', 'ProductModel') && Boolean(item.offers)) &&
    !primaryObjects.some(item => schemaType(item, 'Article', 'NewsArticle', 'ReportageNewsArticle', 'BlogPosting'));
  if (primarySale || retailImageLead(url, pageTitle)) return [];
  const publisherRecords = new Set(publishedImageRecords($, url, pageTitle, og));
  const entries = primaryObjects.flatMap(item => imageObjects({ ...item, '@graph': undefined }))
    .concat([...publisherRecords])
    .map(item => ({ item, image: clean(item.contentUrl || item.url, url) })).filter(item => item.image);
  const articles = primaryObjects.filter(item => schemaType(item, 'Article', 'NewsArticle', 'ReportageNewsArticle',
    'AnalysisNewsArticle', 'BlogPosting', 'VisualArtwork', 'Product', 'ProductModel', 'Photograph', 'ImageGallery'));
  const report = articles.find(item => schemaType(item, 'Article', 'NewsArticle', 'ReportageNewsArticle', 'AnalysisNewsArticle'));
  const declared = articles.flatMap(item => (Array.isArray(item.image) ? item.image : [item.image]).slice(0, 2)
    .map(value => clean(typeof value === 'string' ? value : object(value).url || object(value).contentUrl, url))).filter(Boolean);
  const scopedArticle = $('main article, article').filter((_index, node) => !$(node).closest(excludedImages).length).first();
  const reportBody = scopedArticle.length ? scopedArticle : $('[itemprop=articleBody], .entry-content, .article-content, .post-content')
    .filter((_index, node) => !$(node).closest(excludedImages).length).first();
  const scopedImages = scopedArticle.length ? scopedArticle.find('img').filter((_index, node) => $(node).closest('article')[0] === scopedArticle[0])
    : $('main').length ? $('main img') : $('body img');
  const articlePathDate = new URL(url).pathname.match(/^\/(20\d{2})\/(0[1-9]|1[0-2])\/(0[1-9]|[12]\d|3[01])\//)?.slice(1).join('-');
  const originalReport = Boolean(report || reportBody.length || meta('og:type') === 'article' || articlePathDate && publisherRecords.size);
  const articlePublishedOn = [string(report?.datePublished), meta('article:published_time'),
    $('[itemprop=datePublished]').first().attr('content'), $('[itemprop=datePublished]').first().attr('datetime'),
    originalReport ? articlePathDate : undefined].map(value => value?.match(/^\d{4}-\d{2}-\d{2}/)?.[0]).find(Boolean);
  const articleContext = [pageSummary, limited(report?.description, 300), ...reportBody.find('p').slice(0, 5).toArray()
    .filter(node => !$(node).closest(excludedImages).length && !$(node).closest('figure').length)
    .map(node => limited($(node).text(), 260))].filter(Boolean).join(' ').slice(0, 820);
  const leadNodes = $('img[alt]').slice(0, 90).toArray().filter(node => {
    const src = clean($(node).attr('data-src') || $(node).attr('src'), url);
    return og && src && originalWordPressFile(src, url) === originalWordPressFile(og, url);
  }).slice(0, 2);
  const figures = [...new Set([...scopedImages.slice(0, 110).toArray(), ...leadNodes])].flatMap(node => {
    const image = $(node);
    if (image.closest(excludedImages).length || linksElsewhere(clean(image.closest('a[href]').attr('href'), url), url)) return [];
    const [src, ...alternates] = imageSources(image);
    const figure = image.closest('figure,.wp-caption,.wp-block-image,.image-block,.photo-block,.content-media,.article-image,.gallery-item,[itemtype$="/ImageObject"]');
    const caption = figure.find('figcaption,.wp-caption-text,.wp-element-caption,.image-caption,.photo-caption,.content-media__description,.article-image__caption,.gallery-caption,[itemprop=caption]').first();
    const scoped = figure.length && figure.find('img').length === 1;
    const figureText = limited((scoped ? caption.text() : '') || image.attr('data-caption'));
    const alt = limited(image.attr('alt'), 230);
    const width = parseInt(image.attr('width') || '', 10);
    const height = parseInt(image.attr('height') || '', 10);
    if (width > 0 && height > 0 && Math.min(width, height) <= 48 && !digitalArtifact(figureText + ' ' + alt)) return [];
    if (src && /(?:\/static\/[^/?]*(?:logo|postcards-star)|\/sources\/[^/?]+\.jpg)/i.test(new URL(src).pathname)) return [];
    if (!src || (!figureText && !alt) || (!figureText && /^(logo|icon|banner|avatar|placeholder|thumbnail|foto|imagem|image|photo)\s*\d*$/i.test(alt))) return [];
    const creditNode = scoped ? figure.find('[itemprop=creator],[itemprop=creditText],.photo-credit,.image-credit,.credit').first() : $();
    const articleLead = [og, ...declared].some(file => file && originalWordPressFile(file, url) === originalWordPressFile(src, url));
    return [{
      src, alternates, figureText, alt,
      insideReport: Boolean(originalReport && scoped && (caption.length || image.attr('data-caption') || creditNode.length && alt) &&
        (articleLead || (reportBody.length ? $.contains(reportBody[0], node) : image.closest('main').length))),
      declaredSize: src === clean(image.attr('src'), url) ? sourceSize(width, height) : undefined,
      credit: limited(creditNode.attr('content') || creditNode.text() || image.attr('data-credit') ||
        figureText.match(/(?:^|[·|–—(]|\s-\s)\s*(?:foto|fotografia|photograph|photo|imagem|cr[eé]ditos?)(?:\s*[:–—]\s*|\s+(?:de|por)\s+)\s*([^·|;)]+)/i)?.[1], 160),
      date: limited(scoped ? figure.find('[itemprop=dateCreated],time[datetime]').first().attr('datetime') ||
        figure.find('[itemprop=dateCreated]').first().attr('content') : undefined, 100),
      license: scoped ? clean(figure.find('a[rel~=license],a[itemprop=license],link[itemprop=license]').first().attr('href'), url) : '',
      usage: scoped ? limited(figure.find('[itemprop=usageInfo]').first().text(), 1100) : '',
      contact: scoped ? figure.find('.photo-credit a[href],[itemprop=creator] a[href],figcaption a[href]').toArray().flatMap(link => {
        const label = normalized($(link).text());
        const href = clean($(link).attr('href'), url);
        const courtesy = figureText.match(courtesyLine);
        return href && (/\b(contact|contato|contacto)\b/.test(label) || courtesy && label.length > 4 && label === normalized(courtesy[1])) ? [href] : [];
      })[0] : undefined,
    }];
  }).slice(0, 26);
  const primaryAlt = limited(meta('og:image:alt'), 230);
  // A site-wide social preview without specific metadata stays outside the candidate list.
  const visiblePrimary = og && figures.some(figure => (figure.src === og || figure.alternates.includes(og)) && (figure.figureText || figure.alt));
  const labelledPrimary = og && pageTitle && (primaryAlt || visiblePrimary) ? og : '';
  const itemTitle = pageTitle || limited(articles[0]?.headline || articles[0]?.name, 230);
  // A publisher's article-image association allows a bounded fetch for research.
  // It does not identify the contents of the frame or grant permission.
  const preferredFile = (file: string) => figures.find(figure => figure.alternates.includes(file))?.src || originalWordPressFile(file, url);
  const video = publisherVideo($, url, pageTitle, primaryObjects, og);
  const photographs = [...new Set([labelledPrimary, ...entries.map(entry => entry.image), ...figures.map(figure => figure.src),
    ...(itemTitle ? declared : [])].filter(Boolean).map(preferredFile))]
    .slice(0, 18).flatMap(imageUrl => {
      const records = entries.filter(entry => preferredFile(entry.image) === imageUrl).map(entry => entry.item);
      const matches = figures.filter(figure => figure.src === imageUrl || figure.alternates.includes(imageUrl));
      const record = records.find(item => licenseUri(item.license)) || records[0] || {};
      const publisherFrame = records.find(item => publisherRecords.has(item));
      const figure = matches.find(item => item.license) || matches[0];
      const labels = [record.name, figure?.alt, record.caption, figure?.figureText, labelledPrimary && preferredFile(labelledPrimary) === imageUrl ? primaryAlt : '']
        .map(value => limited(value, 230)).filter(Boolean);
      const imageTitle = labels.find(label => !courtesyLine.test(label) && !/^(?:image|photo|foto|imagem)\s*\d*$/i.test(label)) || '';
      const description = [limited(record.description), limited(record.caption), figure?.figureText,
        limited(object(record.contentLocation).name)].filter(Boolean).join(' · ').slice(0, 1500);
      if (!imageTitle && !description) {
        if (!itemTitle || !declared.some(file => preferredFile(file) === imageUrl)) return [];
        return [{ ...evidence(url, { imageUrl, title: itemTitle, description: pageSummary, creator: '', date: '' }),
          pageContextOnly: true }];
      }
      const author = record.creator || record.author || record.copyrightHolder;
      const inlineCredit = labels.flatMap(label => label.match(/(?:^|\s[-–—·]\s)(?:photo(?:graph)?|foto|fotografia|cr[eé]dito)\s*:\s*(.{3,160})$/i)?.[1] || [])[0];
      const credited = limited(string(record.creditText) || string(object(author).name) || string(object(array(author)[0]).name)
        || string(author) || figure?.credit || inlineCredit, 160);
      const courtesy = [credited, ...labels, figure?.figureText || ''].flatMap(value => value.match(courtesyLine)?.[1] || [])[0];
      const credit = limited(credited.replace(courtesyLine, '$1') || courtesy, 160);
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
      const completeTitle = limited(meta('og:title') || $('title').first().text(), 230);
      if (itemTitle) photo.sourceTitle = completeTitle && contains(visualKey(completeTitle), visualKey(itemTitle)) ? completeTitle : itemTitle;
      else if (originalReport && completeTitle) photo.sourceTitle = completeTitle;
      if (articlePublishedOn && photo.sourceTitle && (publisherFrame || figure?.insideReport || record.caption && (record.creator || record.creditText))) {
        const caption = limited(publisherFrame?.caption || publisherFrame?.name || record.caption || figure?.figureText || figure?.alt, 380);
        if (caption && (hasUsableCredit(credit) || caption.split(/\s+/).length >= 4)) {
          photo.articleFrame = { caption, context: articleContext, publishedOn: articlePublishedOn };
        }
      }
      // Some publishers attach the item credit only inside its title or caption. A dated
      // page with a credited frame can supply context if that exact report is cited.
      if (!photo.articleFrame && articlePathDate && (itemTitle || completeTitle) && hasUsableCredit(credit)) {
        const caption = [record.caption, figure?.figureText, record.name, figure?.alt].map(value => limited(value, 380)).find(value =>
          /\b(?:cr[eé]ditos?|foto(?:grafia)?|photograph(?:y)?|photo)\s*[:–—]/i.test(value) && contains(visualKey(value), visualKey(credit)));
        if (caption) {
          photo.sourceTitle ||= completeTitle;
          photo.articleFrame = { caption, context: articleContext, publishedOn: articlePathDate, citedOnly: true };
        }
      }
      if (courtesy && (!credited || courtesyLine.test(credited))) photo.creditRole = 'courtesy';
      const contact = figure?.contact || clean(object(author).url, url);
      if (contact) photo.creatorContact = contact;
      if (!photo.visualType && photo.creditRole === 'courtesy' && /(?:still\d{1,4}|(?:documentary|film)[_-]still)/i.test(new URL(imageUrl).pathname) &&
          movingImage.test(normalized(itemTitle))) photo.visualType = 'film-still';
      const thumbnailGrant = imageUsage.find(privateThumbnailGrant);
      if (thumbnailGrant && hasUsableCredit(credit) && !photo.creditRole && !previewConflict(rightsText)) {
        photo.rights.preview = { scope: 'private-thumbnail', url, statement: thumbnailGrant.slice(0, 1100) };
      }
      const dimensions = sourceSize(record.width, record.height) || figure?.declaredSize;
      const alternateFiles = figure?.alternates.filter(file => !figures.some(candidate => candidate.src === file && candidate !== figure));
      return [{ ...photo, ...(dimensions ? { sourceSize: dimensions } : {}), ...(alternateFiles?.length ? { alternateFiles } : {}) }];
    });
  const videoFiles = new Set(video.map(frame => frame.imageUrl));
  return [...video.map(frame => {
    const image = photographs.find(photo => photo.imageUrl === frame.imageUrl && !photo.pageContextOnly);
    return image ? { ...frame, ...image, productionTitle: frame.productionTitle, visualType: image.visualType || frame.visualType,
      sourceSize: image.sourceSize || frame.sourceSize, description: [frame.description, image.description].filter(Boolean).join(' · ').slice(0, 1500) } : frame;
  }), ...photographs.filter(photo => !videoFiles.has(photo.imageUrl))];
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

const archiveIdentifier = (url: URL) => url.hostname === 'archive.org'
  ? url.pathname.match(/^\/details\/([a-zA-Z0-9._-]{1,150})\/?$/)?.[1] : undefined;
const privateArchiveField = (value: unknown) => value === true || value === 1 || /^(true|yes|1)$/i.test(string(value));
const sourceSize = (width: unknown, height: unknown) => {
  const w = Number(width), h = Number(height);
  if (!Number.isSafeInteger(w) || !Number.isSafeInteger(h) || w < 1 || h < 1 || w > 50_000 || h > 50_000) return undefined;
  return { width: w, height: h };
};

async function archiveImages(id: string, http: PublicHttp): Promise<PhotoCandidate[]> {
  const item = object(await http.json(new URL('https://archive.org/metadata/' + id)));
  const meta = object(item.metadata);
  if (meta.identifier !== id || privateArchiveField(item.is_dark) || privateArchiveField(meta['access-restricted-item']) ||
      !['image', 'software', 'texts'].includes(string(meta.mediatype))) return [];
  const source = 'https://archive.org/details/' + id;
  const title = limited(meta.title, 230);
  if (!title) return [];
  const list = array(item.files).slice(0, 200).map(object).flatMap(file => {
    const name = string(file.name);
    const size = Number(file.size || 0);
    if (file.source !== 'original' || privateArchiveField(file.private) || !name || name.startsWith('/') ||
        name.split('/').some(part => !part || part === '.' || part === '..') || /(?:^|[\s_.-])(thumb(?:nail)?|__ia_thumb|cover_artwork_stub)(?:[\s_.-]|$)/i.test(name) ||
        !rasterFile.test(name) || size > PHOTO_BYTES_MAX) return [];
    return [{ name, size, dimensions: sourceSize(file.width, file.height) }];
  });
  const names = new Set();
  return list.sort((a, b) => b.size - a.size).slice(0, 6).flatMap(file => {
    if (names.has(file.name)) return [];
    names.add(file.name);
    const name = file.name.split('/').at(-1)!.replace(rasterFile, '').replace(/[_-]+/g, ' ');
    const soleImage = list.length === 1 && meta.mediatype === 'image';
    const imageUrl = clean('/download/' + id + '/' + file.name.split('/').map(encodeURIComponent).join('/'), source);
    if (!imageUrl) return [];
    // The Internet Archive catalog verifies file provenance. Uploader item metadata does not verify ownership
    // of the artwork inside an image, software package or scanned publication.
    const candidate = evidence(source, { imageUrl, title: soleImage ? title : limited(name, 230),
      description: soleImage ? limited(meta.description, 1500) : '', creator: limited(string(meta.creator) || array(meta.creator).map(string).join(', '), 180),
      date: limited(meta.date, 100) });
    return [{ ...candidate, ...(file.dimensions ? { sourceSize: file.dimensions } : {}),
      ...(!soleImage ? { pageContextOnly: true } : {}) }];
  });
}

const archiveAdapters = [artInstitute, libraryOfCongress, metMuseum];
export function rankImageResults(results: ImageSearchHit[], subject: string, creator = '', openverse = false, aliases: readonly string[] = [],
  trace?: PhotoTrace) {
  const identity = visualKey(subject);
  const alternateIdentities = aliases.map(visualKey).filter(value => value.length >= 6 && !genericFrameName.test(value) &&
    !/^(?:brasil|documentary|documentario|film|cinema|carnaval|football|futebol|museum|acervo)$/.test(value));
  const wantedCreator = normalized(creator);
  const alternate: Array<{ landing: string; score: number }> = [];
  const terms = identity.split(' ').filter(word => word.length >= 4 && !/^(?:brasil|film|filme|foto|photos?|documentary|original|gallery|archive|rio|press|images?|series|pictures?|collection|with|from)$/.test(word));
  const ranked = results.flatMap(item => {
    const { page: landing, file, dimensions } = item;
    const observe = (outcome: string) => trace?.({ stage: 'index', outcome, source: landing, file, detail: item.title });
    if (!originalHost(landing, subject) || retailImageLead(landing, item.title)) {
      observe('source-filter');
      return [];
    }
    const original = new URL(landing);
    let path = '';
    try { path = visualKey(decodeURIComponent(original.pathname)); } catch { return []; }
    const title = visualKey(item.title);
    const tags = visualKey(item.tags);
    const exact = [title, path].some(value => contains(value, identity));
    const related = terms.length >= 2 && terms.filter(word => contains(title + ' ' + path + ' ' + tags, word)).length >= Math.max(2, Math.ceil(terms.length * .7));
    const alternateMatch = alternateIdentities.some(value => contains(title, value) || contains(path, value));
    if (!exact && !related && !alternateMatch && !contains(tags, identity)) {
      observe('identity-filter');
      return [];
    }
    const author = normalized(item.creator);
    const score = (title === identity ? 12 : exact ? 8 : alternateMatch ? 5 : related ? 4 : 2)
      + (wantedCreator && contains(author, wantedCreator) ? 5 : 0)
      + (dimensions ? Math.min(dimensions.width, dimensions.height) >= 600 ? 4 : -3 : 0)
      + (file && !/openverse\.(?:org|engineering)$/.test(new URL(file).hostname) && rasterFile.test(new URL(file).pathname) ? 2 : 0)
      + (item.bytes && item.bytes > PHOTO_BYTES_MAX ? -2 : 0);
    if (openverse && commonsFile(original)) {
      if (exact || alternateMatch) alternate.push({ landing, score });
      observe(exact || alternateMatch ? 'commons-secondary' : 'identity-filter');
      return [];
    }
    return [{ landing, origin: original.hostname.replace(/^www\./, ''), file, dimensions, score }];
  }).sort((a, b) => b.score - a.score);
  const shortlist: typeof ranked = [];
  const used = new Set<string>();
  const originCount = new Map<string, number>();
  for (const result of ranked) {
    const canonical = originalPageKey(result.landing);
    if (used.has(canonical) || (originCount.get(result.origin) || 0) >= 3 || shortlist.length >= 7) {
      trace?.({ stage: 'index', outcome: 'duplicate-or-page-limit', source: result.landing, file: result.file });
      continue;
    }
    used.add(canonical);
    originCount.set(result.origin, (originCount.get(result.origin) || 0) + 1);
    shortlist.push(result);
  }
  const secondary = alternate.sort((a, b) => b.score - a.score).slice(0, 1).map(item => item.landing);
  return { shortlist, secondary };
}

export function originalPageKey(value: string) {
  const url = new URL(value);
  for (const key of [...url.searchParams.keys()]) {
    if (/^(?:utm_.+|fbclid|gclid)$/i.test(key)) url.searchParams.delete(key);
  }
  return url.href.replace(/\/$/, '');
}

export type IndexHint = { landing: string; file: string; dimensions?: NonNullable<PhotoCandidate['sourceSize']> };
export type ChannelItem = { url: string; title: string; excerpt: string };

export function originalReference(url: string, title: string, reason: string, unavailable = false): PhotoEvidence {
  return { ...evidence(url, { imageUrl: null, title, creator: '', date: '', description: reason }),
    matchNote: reason, fileState: unavailable ? 'unavailable' : 'source-only', pageContextOnly: true };
}

function projectLinks($: ReturnType<typeof load>, source: string, identity: string, aliases: readonly string[]) {
  const names = [...new Set([...aliases, identity].map(visualKey))].filter(name => name.length >= 7 && !genericFrameName.test(name));
  if (!names.length) return [];
  const parent = new URL(source);
  const parentPath = parent.pathname.replace(/\/$/, '');
  return [...new Set($('a[href]').slice(0, 250).toArray().flatMap(node => {
    const link = $(node);
    if (link.closest(excludedImages).length) return [];
    const href = clean(link.attr('href'), source);
    if (!href || originalPageKey(href) === originalPageKey(source)) return [];
    const target = new URL(href);
    if (target.origin !== parent.origin || target.pathname === '/' || rasterFile.test(target.pathname)) return [];
    let path = target.pathname;
    try { path = decodeURIComponent(path); } catch { return []; }
    const label = visualKey(limited(link.text() || link.attr('aria-label'), 220) + ' ' + path);
    const dedicatedGallery = parentPath && target.pathname.startsWith(parentPath + '/') &&
      /\b(?:slideshow|gallery|galeria|view all looks|collection photos|fotogaleria)\b/.test(label);
    return dedicatedGallery || names.some(name => contains(label, name)) ? [target.href] : [];
  }))].slice(0, 2);
}

export function channelItems(html: string, url: string): ChannelItem[] {
  const $ = load(stripLayout(html));
  $('nav,footer,header,aside,script,style,[hidden]').remove();
  const host = new URL(url).hostname.replace(/^www\./, '');
  const seen = new Set<string>();
  return $('article a[href], h2 a[href], h3 a[href]').slice(0, 100).toArray().flatMap(node => {
    const link = $(node);
    const address = clean(link.attr('href'), url);
    const title = limited(link.text() || link.attr('aria-label'), 160);
    if (!address || title.length < 18 || seen.has(address)) return [];
    const target = new URL(address);
    if (target.hostname.replace(/^www\./, '') !== host || target.pathname === new URL(url).pathname ||
        /^\/(?:tag|category|author|topics?|search|about|contact|subscribe)(?:\/|$)/i.test(target.pathname)) return [];
    seen.add(address);
    return [{ url: address, title, excerpt: limited(link.closest('article').find('p').first().text(), 260) }];
  }).slice(0, 6);
}

const finnaFields = ['id', 'title', 'summary', 'imagesExtended', 'nonPresenterAuthors', 'year'];
const finnaItem = (url: URL) => ['finna.fi', 'www.finna.fi'].includes(url.hostname) && /^\/Record\/[^/]+$/.test(url.pathname);
async function finnaSearch(phrase: string, http: PublicHttp) {
  const url = new URL('https://api.finna.fi/v1/search');
  url.search = new URLSearchParams({ lookfor: '"' + phrase.replace(/"/g, '').slice(0, 150) + '"', type: 'AllFields', limit: '6', 'field[]': 'id' }).toString();
  const response = object(await http.json(url));
  return array(response.records).map(entry => string(object(entry).id)).filter(Boolean)
    .map(id => 'https://www.finna.fi/Record/' + encodeURIComponent(id));
}

async function finnaOriginals(source: URL, http: PublicHttp) {
  const id = decodeURIComponent(source.pathname.split('/').at(-1)!);
  const url = new URL('https://api.finna.fi/v1/record');
  url.searchParams.set('id', id);
  for (const field of finnaFields) url.searchParams.append('field[]', field);
  const data = object(await http.json(url));
  const record = array(data.records).map(object).find(entry => entry.id === id);
  if (!record || !limited(record.title)) return [];
  return array(record.imagesExtended).slice(0, 6).flatMap(entry => {
    const item = object(entry);
    const urls = object(item.urls);
    const large = clean(urls.large, source.href);
    const medium = clean(urls.medium || item.url, source.href);
    const imageUrl = large || medium;
    if (!imageUrl) return [];
    const rights = object(item.rights);
    const raw = string(rights.link) || string(rights.copyright);
    const deed = raw.match(/^(?:CC\s*)?BY\s+(4\.0|3\.0|2\.0)$/i);
    const license = /^https?:\/\/creativecommons\.org\//i.test(raw) ? raw
      : deed ? 'https://creativecommons.org/licenses/by/' + deed[1] + '/' : '';
    const roles = /photographer|valokuvaaja|fotograf|kuvaaja|creator|tekij[aä]/i;
    const creator = array(record.nonPresenterAuthors).map(object).filter(author => roles.test(string(author.role)))
      .map(author => string(author.name || author.author)).filter(Boolean).join(' and ').slice(0, 180);
    const photo = evidence(source.href, { imageUrl, title: limited(record.title, 230),
      creator, date: limited(String(record.year || ''), 100), description: (string(record.summary) || array(record.summary).map(string).join(' ')).slice(0, 1500) },
    license ? itemRights(source.href, license, 'Finna documents this license on the individual image record.',
      restrictions(limited(rights.description))) : undefined);
    return [{ ...photo, alternateFiles: medium && medium !== imageUrl ? [medium] : [] }];
  });
}

export class OriginalSources {
  readonly http: PublicHttp;
  readonly openverse: ImageSearchProvider;
  readonly dedicated?: ImageSearchProvider;
  private readonly channels = new Map<string, { items: ChannelItem[]; until: number }>();
  private readonly excerpts = new Map<string, { value: string; until: number }>();
  private readonly itemCache = new Map<string, { records: PhotoCandidate[]; until: number }>();
  private readonly indexCache = new Map<string, { hits: ImageSearchHit[]; until: number }>();
  constructor(http: PublicHttp, dedicated?: ImageSearchProvider) {
    this.http = http;
    this.openverse = openverseImageSearch(http);
    this.dedicated = dedicated;
  }

  async support(url: string, phrase: string) {
    const key = originalPageKey(url) + '|' + phrase.slice(0, 320);
    const saved = this.excerpts.get(key);
    if (saved && saved.until > Date.now()) return saved.value;
    const reply = await this.http.get(url, 1_400_000, 'text/html,application/xhtml+xml');
    if (!/text\/html|application\/xhtml\+xml/i.test(reply.contentType)) return null;
    const excerpt = factualExcerpt(stripLayout(reply.bytes.toString('utf8')), phrase);
    if (!excerpt) return null;
    if (this.excerpts.size >= 64) this.excerpts.delete(this.excerpts.keys().next().value!);
    this.excerpts.set(key, { value: excerpt, until: Date.now() + 5 * 60_000 });
    return excerpt;
  }

  async channel(url: string): Promise<ChannelItem[]> {
    const cached = this.channels.get(url);
    if (cached && cached.until > Date.now()) return cached.items;
    const page = await this.http.get(url, 950_000, 'text/html,application/xhtml+xml');
    const items = /html/i.test(page.contentType) ? channelItems(page.bytes.toString('utf8'), page.url) : [];
    if (this.channels.size >= 24) this.channels.delete(this.channels.keys().next().value!);
    this.channels.set(url, { items, until: Date.now() + 6 * 60_000 });
    return items;
  }

  async searchIndex(query: string, subject: string, creator?: string, onHints?: (hints: IndexHint[]) => void, aliases?: readonly string[], trace?: PhotoTrace) {
    return this.searchImages(this.openverse, { query, creator }, subject, onHints, undefined, aliases, trace);
  }

  async discoveryImageSources(query: string, onResults: (count: number) => void) {
    const results = await this.imageHits(this.openverse, { query });
    onResults(results.length);
    const score = (hit: ImageSearchHit) => Number(Boolean(hit.creator)) + Number(Boolean(hit.file)) +
      (hit.dimensions ? Math.min(hit.dimensions.width, hit.dimensions.height) >= 600 ? 4 : -3 : 0);
    const sources: ImageSearchHit[] = [];
    const known = new Set<string>();
    const hosts = new Map<string, number>();
    const creators = new Set<string>();
    for (const hit of [...results].sort((a, b) => score(b) - score(a))) {
      const key = originalPageKey(hit.page);
      const host = new URL(hit.page).hostname;
      const byline = normalized(hit.creator);
      if (known.has(key) || (hosts.get(host) || 0) >= 2 || byline && creators.has(byline) || hit.title.trim().length < 5) continue;
      known.add(key);
      hosts.set(host, (hosts.get(host) || 0) + 1);
      if (byline) creators.add(byline);
      sources.push(hit);
      if (sources.length >= 3) break;
    }
    return sources;
  }

  private async imageHits(provider: ImageSearchProvider, query: ImageSearchQuery, trace?: PhotoTrace) {
    const key = JSON.stringify([provider.name, query.query.trim(), query.language, query.creator]);
    const saved = this.indexCache.get(key);
    if (saved && saved.until > Date.now()) {
      trace?.({ stage: 'index', outcome: 'cached', detail: String(saved.hits.length) });
      return saved.hits;
    }
    const hits = await provider.search(query, trace);
    if (hits.length) {
      if (this.indexCache.size >= 32) this.indexCache.delete(this.indexCache.keys().next().value!);
      this.indexCache.set(key, { hits, until: Date.now() + 10 * 60_000 });
    }
    return hits;
  }

  async searchImages(provider: ImageSearchProvider, query: ImageSearchQuery, subject: string, onHints?: (hints: IndexHint[]) => void,
    onResults?: (count: number) => void, aliases?: readonly string[], trace?: PhotoTrace) {
    const emit: PhotoTrace | undefined = trace && (event => trace({ ...event, provider: provider.name, query: query.query }));
    let results: ImageSearchHit[];
    try { results = await this.imageHits(provider, query, emit); }
    catch (error) {
      emit?.({ stage: 'index', outcome: error instanceof AppError ? error.code : 'request-failed' });
      throw error;
    }
    onResults?.(results.length);
    emit?.({ stage: 'index', outcome: 'returned', detail: String(results.length) });
    const { shortlist, secondary } = rankImageResults(results, subject, query.creator, provider.name === 'openverse', aliases, emit);
    onHints?.(shortlist.map(({ landing, file, dimensions }) => ({ landing, file, dimensions })));
    const pages = [...shortlist.map(result => result.landing), ...secondary];
    if (emit) for (const source of pages) emit({ stage: 'index', outcome: 'selected', source });
    return pages;
  }

  private searchBusyUntil = 0;

  async catalogueFrames(words: string, trace?: PhotoTrace): Promise<PhotoCandidate[]> {
    const search = new URL('https://commons.wikimedia.org/w/api.php');
    search.search = new URLSearchParams({ action: 'query', generator: 'search', gsrsearch: words,
      gsrnamespace: '6', gsrlimit: '12', ...commonsPhotoFields }).toString();
    return measured('commons', 'usable_image_item_search', async () => {
      const observe = (outcome: string, detail?: string) => trace?.({ stage: 'catalogue', provider: 'commons', query: words, outcome, detail });
      // Cirrus can return a busy error inside an HTTP 200. Rest that search
      // backend and try one exact catalogue category, without crawling its HTML.
      const category = async () => {
        const term = words.trim();
        if (!/^[\p{L}\p{M}0-9 '()_-]{3,90}$/u.test(term)) return [];
        const page = new URL('/wiki/Category:' + encodeURIComponent(term[0].toUpperCase() + term.slice(1)), search);
        const rows = await commonsCollection(page, this.http, true);
        observe('category-members', String(rows.length));
        return rows;
      };
      if (Date.now() < this.searchBusyUntil) return category();
      const reply = await this.http.json(search).catch(error => {
        observe('api-failure', error instanceof AppError ? error.code : undefined);
        if (error instanceof AppError && error.code === 'source_rate_limited') throw error;
        return null;
      });
      const code = string(object(object(reply).error).code);
      if (code) {
        observe('catalogue-error', code);
        if (code !== 'cirrussearch-too-busy-error') return [];
        this.searchBusyUntil = Date.now() + 90_000;
        return category();
      }
      const records = array(object(object(reply).query).pages).flatMap(entry => {
        const record = object(entry);
        const source = clean('/wiki/' + encodeURI(string(record.title).replace(/ /g, '_')), search.href);
        if (!source || !commonsFile(new URL(source))) return [];
        const photo = commonsRecord(new URL(source), record);
        return photo ? [photo] : [];
      });
      if (reply) return records;
      const publicSearch = new URL('https://commons.wikimedia.org/w/index.php');
      publicSearch.search = new URLSearchParams({ title: 'Special:Search', search: words, ns6: '1', limit: '10' }).toString();
      const html = await this.http.get(publicSearch.href, 1_350_000, 'text/html').catch(error => {
        observe('html-failure', error instanceof AppError ? error.code : undefined);
        return null;
      });
      if (!html?.contentType.includes('html')) return [];
      const $ = load(html.bytes.toString('utf8'));
      const links = $('.mw-search-result-heading a[href], .searchResultImage a[href]').slice(0, 24).toArray()
        .map(node => clean($(node).attr('href'), publicSearch.href)).filter(link => link && commonsFile(new URL(link)));
      const matches = await Promise.all([...new Set(links)].slice(0, 4).map(link => commonsOriginal(new URL(link), this.http)));
      return matches.filter((item): item is PhotoCandidate => Boolean(item));
    });
  }

  async neighbouringFrames(source: string) {
    let page: URL;
    try { page = publicUrl(source); } catch { return []; }
    if (!commonsFile(page)) return [];
    const title = decodeURIComponent(page.pathname).slice('/wiki/File:'.length).replace(/_/g, ' ');
    const prefix = title.match(/^(.{14,180}?[ -])\d{1,3}\.(?:jpe?g|png|webp)$/i)?.[1];
    if (!prefix || normalized(prefix).split(' ').filter(word => word.length >= 3).length < 2) return [];
    const api = new URL('https://commons.wikimedia.org/w/api.php');
    api.search = new URLSearchParams({ action: 'query', generator: 'allimages', gaiprefix: prefix,
      gailimit: '8', ...commonsPhotoFields }).toString();
    return measured('commons', 'neighbouring_originals', async () => {
      const result = await this.http.json(api);
      return array(object(object(result).query).pages).flatMap(entry => {
        const record = object(entry);
        const label = string(record.title);
        if (!label.toLowerCase().startsWith(('File:' + prefix).toLowerCase()) || label.slice(5) === title) return [];
        const canonical = new URL('/wiki/' + encodeURIComponent(label.replace(/ /g, '_')).replace(/^File%3A/i, 'File:'), page);
        const photo = commonsRecord(canonical, record);
        return photo ? [photo] : [];
      });
    });
  }

  async reusableCatalogue(idea: Idea, local: boolean, includeResearch = false, trace?: PhotoTrace) {
    const named = namedVisualSubject(idea);
    if (named?.kind === 'film' || named?.kind === 'digital') return [];
    const location = idea.place.split(/[,/]/)[0]?.trim();
    const activity = scene(idea);
    const names = catalogueNames(idea);
    if (!names.length || idea.commission?.items.length) return [];
    const terms = activity && location ? [[local ? activity.pt : activity.en, location].join(' ')] : names.slice(0, 2);
    const output = new Map<string, PhotoCandidate>();
    let terminology: Awaited<ReturnType<typeof commonsTerminology>>;
    let expandedTerm: string | undefined;
    for (const [index, term] of terms.entries()) {
      const query = activity ? term : '"' + term + '"';
      const frames = await this.catalogueFrames(query, trace);
      trace?.({ stage: 'catalogue', provider: 'commons', query, outcome: 'returned', detail: String(frames.length) });
      if (index < 2 && !terminology && !activity && ['object', 'artwork'].includes(idea.kind) &&
        frames.filter(photo => imageRights({ ...photo, ...identify(idea, photo) }, true).status === 'ready').length < 2) {
        const unmatched = frames.filter(photo => identify(idea, photo).relevance === 'uncertain');
        terminology = await commonsTerminology(idea, unmatched, this.http).catch(() => undefined);
        if (terminology) {
          const alternate = terminology.aliases.find(alias => !terms.some(term => visualKey(term) === visualKey(alias)));
          if (alternate && terms.length === 1) {
            expandedTerm = alternate;
            terms.push(alternate);
          }
          trace?.({ stage: 'catalogue', provider: 'commons', query, outcome: 'verified-catalogue-labels', detail: terminology.aliases.join(' · ') });
        }
      }
      const currentTerminology = terminology;
      for (const frame of frames) {
        const photo = currentTerminology && frame.catalogueCategories?.some(category => currentTerminology.categories.has(category))
          ? { ...frame, catalogueAliases: currentTerminology.aliases } : frame;
        const namedResult = [...names, ...(photo.catalogueAliases || [])].some(name => contains(visualKey(photo.title), visualKey(name)));
        const rights = !includeResearch && imageRights({ ...photo, relevance: 'exact' }, true).status !== 'ready';
        const small = photo.sourceSize && Math.min(photo.sourceSize.width, photo.sourceSize.height) < 600 && !photo.alternateFiles?.length;
        const outcome = rights ? 'rights-filter' : small ? 'resolution-filter' : term === expandedTerm && !namedResult ? 'identity-filter'
          : identify(idea, photo).relevance === 'exact' || sceneContext(idea, photo) ? 'matched' : 'identity-filter';
        trace?.({ stage: 'catalogue', provider: 'commons', query, outcome, source: photo.source, file: photo.imageUrl || undefined });
        if (outcome === 'matched') output.set(originalPageKey(photo.source), photo);
      }
      if ([...output.values()].filter(photo => imageRights({ ...photo, relevance: 'exact' }, true).status === 'ready').length >= 3) break;
    }
    const ranked = [...output.values()].sort((a, b) => Number(imageRights({ ...b, relevance: 'exact' }, true).status === 'ready') -
      Number(imageRights({ ...a, relevance: 'exact' }, true).status === 'ready'));
    const limit = includeResearch ? 6 : 4;
    if (trace) for (const photo of ranked.slice(limit)) trace({ stage: 'catalogue', provider: 'commons',
      outcome: 'catalogue-record-budget', source: photo.source, file: photo.imageUrl || undefined });
    return ranked.slice(0, limit);
  }

  async searchArchive(idea: Idea, preset?: Preset) {
    const named = namedVisualSubject(idea);
    if (named?.kind === 'film' || named?.kind === 'digital') return [];
    if (scene(idea) || (idea.commission?.sketch?.era === 'contemporary' && !['object', 'artwork'].includes(idea.kind))) return [];
    if (preset?.researchLanguages.includes('pt-BR') && /brasil|brazil/i.test(idea.place + ' ' + preset.geography)) {
      const url = new URL('https://' + brasilianaHost + '/brasiliana/discover');
      url.search = new URLSearchParams({ query: '"' + (named?.title || idea.aliases[0] || idea.subject).replace(/"/g, '') + '"', rpp: '8' }).toString();
      return measured('brasiliana', 'item_search', async () => {
        const response = await this.http.get(url.href, 2_000_000, 'text/html');
        const $ = load(response.bytes.toString('utf8'));
        const links = $('a[href]').slice(0, 350).toArray().flatMap(node => {
          const candidate = clean($(node).attr('href'), response.url);
          const label = normalized($(node).text());
          return candidate && isBrasilianaItem(new URL(candidate))
            && subjectNames(idea).some(name => contains(label, normalized(name))) ? [candidate] : [];
        });
        return [...new Set(links)].slice(0, 5);
      });
    }
    const model = modelIdentity(idea);
    if (/\b(finland|finnish|helsinki|suomi|vantaa|finlandia)\b/i.test(normalized([idea.place, preset?.geography, ...idea.context].join(' '))) &&
      ['object', 'artwork', 'collection'].includes(idea.kind)) {
      return finnaSearch(model || idea.subject, this.http);
    }
    if (model) return []; // A design catalogue is not a useful default for branded production models.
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

  async originals(url: string, subject: string, reuseRecent = false, aliases: readonly string[] = []): Promise<PhotoCandidate[]> {
    const key = originalPageKey(url) + '|' + normalized([subject, ...aliases].join(' ')).slice(0, 230);
    const saved = this.itemCache.get(key);
    if (reuseRecent && saved && saved.until > Date.now()) return structuredClone(saved.records);
    const records = await this.readOriginals(url, subject, true, aliases);
    if (records.length) {
      if (this.itemCache.size >= 32) this.itemCache.delete(this.itemCache.keys().next().value!);
      this.itemCache.set(key, { records: structuredClone(records), until: Date.now() + 5 * 60_000 });
    }
    return records;
  }

  async matchSubmittedCatalogueItem(idea: Idea, photo: PhotoCandidate): Promise<PhotoCandidate> {
    if (!commonsFile(new URL(photo.source)) || photo.pageContextOnly || idea.commission?.items.length ||
        !['object', 'artwork', 'event', 'collection'].includes(idea.kind) || identify(idea, photo).relevance !== 'uncertain') return photo;
    const category = namedCommonsCategories(photo)[0];
    if (!category) return photo;
    const address = 'https://commons.wikimedia.org/wiki/Category:' + encodeURIComponent(category.replace(/ /g, '_'));
    const page = await this.http.get(address, 1_500_000, 'text/html').catch(() => null);
    if (!page || originalPageKey(page.url) !== address || !/html/i.test(page.contentType)) return photo;
    const $ = load(stripLayout(page.bytes.toString('utf8')));
    const labels = [...new Set([category, ...$('.interlanguage-link a[data-title]').slice(0, 25).toArray()
      .map(node => $(node).attr('data-title')?.trim() || '').filter(value => /^[\p{L}\p{N}][\p{L}\p{N} '&().-]{4,99}$/u.test(value))])];
    const names = subjectNames(idea).map(visualKey);
    const exact = labels.find(label => names.includes(visualKey(label)));
    if (exact && ['object', 'artwork'].includes(idea.kind)) return { ...photo, catalogueAliases: labels };
    if (idea.kind === 'artwork') return photo;
    const context = exact || labels.find(label => visualKey(label).split(' ').length > 1 &&
      [...names, visualKey(idea.title)].some(name => contains(name, visualKey(label))));
    // A named practice can support a historical event story without establishing the photographed date or event.
    return context ? { ...photo, catalogueContext: context } : photo;
  }

  private async readOriginals(url: string, subject: string, followGallery = true, aliases: readonly string[] = []): Promise<PhotoCandidate[]> {
    const parsed = rijksLocator(publicUrl(url));
    if (encyclopediaMediaLead(parsed.href, [subject, ...aliases])) return encyclopediaOriginals(parsed, this.http, [subject, ...aliases]);
    if (flickrHost(parsed) && parsed.pathname.includes('/sizes/') && flickrPath.test(parsed.pathname)) {
      parsed.pathname = parsed.pathname.split('/sizes/')[0] + '/';
    }
    const identifier = archiveIdentifier(parsed);
    if (identifier) return archiveImages(identifier, this.http);
    if (commonsFile(parsed)) {
      const photo = await commonsOriginal(parsed, this.http);
      return photo ? [photo] : [];
    }
    if (commonsCategory(parsed)) return commonsCollection(parsed, this.http);
    if (retailImageLead(parsed.href)) return [];
    if (finnaItem(parsed)) {
      const records = await finnaOriginals(parsed, this.http).catch(() => []);
      if (records.length) return records;
    }
    if (!originalHost(parsed.href, subject)) return [];
    const adapter = archiveAdapters.find(item => item.matches(parsed));
    if (adapter) {
      const photo = await adapter.get(parsed, this.http);
      return photo ? [photo] : [];
    }
    let source: string, photos: PhotoCandidate[], manifestLinks: string[], gallery = '';
    const creditedItems: string[] = [];
    let namedProjects: string[] = [];
    let collection: Array<{ number: string; url: string }> = [];
    let collectionTitle = '';
    {
      const result = await this.http.get(parsed.href, 2_500_000, 'text/html,application/xhtml+xml,application/ld+json,application/json');
      source = result.url;
      if (!originalHost(source, subject) || retailImageLead(source)) return [];
      const type = result.contentType.toLowerCase();
      if (type.includes('json')) return parseManifest(JSON.parse(result.bytes.toString('utf8')), source);
      if (!/text\/html|application\/xhtml\+xml/.test(type)) return [];
      const html = stripLayout(result.bytes.toString('utf8'));
      const $ = load(html);
      const flickr = flickrOriginal(html, source, $);
      if (flickr) return [await flickrLargerVariant($, await flickrCredit(flickr, this.http), this.http)];
      if (rijksItem(new URL(source))) {
        const original = await rijksOriginal($, source, this.http).catch(() => null);
        if (original) return [original];
      }
      const architecture = archdailyProject($, source);
      if (architecture.length) return architecture;
      if (followGallery) {
        collection = catalogueNumberLinks($, source);
        collectionTitle = limited($('h1').first().text(), 300);
      }
      const item = parseBrasilianaItem(html, source, $);
      photos = [...(item ? [item] : []), ...parseOriginalPage(html, source, $)];
      if (followGallery && photos.filter(photo => !photo.pageContextOnly).length < 6) namedProjects = projectLinks($, source, subject, aliases);
      if (followGallery && !photos.some(photo => !photo.pageContextOnly)) {
        gallery = $('article a[href], main a[href]').not('nav a, header a, footer a, aside a').slice(0, 100).toArray().flatMap(node => {
          const link = $(node);
          if (!/\b(?:gallery|galeria|fotogaleria|photo essay|photos|fotografias|bilder|kuvat)\b/i.test(link.text())) return [];
          const target = clean(link.attr('href'), source);
          return target && target !== source && new URL(target).hostname === new URL(source).hostname ? [target] : [];
        })[0] || '';
      }
      if (followGallery && !photos.some(photo => !photo.pageContextOnly && photo.rights.license && !photo.rights.flags.length)) {
        const links = $('article a[href], main a[href]').not('nav a, header a, footer a, aside a').slice(0, 150);
        for (const node of links.toArray()) {
          const link = $(node);
          const href = clean(link.attr('href'), source);
          if (!href || originalPageKey(href) === originalPageKey(source)) continue;
          const context = limited(link.closest('figcaption,p,li').text(), 450);
          const creditLink = Boolean(link.closest('figure,figcaption').length) ||
            /\b(?:courtesy of|image credits?|photo credits?|image source|source image|original images?|images from|photographs from|all images|all photographs|via the|acervo|cr[eé]ditos? (?:da|das|de)|fonte da imagem)\b/i.test(context);
          if (!creditLink) continue;
          const target = new URL(href);
          const item = commonsFile(target) || finnaItem(target) || rijksItem(target) || isBrasilianaItem(target) ||
            (flickrHost(target) && flickrPath.test(target.pathname)) || archiveAdapters.some(adapter => adapter.matches(target));
          if (!item || creditedItems.includes(href)) continue;
          creditedItems.push(href);
          if (creditedItems.length >= 2) break;
        }
      }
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
    const linked = (await Promise.all([...new Set([...creditedItems, ...namedProjects, gallery].filter(Boolean))].slice(0, 3)
      .map(async page => {
        const records = await this.readOriginals(page, subject, false).catch(() => []);
        return records.map(record => {
          const header = visualKey(record.sourceTitle || '');
          const galleryIdentity = [subject, ...aliases].map(visualKey).some(name => name.length > 6 && contains(header, name));
          const look = normalized(record.title).match(/\b(?:look|saida|look de passarela)\s*(\d{1,3})(?: |$)/)?.[1];
          if (!namedProjects.includes(page) || !look || !galleryIdentity || record.pageContextOnly || !record.sourceTitle) return record;
          return { ...record, visualType: 'fashion' as const, documentedCollection: record.source, catalogueItem: 'look-' + look,
            description: [record.description, 'Look ' + look + ' in ' + record.sourceTitle].filter(Boolean).join(' · ').slice(0, 1500) };
        });
      }))).flat();
    const collectionItems: PhotoCandidate[] = [];
    for (let index = 0; index < collection.length; index += 3) {
      const part = await Promise.all(collection.slice(index, index + 3).map(async item => {
        const records = await this.readOriginals(item.url, subject, false).catch(() => []);
        return records.filter(record => rijksHost(new URL(record.source)) && record.rights.kind === 'item-record').map(record => ({
          ...record, catalogueItem: item.number, documentedCollection: source,
          description: [record.description, 'Inventory ' + item.number + ' belongs to ' + collectionTitle + '.'].filter(Boolean).join(' · ').slice(-1500),
        }));
      }));
      collectionItems.push(...part.flat());
    }
    const combined = [...manifests.flatMap(response => response.status === 'fulfilled' ? response.value : []), ...collectionItems, ...linked, ...photos];
    const byImage = new Map<string, PhotoCandidate>();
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
    if (valid && shareAlikeVersion(asset.rights.license) && !instagramPlatformGrant(request.grant)) {
      throw new AppError(422, 'permission_platform', 'For this ShareAlike image, the separate grant must cover Instagram’s transferable and sublicensable platform license.');
    }
    if (!valid) throw new AppError(422, 'permission_scope', 'The linked source must identify the original image and state who permits commercial social use, edits and distribution.');
    return {
      ...asset, creator: asset.creator || request.holder,
      rights: itemRights(reply.url, 'Documented social reuse', request.grant, asset.rights.flags, 'permission'),
    };
  }
}
