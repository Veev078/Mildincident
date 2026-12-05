import sharp from 'sharp';
import type { Configuration } from '../config.ts';
import type { AssetWrite } from '../db.ts';
import type { Asset, CaptionOptions, DiscoveryRequest, PhotoEvidence, Idea, PitchedIdea, Preset, ResearchFeedback, Story } from '../../shared/domain.ts';
import { AppError } from '../errors.ts';
import {
  historyForIdea, isBroadBrief, repeatedStory, reviewResult, reviewVersion, selectIdeas, shortlistSize, wideningFor,
  type IndependentAssessment, type ReviewedIdea, type ReviewCandidate, type Widening,
} from '../editorial-selection.ts';
import { editorialResolution, inspectImage } from '../images.ts';
import { originalHost, PublicHttp, PHOTO_BYTES_MAX } from './http.ts';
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

const imageTypes = 'image/jpeg,image/png,image/webp';
type Cover = Omit<PitchedIdea['visuals'], 'note' | 'leads'>;
const coverQualityMinimum = 6;

export type DiscoveryReport = {
  version: string; broad: boolean; widened: boolean; wideningError?: string;
  grounded: number; duplicates: number; assessed: number; passed: number; held: number; rejected: number;
  excerpts: number; independentlyVerified: number; originalsChecked: number; coverFiles: number; coverVision: number;
  confirmedCovers: number; eligibleCovers: number; excellent: number; elapsedMs: number;
};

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

  private async assessCover(idea: PitchedIdea, preset: Preset, report: DiscoveryReport): Promise<PitchedIdea> {
    const itemPages = idea.commission.items.flatMap(item => item.evidenceUrls);
    const pages = [...new Set([...idea.visuals.leads.map(lead => lead.url), ...itemPages, ...idea.commission.sketch.hingeSources])]
      .filter(url => originalHost(url, idea.subject)).slice(0, 2);
    const checked = await Promise.allSettled(pages.map(page => this.sources.originals(page, idea.subject)));
    const records = checked.flatMap(result => result.status === 'fulfilled' ? result.value : []);
    let unavailable = checked.some(result => result.status === 'rejected');
    if (!records.length) {
      try {
        const links = await this.sources.searchArchive(subjectsFor(idea)[0], preset);
        const archive = links.find(url => !pages.includes(url));
        if (archive) records.push(...await this.sources.originals(archive, idea.subject));
      } catch { unavailable = true; }
    }

    const imageMaker = normalized(idea.commission.sketch.imageMaker || '');
    const matching = new Map<string, { photo: PhotoEvidence; subject: Idea }>();
    for (const record of records) {
      if (!record.imageUrl) continue;
      const { subject, relevance, matchNote } = identify(idea, record);
      if (relevance === 'rejected') continue;
      if (matching.get(record.imageUrl)?.photo.relevance === 'exact') continue;
      matching.set(record.imageUrl, { subject, photo: { ...record, relevance, matchNote } });
    }
    const candidateRank = ({ photo }: { photo: PhotoEvidence }) =>
      (photo.relevance === 'exact' ? 6 : photo.relevance === 'contextual' ? 3 : 0) +
      (imageRights(photo, true).status === 'ready' ? 2 : 0) +
      (imageMaker && normalized(photo.creator) === imageMaker ? 1 : 0);
    const options = [...matching.values()].sort((a, b) => candidateRank(b) - candidateRank(a)).slice(0, 2);
    let best: Cover | undefined;
    let research: Cover | undefined;
    for (const { photo: record, subject } of options) {
      try {
        const reply = await this.sources.http.get(record.imageUrl!, PHOTO_BYTES_MAX, imageTypes);
        const photo = await inspectImage(reply.bytes, { ...record, imageUrl: reply.url });
        report.coverFiles++;
        if (!photo.bytes || !editorialResolution(photo.width, photo.height)) continue;
        research ||= { check: 'research', strength: 'limited', coverSource: record.source };
        const jpeg = await sharp(photo.bytes).resize({ width: 900, height: 900, fit: 'inside' }).jpeg({ quality: 79 }).toBuffer();
        const vision = await this.model.inspect(subject, photo.evidence, jpeg);
        report.coverVision++;
        if (vision.verdict !== 'consistent' || vision.quality < coverQualityMinimum) continue;
        if (record.relevance !== 'exact' && !confirmSparseRecord(subject, record, vision.visibleIdentity)) continue;
        photo.evidence.relevance = 'exact';
        const rights = imageRights(photo.evidence, true);
        if (rights.status === 'ready') {
          const thumb = await sharp(jpeg).resize({ width: 320, height: 320, fit: 'inside' }).jpeg({ quality: 73 }).toBuffer();
          best = { check: 'ready', strength: 'strong', preview: thumb.toString('base64'),
            previewAlt: photo.evidence.title, coverCredit: rights.credit, coverSource: photo.evidence.source, coverQuality: vision.quality };
          break;
        }
        if (!best || vision.quality > (best.coverQuality || 0)) {
          best = { check: 'exact', strength: 'promising', coverSource: photo.evidence.source, coverQuality: vision.quality };
        }
      } catch { unavailable = true; }
    }
    if (best) {
      report.confirmedCovers++;
      if (best.check === 'ready') report.eligibleCovers++;
    }
    const check = unavailable && (!records.length || options.length) ? 'unavailable' : records.length ? 'lead' : 'limited';
    return { ...idea, visuals: { ...idea.visuals, ...(best || research || { check, strength: 'limited' }) } };
  }

  async discover(request: DiscoveryRequest, onReport?: (report: DiscoveryReport) => void) {
    const start = performance.now();
    const { preset, previous } = request;
    const history = request.history || previous.map(subject => ({ subject }));
    const broad = isBroadBrief(request);
    const report: DiscoveryReport = { version: reviewVersion, broad, widened: false, grounded: 0, duplicates: 0,
      assessed: 0, passed: 0, held: 0, rejected: 0, excerpts: 0, independentlyVerified: 0, originalsChecked: 0, coverFiles: 0, coverVision: 0, confirmedCovers: 0, eligibleCovers: 0, excellent: 0, elapsedMs: 0 };
    const pool: ReviewedIdea[] = [];
    const run = async (widen?: Widening) => {
      const seen = [...pool.map(({ idea }) => historyForIdea(idea)), ...history];
      const pitches = await this.model.discover({
        ...request, history: seen, previous: [...new Set([...seen.map(item => item.subject), ...previous])],
      }, broad, widen);
      report.grounded += pitches.length;
      const fresh = pitches.filter(idea => !seen.some(prior => repeatedStory(idea, prior)));
      report.duplicates += pitches.length - fresh.length;
      if (!fresh.length) return;

      const candidates: ReviewCandidate[] = await Promise.all(fresh.map(async (idea, index) => ({
        id: index + 1, idea,
        evidence: await Promise.all(idea.commission.sketch.hingeSources.map(async url => ({
          url, excerpt: await this.sources.support(url, idea.subject + ' ' + idea.commission.sketch.revelation).catch(() => null),
        }))),
      })));
      report.excerpts += candidates.reduce((count, item) => count + item.evidence.filter(source => source.excerpt).length, 0);
      let assessments: IndependentAssessment[];
      try {
        assessments = await this.model.review(candidates, { ...request, history: seen }, broad);
      } catch (error) {
        const detail = error instanceof AppError ? ' ' + error.message : '';
        throw new AppError(502, 'editorial_review_unavailable', 'Independent editorial review is unavailable.' + detail);
      }
      const reviewed = new Map<number, IndependentAssessment | undefined>();
      for (const item of assessments) {
        if (item.id > candidates.length) continue;
        reviewed.set(item.id, reviewed.has(item.id) ? undefined : item);
      }
      if (![...reviewed.values()].some(Boolean)) {
        throw new AppError(502, 'editorial_review_unavailable', 'Independent editorial review returned no usable assessments.');
      }
      const accepted: ReviewedIdea[] = [];
      for (const candidate of candidates) {
        const assessment = reviewed.get(candidate.id);
        if (assessment) report.assessed++;
        const result = reviewResult(candidate, assessment);
        if (result.decision === 'PASS') {
          report.passed++;
          if (result.score >= 21) report.excellent++;
          if (assessment?.verifiedBySearch) report.independentlyVerified++;
          const { idea } = candidate;
          const hingeSources = [...new Set([result.source, ...idea.commission.sketch.hingeSources])].slice(0, 2);
          accepted.push({ idea: { ...idea, commission: { ...idea.commission, sketch: { ...idea.commission.sketch, hingeSources } } }, score: result.score });
        } else if (result.decision === 'HOLD') report.held++;
        else report.rejected++;
      }
      // The cheap editorial and diversity checks run before original image retrieval.
      const shortlist = selectIdeas(accepted, seen, broad).slice(0, widen ? 3 : shortlistSize);
      const entries = await Promise.all(shortlist.map(async ({ idea, score }) => ({
        idea: await this.assessCover(idea, preset, report), score,
      })));
      report.originalsChecked += entries.length;
      pool.push(...entries);
    };

    try {
      await run();
      const missing = wideningFor(selectIdeas(pool, history, broad), broad);
      if (missing) {
        report.widened = true;
        try { await run(missing); }
        catch (error) {
          report.wideningError = error instanceof AppError ? error.code : 'unexpected';
          if (!pool.length) throw error;
        }
      }
      const selected = selectIdeas(pool, history, broad);
      if (!selected.length) {
        if (!report.grounded) throw new AppError(422, 'no_grounded_ideas', 'No researched pitch had a supported factual detail. Try a narrower brief or add an original source.');
        if (report.duplicates === report.grounded) {
          throw new AppError(422, 'repeated_ideas', 'Research returned topics already in this workspace. Try a different scene, creator or timeframe.');
        }
        throw new AppError(422, 'editorial_no_pass', 'No pitch passed editorial review. Try a more specific subject with an accessible original source and a clear visual angle.');
      }
      return selected.map(({ idea }) => idea);
    } finally {
      report.elapsedMs = Math.round(performance.now() - start);
      onReport?.(report);
      console.info(JSON.stringify({ operation: 'editorial_selection', ...report }));
    }
  }

  async photos(story: Story, direction: string, example: PhotoEvidence | undefined, imageLimit = 8) {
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
    const firstHand = story.idea.commission?.sketch?.hingeSources || [];
    const checkedCover = story.idea.visuals.coverSource ? [story.idea.visuals.coverSource] : [];
    const grounded = found.map(result => result.status === 'fulfilled' ? result.value : []);
    const queues = [checkedCover, initial, grounded[0], story.idea.commission?.items.flatMap(item => item.evidenceUrls) || [],
      firstHand, ...grounded.slice(1)];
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
      Number(imageRights(b.photo, true).status === 'ready') - Number(imageRights(a.photo, true).status === 'ready') ||
      Number(b.photo.source === story.idea.visuals.coverSource) - Number(a.photo.source === story.idea.visuals.coverSource));
    const identifiable = classified.filter(({ photo }) => photo.relevance === 'exact' || photo.relevance === 'contextual');
    const sparse = classified.filter(({ photo }) => photo.relevance === 'uncertain').slice(0, Math.min(2, imageLimit - 1));
    const perItem = subjects.length > 1 ? subjects.flatMap(subject => identifiable.find(candidate => candidate.subject.subject === subject.subject) || []) : [];
    const candidates = [...new Set([...perItem, ...identifiable])].slice(0, imageLimit - sparse.length).concat(sparse);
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
        if (photo.pageContextOnly || ['rejected', 'uncertain'].includes(image.evidence.relevance)) image.bytes = null;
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
