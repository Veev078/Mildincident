import { z } from 'zod';
import registry from '../config/discovery-sources.json' with { type: 'json' };
import { editorialEras, editorialPillars, httpsUrl, languageSchema, type DiscoveryHistory, type Preset } from '../shared/domain.ts';

const pathway = z.enum(['story-first', 'image-first', 'creator-first', 'collection-first', 'specialist-archive']);
const entry = z.object({
  id: z.string(), name: z.string(), host: z.string(), url: httpsUrl,
  pathway, territories: z.array(z.enum(editorialPillars)).min(1), eras: z.array(z.enum(editorialEras)).min(1),
  languages: z.array(languageSchema).min(1), regions: z.array(z.string()),
  retrieval: z.enum(['public-articles', 'public-catalogue', 'public-channels']), access: z.enum(['readable', 'mixed', 'index-only']),
  accessGuide: httpsUrl.optional(), visuals: z.string(), reuse: z.enum(['item-terms', 'original-holder', 'permission-needed']),
}).strict();
type Source = z.infer<typeof entry>;
type Path = Exclude<Source['pathway'], 'specialist-archive'>;
type PathOptions = { limit: number; pathways?: readonly Path[]; pillars?: string[]; exclude?: ReadonlySet<string> };

export const sourceRegistry = z.array(entry).parse(registry);
const sourceHost = (host: string) => host.toLowerCase().replace(/^www\./, '');
const matchesHost = (host: string, source: string) => host === source || host.endsWith('.' + source) || source.endsWith('.' + host);
const words = (value: string) => value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
const passage = (source: Source): Path => source.pathway === 'specialist-archive' ? 'collection-first' : source.pathway;

const beatWords: Record<Source['territories'][number], RegExp> = {
  music: /\b(music\w*|sonor\w*|concert\w*|sound\w*|recording\w*)\b/,
  design: /\b(design\w*|craft\w*|diseno|arquitetur\w*|architecture|material\w*|production)\b/,
  'street-culture': /\b(street|subcultur\w*|rua|bairro|urban\w*|calle|scene\w*|cena\w*)\b/,
  fashion: /\b(fashion|moda|style|estilo|vestuario|vetement\w*|roupa\w*)\b/,
  photography: /\b(photograph\w*|fotograf\w*)\b/,
  art: /\b(art|arts|arte|artist\w*|exhibition\w*)\b/,
  film: /\b(cinem\w*|film\w*|pelicula\w*|projection|theater\w*)\b/,
  'digital-life': /\b(games?|online|web|digital|internet|jogos?|consol\w*|fans?)\b/,
  'everyday-life': /\b(everyday|cotidian\w*|ritual\w*|food|comida|neighborhood\w*|domestic|ordinary)\b/,
  sport: /\b(sport\w*|esport\w*|deport\w*|futebol|football|sporting|torcid\w*)\b/,
  technology: /\b(technolog\w*|tecnolog\w*|prototype\w*|invent\w*|equipment)\b/,
  performance: /\b(performance|performing|nightlife|dance\w*|danca\w*|teatro|theatre\w*|palco)\b/,
};

export function discoverySources(preset: Preset, history: DiscoveryHistory[] = [], direction = '', options: PathOptions = { limit: 12 }) {
  const languages = preset.researchLanguages.length ? preset.researchLanguages : ['en'];
  const region = words(preset.geography + ' ' + direction);
  const places = [
    [/\b(brasi[ll]|brasileir\w*|sao paulo|recife|salvador|rio de janeiro)\b/, ['brazil', 'latin-america']],
    [/\b(mexico|latin\w* america\w*|america latina|colombia|argentina|chile|peru)\b/, ['latin-america']],
    [/\b(france|franca|paris)\b/, ['france']],
  ] as const;
  const regions = new Set<string>(places.flatMap(([pattern, matches]) => pattern.test(region) ? matches : []));
  const focus = words(direction || [preset.niche, ...preset.topics].join(' '));
  const period = words(preset.era + ' ' + direction);
  const era = /\b(histor\w*|1[0-9]{3}s|pre web|pre internet)\b/.test(period) ? 'historical' :
    /\b(present|contempor\w*|modern)\b/.test(period) ? 'contemporary' : undefined;
  const recent = history.slice(0, 18).flatMap(item => item.source ? [sourceHost(item.source)] : []);
  const consumed = new Set(options.exclude);
  const pool = sourceRegistry.filter(source => !consumed.has(source.id) &&
    (options.pathways?.includes(passage(source)) ?? true) &&
    (!options.pillars?.length || source.territories.some(territory => options.pillars?.includes(territory))));
  const queue = pool.map((source, index) => {
    const language = source.languages.includes(languages[0] as Source['languages'][number]) ? 5 :
      source.languages.some(language => languages.includes(language)) ? 2 : 0;
    const scope = source.regions.some(region => regions.has(region)) ? 6 : 0;
    const territory = source.territories.filter(beat => beatWords[beat].test(focus)).length;
    const repeat = recent.filter(host => matchesHost(host, source.host)).length;
    const access = source.access === 'readable' ? 2 : source.access === 'mixed' ? 1 : 0;
    const score = language + scope + territory * 2 + access + (era && source.eras.includes(era) ? 4 : 0) - repeat * 7;
    return { source, index: (index + pool.length - history.length % pool.length) % pool.length, score };
  });
  const chosen: Source[] = [];
  const pathways = new Map<Path, number>();
  while (queue.length && chosen.length < options.limit) {
    const rank = (candidate: typeof queue[number]) => candidate.score - 2 * (pathways.get(passage(candidate.source)) || 0);
    queue.sort((a, b) => rank(b) - rank(a) || a.index - b.index);
    const [{ source }] = queue.splice(0, 1);
    const path = passage(source);
    pathways.set(path, (pathways.get(path) || 0) + 1);
    chosen.push(source);
  }
  return chosen;
}

export function sourcePathways(leads: Array<{ source: string; visualSource: string | null; pathway: Path }>) {
  const stats = new Map<string, { path: string; leads: number; imageLeads: number; registered: number }>();
  for (const lead of leads) {
    const record = stats.get(lead.pathway) || { path: lead.pathway, leads: 0, imageLeads: 0, registered: 0 };
    record.leads++;
    if (lead.visualSource) record.imageLeads++;
    const host = sourceHost(new URL(lead.source).hostname);
    if (sourceRegistry.some(source => matchesHost(host, source.host))) record.registered++;
    stats.set(lead.pathway, record);
  }
  return [...stats.values()];
}
