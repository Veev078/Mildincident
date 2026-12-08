import { load } from 'cheerio';
import type { Configuration } from './config.ts';
import type { Store } from './db.ts';
import { LiveEditorial } from './providers/editorial.ts';
import { AppError } from './errors.ts';
import type { UsageLedger } from './usage-ledger.ts';

export const founderCases = [
  { subject: '%collection of various clothing styles%', name: 'costume-book', sources: [
    'https://publicdomainreview.org/collection/recueil-de-la-diversite-des-habits/',
    'https://www.rijksmuseum.nl/en/collection/object/Recueil-de-la-diversite-des-habits-A-Collection-of-the-Various-Styles-of-Clothing%E2%80%9334830d18bdc5bc5fbabdb396f7fffdc2',
  ] },
  { subject: 'apartamento fidalga', name: 'fidalga', sources: [
    'https://www.archdaily.com.br/br/1035060/apartamento-fidalga-gurgel-dalfonso-arquitetura',
  ] },
  { subject: '%lenna%', name: 'lenna', sources: [] },
] as const;

export function founderStory(store: Store, subject: string) {
  const row = store.db.prepare("SELECT id, brand_id FROM stories WHERE json_extract(idea, '$.subject') LIKE ? ORDER BY created_at LIMIT 1").get(subject);
  return typeof row?.brand_id === 'string' && typeof row.id === 'string' ? store.get(row.brand_id, row.id) : undefined;
}

export async function probeV32Sources(config: Configuration, store: Store, ledger: UsageLedger, log: (event: Record<string, unknown>) => void) {
  const { sources } = new LiveEditorial(config);
  await ledger.run({ operation: 'verification' }, async () => {
    for (const item of founderCases) {
      const story = founderStory(store, item.subject);
      log({ stage: 'v32_founder_record', case: item.name, found: Boolean(story), subject: story?.idea.subject,
        aliases: story?.idea.aliases, kind: story?.idea.kind, date: story?.idea.date,
        prior: story && { photoRun: store.photoResearch(story.id)?.feedback?.stages, assets: store.assetList(story.id).length } });
      const urls = item.sources.length ? item.sources : story?.idea.sources.slice(0, 2).map(source => source.url) || [];
      for (const url of urls) {
        try {
          const page = await sources.http.get(url, 4_000_000, 'text/html');
          const $ = load(page.bytes.toString('utf8'));
          const attrs = $('img').slice(0, 10).map((_index, node) => Object.keys(node.attribs).join(' ')).get();
          const pictures = $('img').slice(0, 12).map((_index, node) => {
            const image = $(node);
            return { src: image.attr('src')?.slice(0, 350), data: image.attr('data-src')?.slice(0, 350), full: (image.attr('data-original') || image.attr('data-full'))?.slice(0, 350),
              srcset: image.attr('srcset')?.slice(0, 350), alt: image.attr('alt')?.slice(0, 140) };
          }).get();
          const links = $('a[href]').toArray().map(node => $(node).attr('href') || '').filter(href =>
            /(?:id\.rijksmuseum|data\.rijksmuseum|\/collection\/object\/|iiif|manifest|gallery|galeria|Faiani|adsttc)/i.test(href));
          const meta = $('script[type="application/ld+json"]').slice(0, 4).map((_index, node) => $(node).text().slice(0, 500)).get();
          const records = await sources.originals(url, story?.idea.subject || item.name).catch(() => []);
          log({ stage: 'v32_source_probe', case: item.name, url: page.url, bytes: page.bytes.length, headline: $('h1').first().text().trim().slice(0, 160),
            attrs, pictures, links: [...new Set(links)].slice(0, 12), meta,
            headings: $('h2,h3').slice(0, 15).map((_index, node) => $(node).text().trim().slice(0, 85)).get(),
            records: records.slice(0, 8).map(record => ({ title: record.title, image: record.imageUrl, creator: record.creator,
              source: record.source, size: record.sourceSize, license: record.rights.license })) });
        } catch (error) { log({ stage: 'v32_source_probe', case: item.name, url, code: error instanceof AppError ? error.code : 'source_unavailable' }); }
      }
    }
  }, { maxRequests: 0, onComplete: cost => log({ ...cost, stage: 'v32_probe_usage' }) });
}
