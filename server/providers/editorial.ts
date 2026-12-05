import sharp from 'sharp';
import type { Configuration } from '../config.ts';
import type { AssetWrite } from '../db.ts';
import type { Asset, CaptionOptions, DiscoveryRequest, PhotoEvidence, Idea, Preset, ResearchFeedback, Story } from '../../shared/domain.ts';
import { AppError } from '../errors.ts';
import { editorialResolution, inspectImage } from '../images.ts';
import { PublicHttp, PHOTO_BYTES_MAX } from './http.ts';
import { OpenAIEditorial } from './openai.ts';
import { confirmSparseRecord, identify, normalized, OriginalSources, photoQueries, subjectsFor } from './sources.ts';
import type { EditorialProvider } from './types.ts';
import { MusicBrainz } from './music.ts';
import { imageRights } from '../rights.ts';

export const sourceAdapterHosts = [
  'api.openverse.org', 'api.artic.edu', 'www.artic.edu', 'loc.gov', 'www.loc.gov', 'tile.loc.gov', 'cdn.loc.gov',
  'collectionapi.metmuseum.org', 'images.metmuseum.org', 'brasilianafotografica.bn.gov.br',
];
const declinedPhoto = (evidence: PhotoEvidence): AssetWrite => ({
  evidence, width: 0, height: 0, bytes: null, checksum: null, perceptualHash: null,
});

const coverageRank = { ready: 3, exact: 2, lead: 1, limited: 0, unavailable: 0 };
const imageTypes = 'image/jpeg,image/png,image/webp';

export function rankIdeas(ideas: Idea[], previous: string[]) {
  const seen = new Set(previous.map(normalized));
  const weights = { curiosity: 4, accessibility: 3, visual: 3, relevance: 3, narrative: 2, evidence: 3 };
  const score = (idea: Idea) => {
    const scores = idea.commission?.scores;
    const merits = (Object.keys(weights) as Array<keyof typeof weights>)
      .reduce((sum, key) => sum + (scores?.[key] ?? 2) * weights[key], 0);
    return merits + (idea.visuals.check ? coverageRank[idea.visuals.check] * 5 : 0);
  };
  const selected: Idea[] = [];
  const pool = [...ideas].sort((a, b) => score(b) - score(a));
  while (pool.length && selected.length < 5) {
    const top = pool[0];
    const previousFormat = selected.at(-1)?.commission?.format;
    const distinct = previousFormat ? pool.findIndex(idea => idea.commission?.format !== previousFormat && score(top) - score(idea) <= 8) : -1;
    const [idea] = pool.splice(Math.max(0, distinct), 1);
    const key = normalized(idea.subject);
    if (seen.has(key)) continue;
    seen.add(key);
    selected.push(idea);
  }
  return selected;
}

export class LiveEditorial implements EditorialProvider {
  readonly model: OpenAIEditorial;
  readonly sources: OriginalSources;
  readonly research: boolean;
  readonly vision: boolean;
  readonly caption: boolean;
  readonly music: boolean;
  readonly catalogue: MusicBrainz;

  constructor(config: Configuration) {
    this.model = new OpenAIEditorial(config.openaiKey, config.reasoningModel, config.visionModel);
    this.sources = new OriginalSources(new PublicHttp([...sourceAdapterHosts, ...config.sourceHosts], config.contact));
    this.catalogue = new MusicBrainz(new PublicHttp(['musicbrainz.org'], 'MILDINCIDENT-V2/0.2 (' + config.contact + ')'));
    this.research = this.vision = this.caption = this.music = Boolean(config.openaiKey);
  }

  private async assessCover(idea: Idea, preset: Preset): Promise<Idea> {
    const itemPages = idea.commission?.items.flatMap(item => item.evidenceUrls) || [];
    const pages = [...new Set([...idea.visuals.leads.map(lead => lead.url), ...itemPages])].slice(0, 2);
    const checked = await Promise.allSettled(pages.map(page => this.sources.originals(page, idea.subject)));
    const records = checked.flatMap(result => result.status === 'fulfilled' ? result.value : []);
    let archiveUnavailable = false;
    if (pages.length < 2 && !records.some(photo => identify(idea, photo).relevance === 'exact')) {
      const alternate = await this.sources.searchArchive(subjectsFor(idea)[0], preset)
        .then(links => links.find(url => !pages.includes(url))).catch(() => { archiveUnavailable = true; return undefined; });
      if (alternate) {
        const [check] = await Promise.allSettled([this.sources.originals(alternate, idea.subject)]);
        checked.push(check);
        if (check.status === 'fulfilled') records.push(...check.value);
      }
    }
    const exact = records.filter(photo => identify(idea, photo).relevance === 'exact' && photo.imageUrl);
    exact.sort((a, b) => Number(imageRights({ ...b, relevance: 'exact' }, true).status === 'ready') -
      Number(imageRights({ ...a, relevance: 'exact' }, true).status === 'ready'));
    let check: NonNullable<Idea['visuals']['check']> = records.length ? 'lead' : 'limited';
    if (!records.length && (checked.some(result => result.status === 'rejected') || archiveUnavailable)) check = 'unavailable';
    let preview: string | undefined;
    let previewAlt: string | undefined;
    let coverCredit: string | undefined;
    let coverSource: string | undefined;
    if (exact[0]?.imageUrl) {
      const subject = identify(idea, exact[0]).subject;
      try {
        const reply = await this.sources.http.get(exact[0].imageUrl, PHOTO_BYTES_MAX, imageTypes);
        const photo = await inspectImage(reply.bytes, { ...exact[0], imageUrl: reply.url, relevance: 'exact' });
        if (photo.bytes && editorialResolution(photo.width, photo.height)) {
          check = 'exact';
          const rights = imageRights(photo.evidence, true);
          if (rights.status === 'ready') {
            const jpeg = await sharp(photo.bytes).resize({ width: 900, height: 900, fit: 'inside' }).jpeg({ quality: 79 }).toBuffer();
            const vision = await this.model.inspect(subject, photo.evidence, jpeg).catch(() => null);
            if (vision?.verdict === 'consistent') {
              check = 'ready';
              const thumb = await sharp(jpeg).resize({ width: 320, height: 320, fit: 'inside' }).jpeg({ quality: 73 }).toBuffer();
              preview = thumb.toString('base64');
              previewAlt = photo.evidence.title;
              coverCredit = rights.credit;
              coverSource = photo.evidence.source;
            } else if (vision) {
              check = 'lead';
            }
          }
        }
      } catch {
        check = 'unavailable';
      }
    }
    const strength = check === 'ready' ? 'strong' : check === 'exact' ? 'promising' : 'limited';
    return { ...idea, visuals: { ...idea.visuals, check, strength, preview, previewAlt, coverCredit, coverSource } };
  }

  async discover({ preset, direction, previous, format, guidance }: DiscoveryRequest) {
    const options = { format, guidance };
    const batch = await this.model.discover(preset, direction, previous, options);
    const assess = (ideas: Idea[]) => Promise.all(ideas.map(idea => this.assessCover(idea, preset)));
    const first = await assess(batch);
    const combined = [...first];
    if (first.length < 3 || !first.some(idea => idea.visuals.check === 'ready' || idea.visuals.check === 'exact')) {
      try {
        const alternate = await this.model.discover(preset, direction, [...first.map(idea => idea.subject), ...previous], options, true);
        combined.push(...await assess(alternate.slice(0, 3)));
      } catch (error) {
        console.info(JSON.stringify({ operation: 'discovery_alternative', outcome: 'kept_first_batch',
          code: error instanceof AppError ? error.code : 'unexpected' }));
      }
    }
    return rankIdeas(combined, previous);
  }

  async photos(story: Story, direction: string, example: PhotoEvidence | undefined) {
    const subjects = subjectsFor(story.idea);
    const queries = [...new Set(subjects.flatMap(subject => photoQueries(subject, direction || story.direction, example, story.preset)
      .slice(0, subjects.length > 1 ? 2 : 7)))];
    const primary = subjects[0];
    const tasks = [
      { name: 'AI source search', run: this.model.leads(story, queries, direction, example).then(leads => leads.map(lead => lead.url)) },
      ...subjects.map(subject => ({ name: 'Original archive catalogue', run: this.sources.searchArchive(subject, story.preset) })),
      ...subjects.slice(0, 3).map(subject => ({ name: 'Openverse source index', run: this.sources.searchIndex(
        subject.subject + ' ' + (subject.date.match(/\d{4}/)?.[0] || ''), subject.subject,
      ) })),
      ...(primary.aliases[0] ? [{ name: 'Openverse source index', run: this.sources.searchIndex(primary.aliases[0], primary.subject) }] : []),
    ];
    const found = await Promise.allSettled(tasks.map(task => task.run));
    const unavailable = found.flatMap((result, i) => result.status === 'rejected' ? [tasks[i].name] : []);
    const initial = story.idea.visuals.leads.map(lead => lead.url);
    const queues = [initial, story.idea.commission?.items.flatMap(item => item.evidenceUrls) || [],
      ...found.map(result => result.status === 'fulfilled' ? result.value : [])];
    const pages = new Set<string>();
    for (let i = 0; i < 6 && pages.size < 14; i++) {
      for (const queue of queues) {
        if (queue[i]) pages.add(queue[i]);
        if (pages.size >= 14) break;
      }
    }
    if (!pages.size && unavailable.length === found.length) {
      throw new AppError(503, 'photo_research_unavailable', 'Original photo research is unavailable. Retry or add a documented original source.');
    }
    const stages: NonNullable<ResearchFeedback['stages']> = {
      pageFailures: 0, records: 0, downloaded: 0, imageFailures: 0, undersized: 0, visionChecks: 0, visionFailures: 0, exact: 0, ready: 0,
    };
    const results: AssetWrite[] = [];
    const originals = new Map<string, { photo: PhotoEvidence; subject: Idea }>();
    const urls = [...pages];
    for (let offset = 0; offset < urls.length; offset += 5) {
      const opened = await Promise.allSettled(urls.slice(offset, offset + 5).map(page => this.sources.originals(page, story.idea.subject)));
      for (const result of opened) {
        if (result.status === 'rejected') { stages.pageFailures++; continue; }
        for (const original of result.value) {
          if (!original.imageUrl) continue;
          const { subject, relevance, matchNote } = identify(story.idea, original);
          const photo = { ...original, relevance, matchNote, itemSubject: subjects.length > 1 && relevance === 'exact' ? subject.subject : undefined };
          const prior = originals.get(original.imageUrl)?.photo;
          if (!prior || (prior.relevance !== 'exact' && relevance === 'exact')
              || (prior.rights.kind === 'lead' && photo.rights.kind !== 'lead' && relevance === prior.relevance)) {
            originals.set(original.imageUrl, { photo, subject });
          }
        }
      }
    }
    stages.records = originals.size;
    const classified = [...originals.values()].sort((a, b) =>
      Number(b.photo.relevance === 'exact') - Number(a.photo.relevance === 'exact') ||
      Number(imageRights(b.photo, true).status === 'ready') - Number(imageRights(a.photo, true).status === 'ready'));
    const identifiable = classified.filter(({ photo }) => photo.relevance === 'exact' || photo.relevance === 'contextual');
    const sparse = classified.filter(({ photo }) => photo.relevance === 'uncertain').slice(0, 2);
    const perItem = subjects.length > 1 ? subjects.flatMap(subject => identifiable.find(candidate => candidate.subject.subject === subject.subject) || []) : [];
    const candidates = [...new Set([...perItem, ...identifiable])].slice(0, 8 - sparse.length).concat(sparse);
    results.push(...classified.filter(entry => !candidates.includes(entry)).slice(0, 8).map(({ photo }) => declinedPhoto(photo)));
    for (let offset = 0; offset < candidates.length; offset += 4) {
      const inspected = await Promise.allSettled(candidates.slice(offset, offset + 4).map(async ({ photo, subject }) => {
        const reply = await this.sources.http.get(photo.imageUrl!, PHOTO_BYTES_MAX, imageTypes);
        const image = await inspectImage(reply.bytes, { ...photo, imageUrl: reply.url });
        stages.downloaded++;
        if (!editorialResolution(image.width, image.height)) {
          stages.undersized++;
          image.evidence.relevance = 'rejected';
          image.evidence.matchNote = 'The original is below the carousel resolution threshold.';
          image.bytes = null;
          return image;
        }
        if (this.vision && image.bytes) {
          try {
            const jpeg = await sharp(image.bytes).resize({ width: 1024, height: 1024, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer();
            const result = await this.model.inspect(subject, image.evidence, jpeg);
            stages.visionChecks++;
            image.evidence.vision = true;
            image.evidence.matchNote += ' ' + result.detail;
            image.evidence.visualScore = result.quality;
            image.evidence.viewpoint = result.viewpoint;
            if (result.verdict === 'conflict') image.evidence.relevance = 'rejected';
            if (result.verdict === 'uncertain') image.evidence.relevance = 'uncertain';
            if (result.verdict === 'consistent' && subjects.length === 1 &&
                confirmSparseRecord(subject, photo, result.visibleIdentity)) {
              image.evidence.relevance = 'exact';
              image.evidence.matchNote = 'The original record and a visible inscription confirm this subject. ' + result.detail;
            }
          } catch {
            stages.visionFailures++;
          }
        }
        if (!image.evidence.vision && image.evidence.rights.kind !== 'item-record') {
          image.evidence.relevance = 'uncertain';
          image.evidence.matchNote = 'This original lead needs a successful vision check before it can be used.';
        }
        if (['rejected', 'uncertain'].includes(image.evidence.relevance)) image.bytes = null;
        return image;
      }));
      for (const result of inspected) {
        if (result.status === 'fulfilled') results.push(result.value);
        else stages.imageFailures++;
      }
    }
    if (stages.pageFailures) unavailable.push(stages.pageFailures + ' original page requests');
    if (stages.imageFailures) unavailable.push(stages.imageFailures + ' image requests or decodes');
    if (stages.visionFailures) unavailable.push(stages.visionFailures + ' vision checks');
    stages.exact = results.filter(photo => photo.evidence.relevance === 'exact' && photo.bytes).length;
    stages.ready = results.filter(photo => imageRights(photo.evidence, Boolean(photo.bytes)).status === 'ready').length;
    console.info(JSON.stringify({ operation: 'photo_funnel', pages: pages.size, ...stages }));
    return { assets: results, feedback: { queries, examined: pages.size, duplicates: 0, unavailable: [...new Set(unavailable)], stages } };
  }

  async write(story: Story, preset: Preset, options: CaptionOptions) {
    if (this.caption) return { text: await this.model.caption(story, preset, options), method: options.photos?.length ? 'Photo-aware caption proposal' : 'Provisional caption proposal' };
    if (options.selection || options.direction || options.mode === 'rewrite' || options.mode === 'hook') throw new AppError(503, 'openai_config', 'AI refinement needs OPENAI_API_KEY. You can continue editing the caption directly.');
    return { text: [story.idea.title, story.idea.angle, story.idea.sources[0].evidence].join('\n\n').slice(0, 2000), method: 'Source-based starting point' };
  }

  async soundtrack(story: Story, photos: Asset[], direction: string) {
    if (!this.music) throw new AppError(503, 'music_config', 'Music suggestions need an OpenAI connection and MusicBrainz access. You can add a track manually.');
    return this.catalogue.shortlist(await this.model.musicLeads(story, photos, direction));
  }

  async manual(idea: Idea, input: { source: string; imageUrl?: string; title: string; creator: string; note: string; date: string; exact: boolean }, file?: Buffer) {
    const originals = await this.sources.originals(input.source, idea.subject).catch(() => []);
    const original = input.imageUrl ? originals.find(photo => photo.imageUrl === input.imageUrl)
      : originals.find(photo => identify(idea, photo).relevance === 'exact') || originals[0];
    if (original?.imageUrl && (!input.imageUrl || original.imageUrl === input.imageUrl)) {
      const response = await this.sources.http.get(original.imageUrl, PHOTO_BYTES_MAX, 'image/jpeg,image/png,image/webp')
        .catch(error => { if (!file) throw error; return null; });
      if (response) {
        const details = { ...original, imageUrl: response.url };
        const { subject, relevance, matchNote } = identify(idea, details);
        const checked = await inspectImage(response.bytes, { ...details, relevance, matchNote,
          itemSubject: relevance === 'exact' && subjectsFor(idea).length > 1 ? subject.subject : undefined });
        const uploaded = file ? await inspectImage(file, details) : null;
        if (!uploaded || uploaded.checksum === checked.checksum) {
          if (['uncertain', 'rejected'].includes(checked.evidence.relevance)) {
            throw new AppError(422, 'photo_subject', 'This original record does not verify the exact subject. Try another source or add your documented file.');
          }
          return checked;
        }
      }
    }
    const reply = file ? null : await this.sources.http.get(input.imageUrl || input.source, PHOTO_BYTES_MAX, 'image/jpeg,image/png,image/webp');
    const photo: PhotoEvidence = {
      source: input.source, sourceName: new URL(input.source).hostname, imageUrl: reply?.url || null,
      title: input.title, creator: input.creator, description: input.note, date: input.date,
      relevance: input.exact && subjectsFor(idea).length === 1 ? 'exact' : 'uncertain', vision: false, viewpoint: 'other', visualScore: 0,
      matchNote: input.exact && subjectsFor(idea).length === 1 ? 'Original image identified by the editor.' : 'The exact subject has not been confirmed.',
      rights: { kind: 'lead', url: input.source, license: '', statement: '', flags: [], checkedAt: new Date().toISOString() },
    };
    return inspectImage(file || reply!.bytes, photo);
  }
}
