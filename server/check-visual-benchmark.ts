import type { Idea } from '../shared/domain.ts';
import { monitorMemory } from './check-runtime.ts';
import { configuration, startingPresets, type Configuration } from './config.ts';
import { Store } from './db.ts';
import { AppError } from './errors.ts';
import { editorialResolution, imageWork, inspectImage } from './images.ts';
import { LiveEditorial } from './providers/editorial.ts';
import { PHOTO_BYTES_MAX } from './providers/http.ts';
import { dedicatedImageSearch, reserveImageSearch, type ImageSearchProvider } from './providers/image-search.ts';
import { identify, originalPageKey, preserveArtworkRights, rankImageResults, visualIdentity, type PhotoCandidate } from './providers/sources.ts';
import { imageRights } from './rights.ts';
import { UsageLedger } from './usage-ledger.ts';

type Case = { category: string; subject: string; kind: Idea['kind']; local?: true; aliases?: string[]; date?: string; place?: string; pages?: string[] };
export const visualBenchmark: Case[] = [
  { category: 'documentary', subject: 'Come to Brasil documentary', aliases: ['Come to Brasil'], kind: 'artwork', local: true, date: '2026', pages: [
    'https://remezcla.com/features/film/come-to-brasil-meme-documentary-lina-abascal/', 'https://discordiacine.com/',
    'https://billboard.com.br/come-to-brasil-documentario-celebra-fandom-br/',
  ] },
  { category: 'brazilian internet', subject: 'Gretchen in the Swish Swish lyric video', aliases: ['Swish Swish', 'Katy Perry Gretchen Swish Swish'],
    kind: 'artwork', local: true, date: '2017' },
  { category: 'installation', subject: 'The Weather Project by Olafur Eliasson', aliases: ['The Weather Project'], kind: 'artwork', date: '2003',
    place: 'Tate Modern, London', pages: ['https://olafureliasson.net/artwork/the-weather-project-2003/'] },
  { category: 'fashion', subject: 'Duran Lantink spring 2025 ready-to-wear collection', aliases: ['Duran Lantink spring 2025', 'Duran Lantink SS25'],
    kind: 'collection', date: '2024', place: 'Paris', pages: ['https://www.vogue.com/fashion-shows/spring-2025-ready-to-wear/duran-lantink'] },
  { category: 'illustrated collection', subject: 'François Desprez’s Collection of Various Clothing Styles',
    aliases: ['Recueil de la diversité des habits', 'Collection of Various Clothing Styles'], kind: 'collection', date: '1562',
    pages: ['https://publicdomainreview.org/collection/recueil-de-la-diversite-des-habits/'] },
  { category: 'forgotten technology', subject: 'Nokia 7600 fashion handset', aliases: ['Nokia 7600'], kind: 'object', date: '2003' },
  { category: 'street music', subject: 'Samba da Vela in Santo Amaro', aliases: ['Samba da Vela'], kind: 'place', local: true, place: 'Santo Amaro, São Paulo' },
  { category: 'brazilian everyday life', subject: 'Feira de São Cristóvão', aliases: ['Centro Luiz Gonzaga de Tradições Nordestinas'],
    kind: 'place', local: true, place: 'Rio de Janeiro' },
  { category: 'architecture', subject: 'Apartamento Fidalga', kind: 'place', local: true, place: 'São Paulo',
    pages: ['https://www.archdaily.com.br/br/1035060/apartamento-fidalga-gurgel-dalfonso-arquitetura'] },
  { category: 'football culture', subject: 'Democracia Corinthiana', kind: 'collection', local: true, date: '1982–1984', place: 'São Paulo' },
];

type Log = (entry: Record<string, unknown>) => void;
type Gallery = { candidates: PhotoCandidate[]; accessFailures: number; withoutOriginal: number };

export async function checkVisualBenchmark(config: Configuration, store: Store, ledger: UsageLedger, log: Log, shutdown?: AbortSignal,
  useConfiguredProvider = false, categories?: string[]) {
  let searchesReserved = 0;
  const indexConfig = useConfiguredProvider ? config.imageSearch : undefined;
  const dedicated = indexConfig && dedicatedImageSearch(indexConfig, () => {
    reserveImageSearch(store, indexConfig);
    searchesReserved++;
  });
  const { sources } = new LiveEditorial(config, dedicated);
  if (useConfiguredProvider) log({ stage: 'visual_index_configuration', configured: dedicated?.name || null });
  const monitor = monitorMemory();
  let items = 0;
  try {
    await ledger.run({ operation: 'verification' }, async () => {
      for (const sample of visualBenchmark) {
        if (shutdown?.aborted) break;
        if (categories && !categories.includes(sample.category)) continue;
        monitor.begin();
        const idea: Idea = { title: sample.subject, subject: sample.subject, kind: sample.kind, date: sample.date || '',
          place: sample.place || '', aliases: sample.aliases || [], angle: sample.subject, context: [], sources: [],
          visuals: { note: sample.subject, leads: [], strength: 'promising' } };
        const language = sample.local ? 'pt-BR' : 'en';
        const identity = sample.category === 'brazilian everyday life' ? sample.subject : visualIdentity(idea);
        const query = '"' + identity + '"';
        const transfers = new Map<string, { width: number; height: number; hash: string | null } | null>();
        const baseline = new Set<string>();
        const pageKey = (value: string) => originalPageKey(value);

        const collect = async (links: string[]): Promise<Gallery> => {
          const pages = await Promise.allSettled(links.slice(0, 3).map(page => sources.originals(page, idea.subject, true, [identity, ...idea.aliases])));
          return { candidates: pages.flatMap(page => page.status === 'fulfilled' ? page.value : []),
            accessFailures: pages.filter(page => page.status === 'rejected').length,
            withoutOriginal: pages.filter(page => page.status === 'fulfilled' && !page.value.length).length };
        };
        const measure = async (name: string, run: () => Promise<Gallery & Record<string, unknown>>) => {
          const start = performance.now();
          try {
            const { candidates, ...counts } = await run();
            const found = [...new Map(candidates.filter(item => item.imageUrl).map(item => [pageKey(item.imageUrl!), item])).values()];
            const relevant = found.flatMap(item => {
              const relation = identify(idea, item);
              return relation.relevance === 'exact' ? [{ ...item, ...preserveArtworkRights(relation.subject, item), ...relation }] : [];
            });
            const selected = relevant.sort((a, b) => Number(Boolean(b.sourceSize)) - Number(Boolean(a.sourceSize))).slice(0, 3);
            const checked = [];
            for (const item of selected) {
              const url = item.imageUrl!;
              const key = pageKey(url);
              if (!transfers.has(key) && transfers.size < 8) {
                const file = await imageWork.run('research', async () => {
                  for (const variant of [url, ...item.alternateFiles?.slice(0, 1) || []]) {
                    try {
                      const response = await sources.http.get(variant, PHOTO_BYTES_MAX, 'image/jpeg,image/png,image/webp,image/gif');
                      const decoded = await inspectImage(response.bytes, item, true);
                      const dimensions = decoded.evidence.originalSize || { width: decoded.width, height: decoded.height };
                      return { ...dimensions, hash: decoded.checksum };
                    } catch { /* A source-declared alternate may still be reachable. */ }
                  }
                  return null;
                }).catch(() => null);
                transfers.set(key, file);
              }
              checked.push({ item, file: transfers.get(key) });
            }
            const verified = checked.filter(row => row.file);
            const sufficient = verified.filter(({ file }) => editorialResolution(file!.width, file!.height));
            const reusable = sufficient.filter(({ item }) => imageRights(item, true).status === 'ready');
            const keyFor = ({ item, file }: typeof verified[number]) => file?.hash || pageKey(item.imageUrl!);
            const supplemental = name === sources.dedicated?.name;
            const additional = supplemental ? verified.filter(row => !baseline.has(keyFor(row))) : [];
            if (!supplemental && name !== 'known original sources') verified.forEach(row => baseline.add(keyFor(row)));
            log({ stage: 'v33_benchmark', category: sample.category, provider: name, query, ...counts, records: candidates.length,
              originalRecords: found.length, duplicateFiles: candidates.length - found.length,
              matchingMetadata: relevant.length, attemptedFiles: checked.length, retrieved: verified.length,
              duplicateDownloads: verified.length - new Set(verified.map(entry => entry.file?.hash)).size,
              publishSize: sufficient.length, documentedReuse: reusable.length, permissionUnresolved: sufficient.length - reusable.length,
              ...(supplemental ? { baselineOriginals: baseline.size, additionalOriginals: new Set(additional.map(keyFor)).size,
                additionalFullSize: new Set(additional.filter(row => sufficient.includes(row)).map(keyFor)).size,
                additionalReuse: new Set(additional.filter(row => reusable.includes(row)).map(keyFor)).size } : {}),
              origins: new Set(relevant.map(item => item.sourceName)).size, ms: Math.round(performance.now() - start),
              ...(!relevant.length && name === 'known original sources' && found.length ? { unmatched: found.slice(0, 4)
                .map(item => ({ title: item.title, pageTitle: item.sourceTitle, source: item.source })) } : {}),
              evidence: verified.map(({ item, file }) => ({ title: item.title, source: item.source, creator: item.creator,
                kind: item.visualType, width: file?.width, height: file?.height, license: item.rights.license || undefined })) });
          } catch (error) {
            log({ stage: 'v33_benchmark', category: sample.category, provider: name, query,
              code: error instanceof AppError ? error.code : 'source_unavailable', ms: Math.round(performance.now() - start) });
          }
        };

        const measureIndex = (index: ImageSearchProvider) =>

          measure(index.name, async () => {
            const searchStart = performance.now();
            const results = await index.search({ query, language });
            const searchMs = Math.round(performance.now() - searchStart);
            const { shortlist, secondary } = rankImageResults(results, identity, '', index.name === 'openverse');
            const links = [...shortlist.map(item => item.landing), ...secondary];
            return { ...await collect(links), results: results.length, matchingIndexPages: links.length,
              indexedOriginalHints: results.filter(item => item.file).length, searchMs,
              duplicatePages: results.length - new Set(results.map(item => pageKey(item.page))).size };
          });
        await measureIndex(sources.openverse);
        await measure('specialist catalogues', async () => {
          const preset = startingPresets(sample.local ? 'mildincident-brasil' : 'mildincident')[0];
          const links = await sources.searchArchive(idea, preset).catch(() => []);
          const gallery = await collect(links);
          const records = await sources.catalogueFrames(query);
          return { ...gallery, candidates: [...gallery.candidates, ...records], cataloguePages: links.length, commonRecords: records.length };
        });
        if (sources.dedicated) await measureIndex(sources.dedicated);
        if (sample.pages?.length) await measure('known original sources', async () => ({ ...await collect(sample.pages!), pages: sample.pages!.length }));
        items++;
      }
    }, { maxRequests: 0, onComplete: cost => log({ ...cost, stage: 'v33_benchmark_cost' }) });
    log({ stage: 'v33_benchmark_summary', subjects: items, dedicated: sources.dedicated?.name || null, searchesReserved, ...monitor.report() });
  } finally { monitor.stop(); }
}

if (import.meta.main) {
  const config = configuration();
  const dedicated = process.argv.includes('--configured-index');
  if (dedicated && (!config.imageSearch || !process.env.MI_DB_PATH)) {
    throw new Error('A configured image search and an explicit workspace database are required to use its persisted request limits.');
  }
  const store = new Store(dedicated ? config.databasePath : ':memory:', dedicated && config.fixture, config.brands);
  try { await checkVisualBenchmark(config, store, new UsageLedger(store), event => console.log(JSON.stringify(event)), undefined, dedicated); }
  finally { store.db.close(); }
}
