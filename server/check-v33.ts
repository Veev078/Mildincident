import { load } from 'cheerio';
import type { Configuration } from './config.ts';
import type { Store } from './db.ts';
import { AppError } from './errors.ts';
import { LiveEditorial } from './providers/editorial.ts';
import type { UsageLedger } from './usage-ledger.ts';

const documentary = [
  'https://remezcla.com/features/film/come-to-brasil-meme-documentary-lina-abascal/',
  'https://discordiacine.com/',
  'https://billboard.com.br/come-to-brasil-documentario-celebra-fandom-br/',
];
const documentation = {
  'brave-images': 'https://api-dashboard.search.brave.com/documentation/services/image-search',
  'brave-plans': 'https://brave.com/search/api/',
  'brave-terms': 'https://brave.com/search/api/terms-of-service/',
  'serpapi-images': 'https://serpapi.com/google-images-api',
  'serpapi-plans': 'https://serpapi.com/pricing',
  'serpapi-terms': 'https://serpapi.com/terms',
  'serpapi-lens': 'https://serpapi.com/google-lens-api',
  'openverse-docs': 'https://docs.openverse.org/api/',
  'openverse-api': 'https://api.openverse.org/v1/',
};

export async function probeVisualResearch(config: Configuration, store: Store, ledger: UsageLedger, log: (event: Record<string, unknown>) => void) {
  const { sources } = new LiveEditorial(config);
  const failure = (error: unknown) => error instanceof AppError ? error.code : 'unexpected';
  await ledger.run({ operation: 'verification' }, async () => {
    log({ stage: 'v33_configuration', brave: Boolean(process.env.BRAVE_SEARCH_API_KEY), serpapi: Boolean(process.env.SERPAPI_API_KEY) });
    const row = store.db.prepare(`SELECT id, brand_id FROM stories WHERE brand_id='mildincident-brasil' AND
      (json_extract(idea, '$.subject') LIKE '%Come to Brasil%' OR json_extract(idea, '$.title') LIKE '%meme%documentary%Rio%')
      ORDER BY updated_at DESC LIMIT 1`).get();
    if (typeof row?.id === 'string' && typeof row.brand_id === 'string') {
      const story = store.get(row.brand_id, row.id);
      const progress = store.photoResearch(story.id);
      const assets = store.assetList(story.id).slice(0, 12).map(({ source, title, creator, date, description, relevance, matchNote, width, height, pageContextOnly }) =>
        ({ source, title, creator, date, description: description.slice(0, 230), relevance, matchNote, width, height, pageContextOnly }));
      log({ stage: 'v33_founder_baseline', title: story.idea.title, subject: story.idea.subject, aliases: story.idea.aliases,
        kind: story.idea.kind, date: story.idea.date, context: story.idea.context, sources: story.idea.sources.map(item => item.url),
        leads: story.idea.visuals.leads.map(item => item.url), queries: progress?.feedback?.queries, stages: progress?.feedback?.stages, assets });
    }
    for (const [name, url] of [...Object.entries(documentation), ...documentary.map((url, index) => ['documentary-' + index, url])]) {
      try {
        const response = await sources.http.get(url, 4_000_000, 'text/html,application/json');
        const $ = load(response.bytes.toString('utf8'));
        $('script,style,svg,header,footer,nav').remove();
        const signals = (name.startsWith('documentary') ? $("h1,h2,figcaption,[class*='caption'],[class*='credit']") : $('h1,h2,h3,p,li,tr,pre'))
          .toArray().map(node => $(node).text().replace(/\s+/g, ' ').trim()).filter(value =>
            /\$[0-9]|credits?|quota|250 searches|1,?000|store|storing|storage|cache|persist|original(_width|_height)?|thumbnail|images_results|api key|authorization|subscription|per month|limit|terms|copyright|courtesy|Abascal|Come to Brasil|Discordia/i.test(value));
        const samples = [...new Set(signals)].slice(0, 26).map(text => text.slice(0, 470));
        const page = { stage: 'v33_research', name, url: response.url, bytes: response.bytes.length, heading: $('title').text().slice(0, 180), samples };
        if (!name.startsWith('documentary')) { log(page); continue; }
        const images = $('article img, main img, img[alt*="Brasil" i]').slice(0, 25).toArray().map(node => {
          const image = $(node);
          const parent = image.closest('figure').length ? image.closest('figure') : image.parent().parent();
          return { src: (image.attr('data-src') || image.attr('src'))?.slice(0, 350), alt: image.attr('alt')?.slice(0, 150),
            classes: parent.attr('class'), nearby: parent.text().replace(/\s+/g, ' ').trim().slice(0, 320) };
        });
        const records = await sources.originals(url, 'Come to Brasil').catch(() => []);
        const links = $('main a[href], article a[href]').slice(0, 140).toArray().map(node => ({ url: $(node).attr('href'), name: $(node).text().trim() }))
          .filter(item => /Lina Abascal|Discordia|press kit|Come to Brasil|galeria|Instagram|Vimeo/i.test((item.url || '') + ' ' + item.name)).slice(0, 12);
        log({ ...page, images, links, records: records.slice(0, 15).map(item => ({ title: item.title, desc: item.description.slice(0, 200), creator: item.creator,
          url: item.imageUrl, date: item.date, pageOnly: item.pageContextOnly })) });
      } catch (error) { log({ stage: 'v33_research', name, url, code: failure(error) }); }
    }
  }, { maxRequests: 0, onComplete: cost => log({ ...cost, stage: 'v33_research_cost' }) });
}
