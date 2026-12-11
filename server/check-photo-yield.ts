import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { emptyCreative, ideaSchema, type Idea, type Story } from '../shared/domain.ts';
import type { OperationCost } from '../shared/api-usage.ts';
import { configuration, startingPresets } from './config.ts';
import { Store, type AssetWrite } from './db.ts';
import { AppError } from './errors.ts';
import { editorialResolution, imageWork, inspectImage, thumbnail } from './images.ts';
import { LiveEditorial } from './providers/editorial.ts';
import { PHOTO_BYTES_MAX, publicUrl } from './providers/http.ts';
import { dedicatedImageSearch, reserveImageSearch } from './providers/image-search.ts';
import { identify, originalPageKey, preserveArtworkRights, stripCandidateHints } from './providers/sources.ts';
import type { PhotoTrace } from './providers/types.ts';
import { canPreview, imageRights } from './rights.ts';
import { UsageLedger } from './usage-ledger.ts';

const url = z.string().refine(value => {
  try { publicUrl(value); return true; } catch { return false; }
}, 'Enter a public HTTPS URL');
const deck = z.array(z.object({
  label: z.string().min(1), publication: z.string(), preset: z.string().optional(), storyId: z.string().optional(),
  // A public reconstruction allows testing an existing subject without a founder database copy.
  idea: ideaSchema.extend({ date: z.string().max(100), place: z.string().max(140), sources: z.array(ideaSchema.shape.sources.element).max(6) }),
  references: z.array(z.object({ source: url, file: url.optional(), label: z.string().optional() })).max(4),
})).min(1).max(10);
type Case = z.infer<typeof deck>[number];
type Trace = Parameters<PhotoTrace>[0];
type Entry = Awaited<ReturnType<typeof describe>>;

const errorCode = (error: unknown) => error instanceof AppError ? error.code : 'request-or-decode-failed';
const escape = (value: string) => value.replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!);
const same = (a?: string | null, b?: string | null) => {
  try { return Boolean(a && b && originalPageKey(a) === originalPageKey(b)); } catch { return false; }
};

function caseStory(sample: Case, store: Store): { story: Story; input: 'stored-story' | 'public-reconstruction' } {
  if (sample.storyId) {
    try { return { story: store.get(sample.publication, sample.storyId), input: 'stored-story' }; }
    catch (error) { if (!(error instanceof AppError) || error.code !== 'story_missing') throw error; }
  }
  const choices = startingPresets(sample.publication);
  const preset = choices.find(entry => entry.id === sample.preset) || choices[0];
  return { input: 'public-reconstruction', story: { id: 'photo-benchmark', brandId: sample.publication, presetId: preset.id, preset,
    direction: '', status: 'approved', idea: sample.idea, caption: '', creative: emptyCreative(), media: { frame: 'portrait', slides: [] },
    revision: 1, createdAt: '', updatedAt: '' } };
}

async function describe(asset: AssetWrite) {
  const photo = asset.evidence;
  const rights = imageRights(photo, Boolean(asset.bytes));
  const permitted = rights.status === 'ready' || canPreview(photo);
  const preview = permitted ? asset.preview || (asset.bytes && await imageWork.run('research', () => thumbnail(asset.bytes!))) : null;
  return { source: photo.source, file: photo.imageUrl, title: photo.title, creator: photo.creator, dimensions: photo.originalSize,
    license: photo.rights.license, evidence: photo.rights.statement, relevance: photo.relevance, verifiedByVision: photo.vision,
    state: photo.fileState, matchNote: photo.matchNote, visualScore: photo.visualScore, rights, checksum: asset.checksum,
    preview: preview?.toString('base64') };
}

async function inspectReference(reference: Case['references'][number], idea: Idea, editorial: LiveEditorial) {
  try {
    const originals = await editorial.sources.originals(reference.source, idea.subject, false, idea.aliases);
    const records = originals.filter(record => record.imageUrl && (!reference.file || same(record.imageUrl, reference.file) ||
      record.alternateFiles?.some(file => same(file, reference.file))));
    if (!records.length) return { ...reference, outcome: 'source-returned-no-identified-original', images: [] };
    const images = [];
    for (const record of records.slice(0, 2)) {
      const { subject, ...match } = identify(idea, record);
      const candidate = stripCandidateHints({ ...record, ...preserveArtworkRights(subject, record), ...match });
      const file = reference.file || record.imageUrl!;
      try {
        const asset = await imageWork.run('research', async () => {
          const reply = await editorial.sources.http.get(file, PHOTO_BYTES_MAX, 'image/jpeg,image/png,image/webp,image/gif');
          return inspectImage(reply.bytes, { ...candidate, imageUrl: reply.url }, true);
        });
        asset.evidence.fileState = ['exact', 'contextual'].includes(match.relevance)
          ? editorialResolution(asset.width, asset.height) ? 'verified' : 'small' : 'unverified';
        images.push({ file, outcome: 'decoded-from-original-source', image: await describe(asset) });
      } catch (error) { images.push({ file, outcome: errorCode(error), image: undefined }); }
    }
    return { ...reference, outcome: 'item-records-retrieved', images };
  } catch (error) { return { ...reference, outcome: errorCode(error), images: [] }; }
}

function compare(file: string, source: string, checksum: string | null | undefined, entries: Entry[], trace: Trace[]) {
  const presented = entries.find(item => same(item.file, file) || Boolean(checksum && item.checksum === checksum));
  if (presented?.rights.status === 'ready') return { outcome: 'ready', evidence: presented.rights.reason };
  const events = trace.filter(event => same(event.file, file) || !event.file && same(event.source, source));
  const downloaded = events.find(event => event.stage === 'download' && ['decoded', 'undersized'].includes(event.outcome));
  if (downloaded && presented) return { outcome: presented.rights.status, evidence: presented.rights.reason };
  for (const stage of ['vision', 'download', 'queue', 'record', 'catalogue', 'page', 'index', 'search']) {
    const event = events.findLast(entry => entry.stage === stage);
    if (event) return { outcome: stage + '/' + event.outcome, evidence: event.detail || '' };
  }
  return { outcome: 'no-matching-trace', evidence: 'No known original or its item page was recorded. Provider availability and query traces are listed separately.' };
}

const card = (entry: Entry, lane: string) => `<figure><img alt="${escape(entry.title)}" src="data:image/jpeg;base64,${entry.preview}">` +
  `<figcaption><strong>${escape(entry.title)}</strong><small>${escape(lane)} · ${escape(entry.rights.label)}` +
  `${entry.dimensions ? ' · ' + entry.dimensions.width + ' × ' + entry.dimensions.height : ''}</small>` +
  `<p>${escape(entry.creator || 'See original credit')}</p><a href="${escape(publicUrl(entry.source).href)}">Original source</a>` +
  `${entry.license.startsWith('https://') ? ' · <a href="' + escape(entry.license) + '">License</a>' : ''}</figcaption></figure>`;

const { values, positionals } = parseArgs({ allowPositionals: true, options: {
  output: { type: 'string', default: '.local/photo-yield' }, case: { type: 'string', multiple: true },
  'live-ai': { type: 'boolean' }, 'configured-index': { type: 'boolean' },
} });
if (positionals.length !== 1) throw new Error('Usage: npm run check:photos -- path/to/private-deck.json [--output=path] [--case="label"] [--live-ai] [--configured-index]');
const cases = deck.parse(JSON.parse(await readFile(positionals[0], 'utf8'))).filter(sample => !values.case || values.case.includes(sample.label));
if (!cases.length) throw new Error('No matching cases.');
const config = configuration();
const index = values['configured-index'] ? config.imageSearch : undefined;
if ((values['live-ai'] && !config.openaiKey) || (values['configured-index'] && !index)) throw new Error('The selected provider is unconfigured.');
const dbPath = process.env.MI_DB_PATH;
if (dbPath && !existsSync(dbPath) || (values['live-ai'] || index) && !dbPath) {
  throw new Error('Set MI_DB_PATH to an existing authorized workspace to enforce its stored limits.');
}
const store = new Store(dbPath || ':memory:', false, config.brands);
const ledger = new UsageLedger(store);
let indexRequests = 0;
const dedicated = index && dedicatedImageSearch(index, () => {
  if (indexRequests >= 2) throw new AppError(429, 'photo_benchmark_limit', 'The benchmark reached its two-request image search allowance.');
  reserveImageSearch(store, index);
  indexRequests++;
});
const production = new LiveEditorial({ ...config, openaiKey: values['live-ai'] ? config.openaiKey : undefined }, dedicated);
if (!values['live-ai']) production.model.searchPaused = () => true;
const controls = new LiveEditorial({ ...config, openaiKey: undefined });
let controlFailures: string[] = [];
let controlResponses = 0;
const requestControl = controls.sources.http.get.bind(controls.sources.http);
controls.sources.http.get = async (...args) => {
  try {
    const response = await requestControl(...args);
    controlResponses++;
    return response;
  } catch (error) {
    controlFailures.push(errorCode(error));
    throw error;
  }
};
const reports: Record<string, unknown>[] = [];
const sections: string[] = [];
let usage: OperationCost | undefined;
try {
  await ledger.run({ operation: 'verification' }, async () => {
    for (const sample of cases) {
      const { story, input } = caseStory(sample, store);
      const trace: Trace[] = [];
      const entries: Entry[] = [];
      let feedback;
      let failure;
      try {
        const run = await production.photos(story, '', undefined, { trace: event => trace.push(event) });
        feedback = run.feedback;
        for (const asset of run.assets) entries.push(await describe(asset));
      } catch (error) { failure = errorCode(error); }
      const references = [];
      for (const reference of sample.references) {
        controlFailures = [];
        controlResponses = 0;
        const result = await inspectReference(reference, story.idea, controls);
        references.push({ ...result, accessFailures: [...new Set(controlFailures)],
          outcome: controlFailures.length && !controlResponses ? 'source-access-blocked' : result.outcome,
          itemPageComparison: compare(reference.file || '', reference.source, undefined, entries, trace),
          images: result.images.map(item => ({ ...item, comparison: compare(item.file, item.image?.source || reference.source,
            item.image?.checksum, entries, trace) })) });
      }
      const engineCards = entries.filter(entry => entry.preview).map(entry => card(entry, 'Engine'));
      const controlCards = references.flatMap(ref => ref.images.flatMap(({ image }) => image?.preview ? [card(image, 'Known source · Metadata check')] : []));
      const links = references.map(ref => `<li><a href="${escape(ref.source)}">${escape(ref.label || new URL(ref.source).hostname)}</a>` +
        ` · ${escape(ref.outcome)}</li>`).join('');
      sections.push(`<section><h2>${escape(sample.label)}</h2><p>${engineCards.length} engine previews · ${controlCards.length} independent control previews</p>` +
        `<div class="grid">${engineCards.join('')}${controlCards.join('')}</div>${links ? '<ul>' + links + '</ul>' : ''}</section>`);
      const omitPreview = ({ preview: _preview, ...item }: Entry) => item;
      reports.push({ label: sample.label, input, subject: story.idea.subject, failure, feedback, trace,
        presented: { ready: entries.filter(entry => entry.rights.status === 'ready').length, previews: engineCards.length,
          uniqueVerifiedFiles: new Set(entries.filter(entry => entry.checksum && ['verified', 'small', 'native'].includes(entry.state || ''))
            .map(entry => entry.checksum)).size, confirmedWithoutClearance: entries.filter(entry => entry.rights.status !== 'ready' &&
            ['verified', 'small', 'native'].includes(entry.state || '')).length }, engine: entries.map(omitPreview),
        references: references.map(ref => ({ ...ref, images: ref.images.map(({ image, ...item }) => ({ ...item, image: image && omitPreview(image) })) })) });
    }
  }, { maxRequests: values['live-ai'] ? 16 : 0, maxUsd: 0.20, onComplete: cost => { usage = cost; } });
  const directory = values.output!;
  await mkdir(directory, { recursive: true, mode: 0o700 });
  let revision: string | undefined;
  try { revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { /* The standalone diagnostic also runs without Git. */ }
  await writeFile(join(directory, 'trace.json'), JSON.stringify({ revision, visionConfigured: production.vision, dedicated: dedicated?.name || null,
    indexRequests, usage, cases: reports }, null, 2) + '\n', { mode: 0o600 });
  await writeFile(join(directory, 'contact-sheet.html'), `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">` +
    `<title>Photo research contact sheet</title><style>body{margin:2rem auto;padding:0 1rem;max-width:72rem;background:#f6f3ed;color:#292620;font:16px/1.5 system-ui}` +
    `h1,h2{font-family:Georgia,serif}section{border-top:1px solid #bcb8ae;margin-top:1.5rem}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,15rem),1fr));gap:1rem}` +
    `figure{margin:0;background:white}img{width:100%;height:14rem;object-fit:contain;background:#e8e4dc}figcaption{padding:.8rem}small{display:block}a{color:#17524e}</style>` +
    `<main><h1>Photo research contact sheet</h1><p>Original images appear only when the app policy permits display. Known-source controls are fetched separately from discovery.</p>` + sections.join('') + '</main></html>', { mode: 0o600 });
  console.log(JSON.stringify({ cases: reports.length, vision: production.vision, indexRequests, usage, directory }));
} finally { store.db.close(); }
