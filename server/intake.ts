import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { load } from 'cheerio';
import { z } from 'zod';
import { directionSchema, httpsUrl, ideaSchema, identifier, languageSchema, text, type Preset } from '../shared/domain.ts';
import { referenceDraftSchema, researchMaterial, type ReferenceDraft, type SourceDraft } from '../shared/intake.ts';
import { AppError } from './errors.ts';
import type { Store } from './db.ts';
import { imageUploadAdmission, imageWork, PHOTO_UPLOAD_MAX, readImageUpload, releaseImageUpload, visionImage } from './images.ts';
import type { LiveEditorial } from './providers/editorial.ts';
import { originalHost, publicUrl, type PublicHttp } from './providers/http.ts';
import type { StudioProduction } from './production.ts';
import { usageHeader, type UsageLedger } from './usage-ledger.ts';

const intakeInput = researchMaterial.extend({ presetId: identifier, language: languageSchema.optional() });
const imageTypes = ['image/jpeg', 'image/png', 'image/webp'];
const screenshotLimit = PHOTO_UPLOAD_MAX;
const upload = express.raw({ type: 'multipart/form-data', limit: screenshotLimit + 64 * 1024 });
const admitScreenshot = (req: Request, res: Response, next: NextFunction) =>
  req.is('multipart/form-data') ? imageUploadAdmission(req, res, next) : next();
const missingSource = () => new AppError(422, 'intake_unavailable',
  'The page could not be read. Add an excerpt or screenshot you have access to, or try another original source.');
const plain = (input: string | undefined) => (input || '').replace(/\s+/g, ' ').trim();
type IntakeInput = z.infer<typeof intakeInput>;
type IntakeProvider = {
  model: Pick<LiveEditorial['model'], 'draftSourcedStory' | 'findIntakeSources' | 'draftCreativeReference'>;
  sources: { http: Pick<PublicHttp, 'get'> };
};

function readLink(input: string) {
  if (!/^(?:https?:\/\/|www\.)\S+$/i.test(input)) return null;
  return publicUrl(input.startsWith('www.') ? 'https://' + input : input).href;
}

export function extractIntakePage(html: string, url: string) {
  const $ = load(html);
  const title = plain($('meta[property="og:title"]').attr('content') || $('h1').first().text() || $('title').first().text()).slice(0, 220);
  const description = plain($('meta[name="description"]').attr('content')).slice(0, 300);
  $('script,style,noscript,nav,footer,header,aside,[hidden],[aria-hidden=true]').remove();
  const scope = $('article').first().length ? $('article').first() : $('main').first().length ? $('main').first() : $('body');
  const paragraphs = scope.find('h1,h2,p,figcaption,blockquote,dt,dd').slice(0, 70).toArray()
    .map(node => plain($(node).text()).slice(0, 620)).filter(part => part.length >= 30);
  const readable = [...new Set(paragraphs)].join('\n').slice(0, 7500);
  const challenge = /^(?:access denied|sign in|log in|just a moment|verify (?:that )?you are human)(?:[.\s|!]|$)/i;
  if (readable.split(/\s+/).length < 22 || challenge.test(title)) return null;
  const links = scope.find('a[href]').slice(0, 75).toArray().flatMap(anchor => {
    try {
      const linked = publicUrl($(anchor).attr('href') || '', url).href;
      const label = plain($(anchor).text() || $(anchor).attr('title')).slice(0, 150);
      return linked !== url && label && originalHost(linked, title) ? [{ url: linked, label }] : [];
    } catch { return []; }
  }).slice(0, 18);
  if (scope.find('figure img,figure source').length && originalHost(url, title)) links.unshift({ url, label: 'Image on the original page' });
  return { url, title: title || new URL(url).hostname, excerpt: [title, description, readable].filter(Boolean).join('\n'), links };
}

async function intakePage(http: Pick<PublicHttp, 'get'>, source: string) {
  try {
    const reply = await http.get(source, 850_000, 'text/html,application/xhtml+xml');
    if (/text\/html|application\/xhtml\+xml/i.test(reply.contentType)) return extractIntakePage(reply.bytes.toString('utf8'), reply.url);
  } catch {}
  return null;
}

export async function sourcedDraft(live: IntakeProvider, input: IntakeInput, preset: Preset, jpeg?: Buffer): Promise<SourceDraft> {
  const source = readLink(input.input);
  let page = source && !input.excerpt && !jpeg ? await intakePage(live.sources.http, source) : null;
  const provided = Boolean(input.excerpt || jpeg);
  if (!source && !provided) {
    if (!input.input) throw new AppError(400, 'intake_empty', 'Add a link, a short description or research material.');
    const found = await live.model.findIntakeSources(input.input.slice(0, 500), preset.researchLanguages);
    for (const url of found) {
      page = await intakePage(live.sources.http, url);
      if (page) break;
    }
  }
  if (!page && !provided) throw missingSource();
  const proof = page?.excerpt || input.excerpt;
  const passages = [...new Set(proof.split(/\r?\n|(?<=[.!?])\s+/).map(value => plain(value).slice(0, 600)).filter(Boolean))].slice(0, 18);
  const { evidenceIndex, ...proposal } = await live.model.draftSourcedStory({ page, direction: input.direction,
    passages: passages.map((excerpt, index) => ({ index: index + 1, excerpt })),
    topic: source ? '' : input.input, attachedScreenshot: Boolean(jpeg) }, preset, jpeg);
  const evidence = evidenceIndex !== null ? passages[evidenceIndex - 1]
    : jpeg || plain(proof).includes(plain(proposal.evidence)) ? proposal.evidence : undefined;
  if (!evidence) {
    throw new AppError(422, 'intake_evidence', 'The draft did not identify a detail in the available evidence. Try a more specific source or paste the relevant passage.');
  }
  const verifiedField = (value: string | null) => {
    if (!value || !proof || jpeg) return value;
    return plain(proof).toLowerCase().includes(plain(value).toLowerCase()) ? value : null;
  };
  const link = proposal.photoSource && page?.links.find(candidate => candidate.url === proposal.photoSource)?.url;
  return { ...proposal, evidence, date: verifiedField(proposal.date), place: verifiedField(proposal.place),
    source: page?.url || source, sourceTitle: page?.title || (source ? new URL(source).hostname : 'Editor-supplied material'),
    photoSource: link || null, basis: page ? 'public page' : 'supplied material' };
}

export async function creativeDraft(live: IntakeProvider, input: IntakeInput, preset: Preset, jpeg?: Buffer): Promise<ReferenceDraft> {
  const source = readLink(input.input);
  const page = source && !input.excerpt && !jpeg ? await intakePage(live.sources.http, source) : null;
  if (source && !page && !input.excerpt && !jpeg) throw missingSource();
  const note = source ? '' : input.input;
  if (!page && !note && !input.excerpt && !jpeg) throw new AppError(400, 'intake_empty', 'Add a link, note, excerpt or screenshot.');
  const materials = [note, page?.excerpt, input.excerpt].filter(Boolean).join('\n');
  const draft = await live.model.draftCreativeReference({ publicEvidence: page?.excerpt, suppliedExcerpt: input.excerpt,
    note, direction: input.direction, attachedScreenshot: Boolean(jpeg) }, preset, jpeg);
  return {
    ...draft, observedOn: draft.observedOn && materials.includes(draft.observedOn) ? draft.observedOn : null,
    source: source?.slice(0, 240) || (jpeg ? 'Supplied screenshot' : input.excerpt ? 'Supplied research excerpt' : 'Editor note'),
    audience: preset.audience, metrics: '', confidence: 'low',
    basis: page ? 'public page' : input.excerpt || jpeg ? 'supplied material' : 'editor note',
  };
}

async function withMaterial<T>(req: Request, action: (input: IntakeInput, jpeg?: Buffer) => Promise<T>) {
  if (!Buffer.isBuffer(req.body)) return action(intakeInput.parse(req.body));
  try {
    const form = await readImageUpload(req).catch(() => { throw new AppError(400, 'intake_input', 'The screenshot could not be read.'); });
    req.body = undefined;
    const file = form.get('file');
    if (!(file instanceof File) || !file.size || file.size > screenshotLimit || !imageTypes.includes(file.type)) {
      throw new AppError(415, 'intake_image', 'Choose a still JPEG, PNG or WebP under 6 MB.');
    }
    let metadata: unknown;
    try { metadata = JSON.parse(String(form.get('metadata'))); }
    catch { throw new AppError(400, 'intake_input', 'The research material could not be read.'); }
    const input = intakeInput.parse(metadata);
    return await imageWork.run('intake', async () => {
      const jpeg = await visionImage(Buffer.from(await file.arrayBuffer()));
      return action(input, jpeg);
    });
  } finally { releaseImageUpload(req); }
}

const sourceFields = z.object({
  presetId: identifier, direction: directionSchema, language: languageSchema.optional(), title: text(170), subject: text(180),
  kind: ideaSchema.shape.kind, date: z.string().trim().max(100), place: z.string().trim().max(140), angle: text(1100),
  sourceTitle: text(220), source: httpsUrl, evidence: text(1600), photoSource: httpsUrl.optional(), openingId: z.uuid().optional(),
  suppliedEvidence: z.boolean().optional(),
}).strict();

export function registerIntake(app: Express, route: string, getBrand: (req: Request) => string,
  store: Store, live: LiveEditorial, production: StudioProduction, usage: UsageLedger) {
  const sourceRoute = route + '/sourced-story';
  const referenceRoute = route + '/creative-reference';
  app.post(sourceRoute + '/draft', admitScreenshot, upload, async (req, res) => {
    const brand = getBrand(req);
    const draft = await production.once(brand + '/source-intake', () => withMaterial(req, async (input, jpeg) => {
      const saved = store.preset(brand, input.presetId);
      if (store.fixture) {
        if (input.input && readLink(input.input) && !input.excerpt && !jpeg) throw missingSource();
        return {
          title: 'The Last Ticket Stub', subject: 'Fixture cinema ticket archive', kind: 'object', date: null, place: null,
          angle: 'The printed ticket was a pocket-sized record of a night out.', source: readLink(input.input) || 'https://archive.example.org/ticket-stubs',
          sourceTitle: 'Fixture Ticket Archive', evidence: input.excerpt.slice(0, 260) || 'A sample ticket shows the date in letterpress.',
          photoSource: null, basis: 'supplied material',
        } satisfies SourceDraft;
      }
      return usage.run({ operation: 'source-intake', brandId: brand, presetId: saved.id },
        () => sourcedDraft(live, input, { ...saved, language: input.language || saved.language }, jpeg), { onComplete: usageHeader(res) });
    }));
    res.json(draft);
  });

  app.post(sourceRoute, (req, res) => {
    const brand = getBrand(req);
    const input = sourceFields.parse(req.body);
    const saved = store.preset(brand, input.presetId);
    const language = input.language || saved.language;
    const unknown = { en: 'Unknown', 'pt-BR': 'Não informado', es: 'Sin confirmar', fr: 'Non confirmé' }[language];
    const [story] = store.addIdeas(brand, { ...saved, language }, input.direction, [{
      title: input.title, subject: input.subject, date: input.date || unknown, place: input.place || unknown,
      kind: input.kind, angle: input.angle, aliases: [], context: [],
      sources: [{ title: input.sourceTitle, url: publicUrl(input.source).href, evidence: input.suppliedEvidence
        ? ('Editor-supplied evidence: ' + input.evidence).slice(0, 1600) : input.evidence }],
      visuals: { note: 'Original photo coverage can be checked in Studio.', strength: 'limited', leads: input.photoSource
        ? [{ url: publicUrl(input.photoSource).href, note: 'Original source lead reviewed by the editor.' }] : [] },
    }], input.openingId);
    if (!story) throw new AppError(409, 'duplicate_story', 'This subject, date and place already exist. You can reopen the story from Archive.');
    res.status(201).json(story);
  });

  app.post(referenceRoute + '/draft', admitScreenshot, upload, async (req, res) => {
    const brand = getBrand(req);
    const draft = await production.once(brand + '/reference-intake', () => withMaterial(req, async (input, jpeg) => {
      const preset = store.preset(brand, input.presetId);
      if (store.fixture) {
        if (input.input && readLink(input.input) && !input.excerpt && !jpeg) throw missingSource();
        return {
          source: jpeg ? 'Supplied screenshot' : 'Fixture reference', audience: preset.audience, metrics: '', basis: 'editor note',
          observedOn: null, confidence: 'low', observation: 'The first frame centers an object people recognize.',
          hypothesis: 'A single clear object may make an unfamiliar story approachable.', experiment: 'Try a close and a wide crop on similar stories.',
        } satisfies ReferenceDraft;
      }
      return usage.run({ operation: 'reference-intake', brandId: brand, presetId: preset.id },
        () => creativeDraft(live, input, preset, jpeg), { onComplete: usageHeader(res) });
    }));
    res.json(draft);
  });

  app.get(referenceRoute + '/entries', (req, res) => { res.json(store.referenceEntries(getBrand(req))); });
  app.post(referenceRoute + '/entries', (req, res) => {
    const brand = getBrand(req);
    const input = referenceDraftSchema.extend({ presetId: identifier.nullable(), active: z.boolean() }).strict().parse(req.body);
    if (input.presetId) store.preset(brand, input.presetId);
    res.status(201).json(store.addReference(brand, input));
  });
  app.patch(referenceRoute + '/entries/:id', (req, res) => {
    const brand = getBrand(req);
    const { revision, active } = z.object({ revision: z.number().int().positive(), active: z.boolean() }).strict().parse(req.body);
    res.json(store.updateReference(brand, identifier.parse(req.params.id), revision, active));
  });

  // Preserve the original vision-notes action for existing callers.
  app.post(referenceRoute + '/screenshot', imageUploadAdmission, express.raw({ type: imageTypes, limit: screenshotLimit }), async (req, res) => {
    const brand = getBrand(req);
    try {
      if (store.fixture || !live.vision) throw new AppError(503, 'reference_vision', 'Screenshot notes need a live vision connection.');
      if (!Buffer.isBuffer(req.body) || !req.body.length) throw new AppError(415, 'reference_image', 'Choose a still JPEG, PNG or WebP screenshot.');
      const observation = await production.once(brand + '/reference-intake', () => usage.run({ operation: 'reference-intake', brandId: brand },
        () => imageWork.run('intake', async () => live.model.readReference(await visionImage(req.body))), { onComplete: usageHeader(res) }));
      res.json(observation);
    } finally { releaseImageUpload(req); }
  });
}
