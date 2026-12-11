import { load } from 'cheerio';
import type { Configuration } from './config.ts';
import type { Store } from './db.ts';
import { AppError } from './errors.ts';
import { LiveEditorial } from './providers/editorial.ts';
import { normalized } from './providers/sources.ts';
import type { UsageLedger } from './usage-ledger.ts';

export const visualRegressionCases = [
  { name: 'passinho', identity: 'passinho no metro', pages: [
    'https://www.nowness.com/films/passinho-rio-jonangelo-molinari-luiza-herdy-matheus-dafi/',
    'https://trippin.world/feature/filmmaker-matheus-dafi-on-capturing-brazil-s-passinho-dancers',
  ] },
  { name: 'copo', identity: 'copo americano', pages: [
    'https://commons.wikimedia.org/wiki/Category:Copo_americano',
    'https://commons.wikimedia.org/wiki/File:Copo_Americano.jpg',
    'https://commons.wikimedia.org/wiki/File:Costela_na_Brigadeiro,_copo_americano_na_mesa_(4875979160).jpg',
    'https://nadir.com.br/o-copo-oficial-do-brasileiro/',
  ] },
] as const;

export function visualRegressionStory(store: Store, identity: string) {
  return store.list('mildincident-brasil').find(({ idea }) => [idea.title, idea.subject, ...idea.aliases].some(value => normalized(value).includes(identity)))
    ?? store.list('mildincident').find(({ idea }) => [idea.title, idea.subject, ...idea.aliases].some(value => normalized(value).includes(identity)));
}

const publicPath = (address: string | undefined, base?: string) => {
  if (!address) return undefined;
  try {
    const url = new URL(address, base);
    return url.protocol === 'https:' ? url.origin + url.pathname : undefined;
  } catch { return undefined; }
};

type Log = (entry: Record<string, unknown>) => void;
const failure = (error: unknown) => error instanceof AppError ? error.code : 'source_unavailable';

export async function probeVisualRegression(config: Configuration, store: Store, ledger: UsageLedger, log: Log, shutdown?: AbortSignal) {
  const { sources } = new LiveEditorial(config);
  await ledger.run({ operation: 'verification' }, async () => {
    for (const item of visualRegressionCases) {
      if (shutdown?.aborted) return;
      const story = visualRegressionStory(store, item.identity);
      if (story) {
        const info = store.photoResearch(story.id)?.feedback;
        const { subject, kind, date, place, aliases, visuals, commission } = story.idea;
        log({ stage: 'visual_regression_baseline', case: item.name, subject, kind, date, place, aliases, items: commission?.items,
          cover: commission?.cover, leads: visuals.leads.map(lead => publicPath(lead.url)), indexes: info?.indexes, stages: info?.stages,
          assets: store.assetList(story.id).slice(0, 19).map(asset => ({ title: asset.title, source: publicPath(asset.source),
            image: publicPath(asset.imageUrl || ''), relation: asset.relevance, reason: asset.matchNote.slice(0, 320), type: asset.visualType,
            size: asset.originalSize || [asset.width, asset.height], creator: asset.creator, license: asset.rights.license })) });
      } else log({ stage: 'visual_regression_baseline', case: item.name, found: false });
      for (const url of item.pages) {
        if (shutdown?.aborted) return;
        try {
          const response = await sources.http.get(url, 3_200_000, 'text/html');
          const html = response.bytes.toString('utf8');
          const $ = load(html);
          const records = await sources.originals(url, story?.idea.subject || item.identity, true).catch(() => []);
          const images = $('main img, article img, video[poster], [data-image], [data-poster]').slice(0, 32).toArray().flatMap(node => {
            const image = $(node);
            const file = publicPath(image.attr('data-full') || image.attr('data-src') || image.attr('src') || image.attr('poster') ||
              image.attr('data-image') || image.attr('data-poster'), response.url);
            return file ? [{ file, alt: image.attr('alt'), size: image.attr('sizes'), scoped: image.closest('figure,article').attr('class') }] : [];
          });
          const metadata = $('meta[property*="image"],meta[property*="video"],script[type="application/ld+json"],#__NEXT_DATA__,[data-cms]').slice(0, 14)
            .toArray().map(node => ({ field: $(node).attr('property') || $(node).attr('id') || 'structured', value: publicPath($(node).attr('content'), response.url),
              signals: [...new Set($(node).text().match(/thumbnailUrl|ImageObject|VideoObject|poster|assetId|imageUrl|creditText|director|originalUrl/gi) || [])] }));
          log({ stage: 'visual_regression_source', case: item.name, url: publicPath(response.url), title: $('h1').first().text().trim() || $('title').text().trim(),
            images: images.slice(0, 10), metadata, frames: records.slice(0, 12).map(record => ({ title: record.title, credit: record.creator,
              role: record.creditRole, file: publicPath(record.imageUrl || ''), alternatives: record.alternateFiles?.map(url => publicPath(url)),
              size: record.sourceSize, type: record.visualType, license: record.rights.license, contextOnly: record.pageContextOnly })) });
        } catch (error) { log({ stage: 'visual_regression_source', case: item.name, url, code: failure(error) }); }
      }
    }
    await probeVisualLicensePolicies(config, log, shutdown);
  }, { maxRequests: 0, onComplete: cost => log({ ...cost, stage: 'visual_regression_probe_cost' }) });
}


export async function probeVisualLicensePolicies(config: Configuration, log: Log, shutdown?: AbortSignal, platformOnly = false) {
  const { sources } = new LiveEditorial(config);
  const official = [
    ['sharealike', 'https://creativecommons.org/licenses/by-sa/4.0/legalcode.en', /technical modifications|ShareAlike|Effective Technological Measures|sublicensable|adapted material/i],
    ['instagram', 'https://www.instagram.com/legal/terms/', /sub.licensable|sublicensable|grant us|content you share|licenses you grant|intellectual property/i],
    ['instagram', 'https://help.instagram.com/581066165581870', /sub.licensable|sublicensable|grant us|content you share|licenses you grant|intellectual property/i],
  ] as const;
  for (const [policy, url, patterns] of official) {
    if (shutdown?.aborted) return;
    if (platformOnly && policy !== 'instagram') continue;
    try {
      const response = await sources.http.get(url, 3_500_000, 'text/html');
      const $ = load(response.bytes.toString('utf8'));
      const passages = $('main p, li, article p, div').slice(0, 5000).toArray().map(node => $(node).text().replace(/\s+/g, ' ').trim())
        .filter(line => line.length >= 65 && line.length <= 950 && patterns.test(line));
      log({ stage: 'visual_regression_policy', policy, url: publicPath(response.url), title: $('title').text(), passages: [...new Set(passages)].slice(0, 16) });
      if (policy === 'instagram' && passages.some(line => /sublicensable/i.test(line))) return;
    } catch (error) { log({ stage: 'visual_regression_policy', policy, url, code: failure(error) }); }
  }
}
