import { createHash } from 'node:crypto';
import type { Configuration } from '../config.ts';
import type { AssetWrite } from '../db.ts';
import type { Asset, CaptionOptions, DiscoveryHistory, DiscoveryRequest, PhotoEvidence, Idea, PitchedIdea, Preset, ResearchFeedback, Story } from '../../shared/domain.ts';
import { brazilPublication } from '../../shared/publications.ts';
import { visualRole } from '../../shared/production.ts';
import { unsupportedClaims } from '../fact-scope.ts';
import { AppError } from '../errors.ts';
import {
  batchDiversity, developmentLeads, historyForIdea, isBroadBrief, repeatedStory, reviewBatchSize, reviewResult, reviewVersion,
  screenLeads, selectIdeas, shortlistSize, sourceHost, wideningFor,
  type IndependentAssessment, type ReviewedIdea, type ReviewCandidate, type ScoutLead, type ScoutPlan, type Widening,
} from '../editorial-selection.ts';
import { discoverySources, sourcePathways } from '../discovery-sources.ts';
import { editorialResolution, imageWork, inspectImage, nativeArtifact, nearDuplicate, thumbnail, visionImage } from '../images.ts';
import { IMAGE_PIXELS_MAX } from '../image-budget.ts';
import { originalHost, PublicHttp, PHOTO_BYTES_MAX, retailImageLead } from './http.ts';
import type { ImageSearchProvider, ImageSearchQuery } from './image-search.ts';
import { OpenAIEditorial } from './openai.ts';
import { concernsDigitalArtifact, confirmSparseRecord, encyclopediaMediaLead, identify, normalized, orderPhotoCandidates, originalPageKey, originalReference, OriginalSources, photoQueries, preserveArtworkRights,
  namedVisualSubject, objectAddressInscription, publisherFrameContext, sceneContext, stripCandidateHints, subjectsFor, visualIdentity, visualSearchPlan, type IndexHint, type PhotoCandidate } from './sources.ts';
import { commissioningAccess, frameSubject, visualTerritories } from './visual-commission.ts';
import type { EditorialProvider, PhotoRunOptions, PhotoTrace } from './types.ts';
import { MusicBrainz } from './music.ts';
import { canPreview, imageRights, ownedUploadRights } from '../rights.ts';
import type { TasteContext } from '../../shared/taste.ts';

export const sourceAdapterHosts = [
  'api.openverse.org', 'api.artic.edu', 'www.artic.edu', 'loc.gov', 'www.loc.gov', 'tile.loc.gov', 'cdn.loc.gov',
  'collectionapi.metmuseum.org', 'images.metmuseum.org', 'brasilianafotografica.bn.gov.br',
  'flickr.com', 'www.flickr.com', 'live.staticflickr.com',
  'commons.wikimedia.org', 'upload.wikimedia.org', 'thumb.wikimedia.org',
  'www.rijksmuseum.nl', 'data.rijksmuseum.nl', 'iiif.micr.io',
  'archive.org', 'api.finna.fi', 'www.finna.fi', 'finna.fi',
  'publicdomainreview.org', 'pdr-assets.b-cdn.net', 'www.archdaily.com', 'www.archdaily.com.br', 'images.adsttc.com',
  'remezcla.com', 'discordiacine.com', 'framerusercontent.com', 'billboard.com.br',
  'ge.globo.com', 's2-ge.glbimg.com', 's2-g1.glbimg.com',
];
const declinedPhoto = (evidence: PhotoEvidence): AssetWrite => ({
  evidence, width: 0, height: 0, bytes: null, checksum: null, perceptualHash: null,
});

const imageTypes = 'image/jpeg,image/png,image/webp,image/gif';
type Cover = Omit<PitchedIdea['visuals'], 'note' | 'leads'>;
type CoverCandidate = { photo: PhotoCandidate; subject: Idea; supplemental?: boolean };
type CoverSweep = {
  candidates?: CoverCandidate[]; attempted: Set<string>; unavailable: boolean;
  attempts: number; best?: Cover; downloaded?: Cover; assets: AssetWrite[];
};
const couldReuse = (photo: PhotoEvidence) => imageRights({ ...photo, vision: Boolean(photo.vision || photo.verifiedContext) }, true).status === 'ready';
const coverQualityMinimum = 6;
const frameOrder = (a: AssetWrite, b: AssetWrite) => Number(Boolean(b.bytes)) - Number(Boolean(a.bytes)) ||
  (b.evidence.visualScore || 0) - (a.evidence.visualScore || 0);
const studySize = (photo: PhotoEvidence, width: number, height: number) =>
  Boolean(photo.productionTitle && photo.visualRelation && Math.min(width, height) >= 420 && Math.max(width, height) >= 800);

export type DiscoveryReport = {
  version: string; broad: boolean; widened: boolean; wideningError?: string;
  rawLeads: number; citedLeads?: number; sourceRecoveredLeads?: number; uniqueLeads: number; developedLeads: number; screenedOutLeads: number; scoutFailures: number;
  visualLeads: number; leadSources: number;
  grounded: number; duplicates: number; assessed: number; passed: number; held: number; rejected: number;
  excerpts: number; independentlyVerified: number; originalsChecked: number; coverAttempts: number; coverFiles: number; visualIndexLookups?: number; coverVision: number; dedicatedCoverLookups?: number; dedicatedCoverOutcome?: string;
  confirmedCovers: number; eligibleCovers: number; catalogueLookups?: number; excellent: number; elapsedMs: number;
  scoutMs: number; developmentMs: number; reviewMs: number; feasibilityMs: number;
  pathways?: ReturnType<typeof sourcePathways>;
  diversity?: ReturnType<typeof batchDiversity>;
  inspectionPaused?: boolean; resumedFrames?: number; picturedScoutLeads?: number; shortlistEligible?: number; shortlistWithAlternatives?: number;
  coverAudit?: { pages: number; records: number; candidates: number; rankedOut: number; clearedBeyondCutoff: number;
    previews: number; outcomes: Record<string, number> };
  visualIntake?: { queries: number; records: number; downloads: number; vision: number; usable: number; pitched: number; passed: number; reused: number;
    documentedOptions?: number; priorFrames?: number; alternateTerritory?: boolean; error?: string; outcomes?: Record<string, number>;
    eligible?: number; previews?: number };
};

function spendingBlock(error: unknown) {
  return error instanceof AppError && ['api_spend_limit', 'api_verification_limit', 'api_pricing_unknown', 'openai_smoke_budget'].includes(error.code);
}

function countOutcome(outcomes: Record<string, number>, key: string, count = 1) {
  outcomes[key] = (outcomes[key] || 0) + count;
}

function scoutingPlans(request: DiscoveryRequest, broad: boolean): ScoutPlan[] {
  const plans: Array<Omit<ScoutPlan, 'sources'>> = broad ? [
    { pathways: ['story-first', 'creator-first'], pillars: ['music', 'film', 'sport', 'performance', 'everyday-life', 'fashion', 'street-culture'], limit: 15 },
    { pathways: ['image-first', 'collection-first'], pillars: ['design', 'art', 'photography', 'digital-life', 'technology', 'fashion', 'everyday-life'], limit: 15 },
  ] : [
    { pathways: ['story-first', 'creator-first'], pillars: [], limit: 7 },
    { pathways: ['image-first', 'collection-first'], pillars: [], limit: 7 },
  ];
  if (request.preference === 'visual-first') plans.reverse();
  const seen = new Set<string>();
  return plans.map(plan => {
    const sources = discoverySources(request.preset, request.history, request.direction, {
      limit: broad ? 8 : 4, pathways: plan.pathways, pillars: plan.pillars, exclude: seen,
    });
    for (const source of sources) seen.add(source.id);
    return { ...plan, sources };
  });
}

export class LiveEditorial implements EditorialProvider {
  // At most two 6 MiB intakes. A failed development/review can resume without buying
  // vision again. Never share across publications or revised creative briefs.
  private interrupted = new Map<string, { until: number; frames: Map<string, AssetWrite[]> }>();
  readonly model: OpenAIEditorial;
  readonly sources: OriginalSources;
  readonly research: boolean;
  readonly vision: boolean;
  readonly caption: boolean;
  readonly music: boolean;
  readonly catalogue: MusicBrainz;

  constructor(config: Configuration, imageSearch?: ImageSearchProvider) {
    this.model = new OpenAIEditorial(config.openaiKey, config.reasoningModel, config.visionModel);
    this.sources = new OriginalSources(new PublicHttp([...sourceAdapterHosts, ...config.sourceHosts], config.contact), imageSearch);
    this.catalogue = new MusicBrainz(new PublicHttp(['musicbrainz.org', 'itunes.apple.com'], 'MILDINCIDENT-V2/0.2 (' + config.contact + ')'));
    this.research = this.vision = this.caption = this.music = Boolean(config.openaiKey);
  }

  private async download(photo: PhotoCandidate, file = photo.imageUrl!) {
    const reply = await this.sources.http.get(file, PHOTO_BYTES_MAX, imageTypes);
    return inspectImage(reply.bytes, { ...stripCandidateHints(photo), imageUrl: reply.url }, true);
  }

  private classifyOriginal(idea: Idea, original: PhotoCandidate, hints: IndexHint[] = []) {
    const { subject, relevance, matchNote, visualRelation } = identify(idea, original);
    const reportPlace = relevance !== 'exact' && relevance !== 'rejected' && visualRelation?.role !== 'reference'
      ? publisherFrameContext(subject, original) : undefined;
    const context = reportPlace || (relevance === 'uncertain' ? original.catalogueContext || sceneContext(subject, original) : undefined);
    const indexedSize = hints.find(hint => originalPageKey(hint.file) === originalPageKey(original.imageUrl!))?.dimensions;
    const photo: PhotoCandidate = { ...original, ...preserveArtworkRights(subject, original),
      sourceSize: original.sourceSize || indexedSize, relevance: context ? 'contextual' : relevance,
      verifiedContext: context, visualRelation: reportPlace ? {
        role: 'supporting', subject: reportPlace, contribution: 'context',
        basis: 'The publisher caption links this frame to its reporting from ' + reportPlace + '.',
      } : context ? {
        role: 'supporting', subject: context, contribution: 'culture',
        basis: 'The original item documents the wider practice or setting. Its own date and location apply.',
      } : visualRelation,
      matchNote: reportPlace ? 'Captioned frame from the original report on ' + reportPlace + '. The photo contributes context to the story.'
        : original.catalogueContext && context ? 'The original item and its catalogue identify ' + context + ' as wider visual context.'
        : context ? 'Original documentation identifies the wider scene in ' + context + '.' : matchNote,
      itemSubject: idea.commission?.items.length && relevance === 'exact' ? subject.subject : undefined };
    return { subject, photo, indexedSize };
  }

  private async downloadBest(photo: PhotoCandidate, alternates: string[], reserveVariant: () => boolean, trace?: PhotoTrace) {
    const preferAlternates = photo.sourceSize && !editorialResolution(photo.sourceSize.width, photo.sourceSize.height);
    const files = preferAlternates ? [...alternates, photo.imageUrl!] : [photo.imageUrl!, ...alternates];
    let image: AssetWrite | undefined;
    let failure: unknown;
    const attempted = new Set<string>();
    for (const file of files) {
      const key = originalPageKey(file);
      if (attempted.has(key)) continue;
      attempted.add(key);
      if (file === photo.imageUrl && photo.sourceSize && photo.sourceSize.width * photo.sourceSize.height > IMAGE_PIXELS_MAX) {
        failure ||= new AppError(413, 'image_pixels', 'The original exceeds the processing limit and needs a smaller official file.');
        trace?.({ stage: 'download', outcome: 'image_pixels', source: photo.source, file });
        continue;
      }
      if (file !== photo.imageUrl && (photo.pageContextOnly || !reserveVariant())) {
        trace?.({ stage: 'download', outcome: 'variant-skipped', source: photo.source, file });
        continue;
      }
      try {
        const result = await this.download(photo, file);
        const size = result.evidence.originalSize || { width: result.width, height: result.height };
        trace?.({ stage: 'download', outcome: editorialResolution(size.width, size.height) ? 'decoded' : 'undersized',
          source: photo.source, file, detail: size.width + ' × ' + size.height });
        if (!image || Math.min(result.width, result.height) > Math.min(image.width, image.height)) image = result;
        if (editorialResolution(image.width, image.height)) break;
      } catch (error) {
        trace?.({ stage: 'download', outcome: error instanceof AppError ? error.code : 'request-or-decode-failed', source: photo.source, file });
        failure ||= error;
        if (error instanceof AppError && error.code === 'source_rate_limited') break;
      }
    }
    if (!image) throw failure;
    return image;
  }

  private async coverCandidates(idea: PitchedIdea, preset: Preset, report: DiscoveryReport, seed?: AssetWrite) {
    const audit = report.coverAudit ||= { pages: 0, records: 0, candidates: 0, rankedOut: 0, clearedBeyondCutoff: 0, previews: 0, outcomes: {} };
    const plan = visualSearchPlan(idea, preset.researchLanguages.includes('pt-BR'));
    const itemPages = idea.commission.items.flatMap(item => item.evidenceUrls);
    const pages = [...new Set([...(seed ? [seed.evidence.source] : []), ...idea.visuals.leads.map(lead => lead.url), ...itemPages, ...idea.commission.sketch.hingeSources])]
      .filter(url => originalHost(url, idea.subject) && !retailImageLead(url)).slice(0, 3);
    const checked = await Promise.allSettled(pages.map(page => this.sources.originals(page, plan.identity, true, plan.secondaryNames)));
    const records = checked.flatMap(result => result.status === 'fulfilled' ? result.value : []);
    audit.pages += pages.length;
    countOutcome(audit.outcomes, 'original-page-failed', checked.filter(result => result.status === 'rejected').length);
    let unavailable = checked.some(result => result.status === 'rejected');
    const options = () => new Set(records.filter(record => record.imageUrl && record.imageUrl !== seed?.evidence.imageUrl &&
      couldReuse(this.classifyOriginal(idea, record).photo)).map(record => originalPageKey(record.imageUrl!))).size;
    if (options() < 2 && seed?.bytes) {
      const siblings = await this.sources.neighbouringFrames(seed.evidence.source).catch(() => []);
      records.push(...siblings);
      countOutcome(audit.outcomes, 'verified-source-neighbours', siblings.length);
    }
    if (options() < (seed?.bytes ? 1 : 2) && (report.visualIndexLookups || 0) < 4) {
      report.visualIndexLookups = (report.visualIndexLookups || 0) + 1;
      try {
        const alternate = await this.sources.searchIndex(plan.query, plan.identity, undefined, undefined, plan.secondaryNames, event => {
          if (event.outcome === 'returned') countOutcome(audit.outcomes, 'openverse-results', Number(event.detail));
        });
        const links = alternate.filter(url => !pages.includes(url)).slice(0, options() ? 1 : 2);
        countOutcome(audit.outcomes, 'openverse-source-leads', alternate.length);
        const additional = await Promise.allSettled(links.map(link => this.sources.originals(link, plan.identity, true, plan.secondaryNames)));
        records.push(...additional.flatMap(row => row.status === 'fulfilled' ? row.value : []));
      } catch (error) { unavailable = true; countOutcome(audit.outcomes, 'openverse-' + (error instanceof AppError ? error.code : 'unavailable')); }
    }
    if (!records.length) {
      try {
        const links = await this.sources.searchArchive(subjectsFor(idea)[0], preset);
        countOutcome(audit.outcomes, 'archive-source-leads', links.length);
        const archive = links.find(url => !pages.includes(url));
        if (archive) records.push(...await this.sources.originals(archive, plan.identity, true, plan.secondaryNames));
      } catch { unavailable = true; }
    }
    const catalogueSubject = ['object', 'artwork'].includes(idea.kind);
    const available = options() + Number(Boolean(seed?.bytes));
    if ((available === 0 || catalogueSubject && available < 2) && (report.catalogueLookups || 0) < 3 && idea.commission.items.length === 0) {
      report.catalogueLookups = (report.catalogueLookups || 0) + 1;
      try {
        const found = await this.sources.reusableCatalogue(idea, preset.researchLanguages.includes('pt-BR'));
        records.push(...found);
        countOutcome(audit.outcomes, 'catalogue-matches', found.length);
      } catch (error) { countOutcome(audit.outcomes, 'catalogue-' + (error instanceof AppError ? error.code : 'unavailable')); }
    }

    const dedicated = this.sources.dedicated;
    const hints: IndexHint[] = [];
    const supplemental = new Set<string>();
    const nextIndex = !report.dedicatedCoverOutcome || ['no_additional_sources', 'sources_opened'].includes(report.dedicatedCoverOutcome);
    if (dedicated && nextIndex && (report.dedicatedCoverLookups || 0) < 2 && !seed?.bytes && !options()) {
      report.dedicatedCoverLookups = (report.dedicatedCoverLookups || 0) + 1;
      report.dedicatedCoverOutcome = 'in_flight';
      try {
        const local = preset.researchLanguages.includes('pt-BR');
        const links = await this.sources.searchImages(dedicated, { query: plan.dedicatedQuery,
          language: local ? 'pt-BR' : preset.researchLanguages[0] }, plan.identity, items => hints.push(...items),
          count => countOutcome(audit.outcomes, 'dedicated-results', count), plan.secondaryNames);
        const checked = await Promise.allSettled(links.filter(url => !pages.some(page => originalPageKey(page) === originalPageKey(url)))
          .slice(0, 2).map(url => this.sources.originals(url, plan.identity, true, plan.secondaryNames)));
        const existingFiles = new Set(records.flatMap(record => record.imageUrl ? [originalPageKey(record.imageUrl)] : []));
        const additional = checked.flatMap(row => row.status === 'fulfilled' ? row.value : []);
        for (const record of additional) {
          if (!record.imageUrl) continue;
          const key = originalPageKey(record.imageUrl);
          if (!existingFiles.has(key)) supplemental.add(key);
        }
        records.push(...additional);
        countOutcome(audit.outcomes, 'dedicated-source-leads', links.length);
        countOutcome(audit.outcomes, 'dedicated-new-originals', supplemental.size);
        report.dedicatedCoverOutcome = checked.length ? 'sources_opened' : 'no_additional_sources';
      } catch (error) {
        report.dedicatedCoverOutcome = error instanceof AppError ? error.code : 'image_search_unavailable';
      }
    }
    audit.records += records.length;
    const matching = new Map<string, CoverCandidate>();
    for (const found of records) {
      if (!found.imageUrl) continue;
      const candidate = this.classifyOriginal(idea, found, hints);
      const key = originalPageKey(found.imageUrl);
      if (candidate.photo.relevance === 'rejected' || matching.get(key)?.photo.relevance === 'exact') continue;
      matching.set(key, { ...candidate, supplemental: supplemental.has(key) });
    }
    const ranked = orderPhotoCandidates([...matching.values()]);
    audit.candidates += ranked.length;
    audit.rankedOut += Math.max(0, ranked.length - 2);
    audit.clearedBeyondCutoff += ranked.slice(2).filter(({ photo }) => couldReuse(photo)).length;
    return { ranked, unavailable };
  }

  private async assessCover(idea: PitchedIdea, preset: Preset, report: DiscoveryReport, fileBudget: number, share: number,
    sweep: CoverSweep, keep: (asset: AssetWrite) => boolean, taste?: TasteContext): Promise<PitchedIdea> {
    if (report.inspectionPaused || report.coverAttempts >= fileBudget) return idea;
    if (!sweep.candidates) {
      const { ranked, unavailable } = await this.coverCandidates(idea, preset, report, sweep.assets.find(asset => asset.bytes));
      sweep.candidates = ranked;
      sweep.unavailable = unavailable;
    }
    const audit = report.coverAudit!;
    let tries = 0;
    for (const [position, { photo: record, subject, supplemental }] of sweep.candidates.entries()) {
      if (report.coverAttempts >= fileBudget || tries >= share || sweep.attempts >= 4) break;
      const key = originalPageKey(record.imageUrl!);
      if (sweep.attempted.has(key) || sweep.assets.some(asset => asset.evidence.imageUrl === record.imageUrl)) continue;
      const ready = sweep.assets.filter(asset => asset.bytes);
      if (ready.length >= 2) break;
      if (ready.length && !couldReuse(record)) continue;
      if (record.sourceSize && !editorialResolution(record.sourceSize.width, record.sourceSize.height) &&
          !record.alternateFiles?.length && record.medium !== 'digital-artifact') {
        sweep.attempted.add(key);
        countOutcome(audit.outcomes, 'resolution-before-download');
        continue;
      }
      sweep.attempted.add(key);
      tries++;
      sweep.attempts++;
      report.coverAttempts++;
      if (position >= 2) countOutcome(audit.outcomes, 'inspected-below-first-two');
      try {
        const cover = await imageWork.run('cover', async (): Promise<Cover | undefined> => {
          const photo = await this.downloadBest(record, record.alternateFiles?.slice(0, 1) || [], () => {
            if (report.coverAttempts >= fileBudget) return false;
            report.coverAttempts++;
            return true;
          });
          report.coverFiles++;
          if (!photo.bytes) return;
          sweep.downloaded ||= { check: 'research', strength: 'limited', coverSource: record.source };
          if (record.pageContextOnly || !editorialResolution(photo.width, photo.height) && record.medium !== 'digital-artifact') {
            countOutcome(audit.outcomes, record.pageContextOnly ? 'page-context-only' : 'undersized');
            return;
          }
          const jpeg = await visionImage(photo.bytes);
          const vision = await this.model.inspect(subject, photo.evidence, jpeg, false, taste);
          report.coverVision++;
          if (supplemental) countOutcome(audit.outcomes, 'dedicated-inspected');
          if (vision.verdict !== 'consistent' || vision.quality < coverQualityMinimum || record.pageContextOnly) {
            countOutcome(audit.outcomes, vision.verdict === 'consistent' ? 'visual-quality' : 'vision-' + vision.verdict);
            return;
          }
          if (record.relevance !== 'exact' && !record.verifiedContext && !confirmSparseRecord(subject, record, vision.visibleIdentity)) {
            countOutcome(audit.outcomes, 'unconfirmed-subject');
            return;
          }
          photo.evidence.relevance = record.verifiedContext ? 'contextual' : 'exact';
          photo.evidence.vision = true;
          photo.evidence.visualScore = vision.quality;
          photo.evidence.viewpoint = vision.viewpoint;
          photo.evidence.visualFocus = vision.focus || undefined;
          photo.evidence.visualDetail = vision.visibleDetail || undefined;
          photo.evidence.visualEdit = vision.editingNote || undefined;
          if (!photo.evidence.visualType && vision.visualType) photo.evidence.visualType = vision.visualType;
          photo.evidence = preserveArtworkRights(subject, photo.evidence);
          photo.evidence.matchNote += ' ' + vision.detail;
          const resolution = editorialResolution(photo.width, photo.height);
          const native = nativeArtifact(photo.evidence, photo.width, photo.height);
          photo.evidence.fileState = resolution ? 'verified' : native ? 'native' : 'small';
          if (idea.commission.items.length && photo.evidence.relevance === 'exact') photo.evidence.itemSubject = subject.subject;
          const right = imageRights(photo.evidence, true);
          const ready = (resolution || native) && right.status === 'ready';
          const previewBytes = ready || canPreview(photo.evidence) ? await thumbnail(jpeg) : undefined;
          if (sweep.assets.some(asset => asset.checksum === photo.checksum || nearDuplicate(asset.perceptualHash, photo.perceptualHash))) {
            countOutcome(audit.outcomes, 'duplicate-image');
            return;
          }

          countOutcome(audit.outcomes, ready ? 'eligible' : previewBytes ? 'research-preview' : 'preview-withheld');
          const usable = { ...photo, bytes: ready ? photo.bytes : null, preview: previewBytes };
          if (previewBytes && !keep(usable)) {
            countOutcome(audit.outcomes, 'retention-limit');
            return;
          }
          if (previewBytes) {
            audit.previews++;
            sweep.assets.push(usable);
            if (supplemental) countOutcome(audit.outcomes, ready ? 'dedicated-eligible' : 'dedicated-research-preview');
          }
          return { check: ready ? 'ready' : record.verifiedContext ? 'research' : 'exact', strength: ready ? 'strong' : 'promising',
            previewAlt: previewBytes ? photo.evidence.title : undefined, coverCredit: ready ? right.credit : previewBytes ? photo.evidence.creator : undefined,
            coverSource: photo.evidence.source, coverQuality: vision.quality };
        });
        const rank = (item: Cover) => (item.check === 'ready' ? 30 : item.previewAlt ? 12 : 0) + (item.coverQuality || 0);
        if (cover && (!sweep.best || rank(cover) > rank(sweep.best))) sweep.best = cover;
      } catch (error) {
        sweep.unavailable = true;
        countOutcome(audit.outcomes, 'inspection-' + (error instanceof AppError ? error.code : 'failed'));
        if (spendingBlock(error)) { report.inspectionPaused = true; break; }
      }
    }
    const check = sweep.unavailable ? 'unavailable' : sweep.candidates.length ? 'lead' : 'limited';
    return { ...idea, visuals: { ...idea.visuals, ...(sweep.best || sweep.downloaded || { check, strength: 'limited' }),
      readyCount: sweep.assets.filter(asset => asset.bytes).length } };
  }

  private async commissionFrames(request: DiscoveryRequest, report: NonNullable<DiscoveryReport['visualIntake']>,
    scouting?: Awaited<ReturnType<OpenAIEditorial['scout']>>) {
    const outcomes = report.outcomes ||= {};
    const leads = scouting?.leads || [];
    const territories = visualTerritories(request, scouting?.visualQueries, leads);
    const queries = territories.slice(0, 2);
    report.queries = queries.length * 2;
    const prior = new Set((request.history || []).flatMap(item => [item.subject, ...(item.aliases || [])]).map(normalized));
    const usedCovers = new Set((request.history || []).flatMap(item => item.coverSource ? [originalPageKey(item.coverSource)] : []));
    const used = (row: PhotoCandidate) => usedCovers.has(originalPageKey(row.source)) || prior.has(normalized(row.title));
    const sourceReads = new Map<string, Promise<PhotoCandidate[]>>();
    const openSource = (url: string, subject: string) => {
      const key = originalPageKey(url);
      const cached = sourceReads.get(key);
      if (cached) return cached;
      const rows = this.sources.originals(url, subject, true).catch(() => {
        countOutcome(outcomes, 'original-page-failed');
        return [];
      });
      sourceReads.set(key, rows);
      return rows;
    };
    const directHosts = new Set<string>();
    const direct = leads.filter(lead => {
      if (!lead.visualSource || !originalHost(lead.visualSource, lead.subject) || retailImageLead(lead.visualSource)) return false;
      const host = sourceHost(lead.visualSource);
      if (directHosts.has(host) || usedCovers.has(originalPageKey(lead.visualSource))) return false;
      directHosts.add(host);
      return true;
    }).slice(0, 4);
    const catalogue = (query: string) => this.sources.catalogueFrames(query).then(records => {
      countOutcome(outcomes, 'commons-records', records.length);
      return records;
    }).catch(error => { countOutcome(outcomes, 'commons-' + (error instanceof AppError ? error.code : 'unavailable')); return []; });
    const index = (query: string) => this.sources.discoveryImageSources(query, count => countOutcome(outcomes, 'openverse-results', count))
      .then(links => {
        countOutcome(outcomes, 'openverse-source-leads', links.length);
        return Promise.all(links.slice(0, 2).map(link => openSource(link.page, link.title)));
      }).then(rows => {
        const originals = rows.flat();
        countOutcome(outcomes, 'openverse-originals', originals.length);
        return originals;
      }).catch(error => {
        countOutcome(outcomes, 'openverse-' + (error instanceof AppError ? error.code : 'unavailable'));
        return [];
      });
    const results = await Promise.all([
      ...direct.map(lead => openSource(lead.visualSource!, lead.subject).then(rows => {
        countOutcome(outcomes, 'scouted-originals', rows.length);
        return rows;
      })),
      ...queries.flatMap(query => [index(query), catalogue(query)]),
    ]);
    const access = (row: PhotoCandidate) => commissioningAccess(preserveArtworkRights(frameSubject(row), row));
    const usable = (rows: PhotoCandidate[]) => rows.filter(row => !used(row) &&
      (row.description || row.creator && normalized(row.title).split(' ').length >= 3) &&
      !/^(?:img|dsc|pxl|image) ?[0-9 ]+$/i.test(normalized(row.title)) && access(row)).slice(0, 6);
    const candidates = results.map(usable);
    if (new Set(candidates.flatMap(group => group.map(row => originalPageKey(row.source)))).size < 2 && territories[2]) {
      const alternate = await Promise.all([index(territories[2]), catalogue(territories[2])]);
      results.push(...alternate);
      candidates.push(...alternate.map(usable));
      report.queries += alternate.length;
      report.alternateTerritory = true;
    }
    report.records = results.reduce((count, rows) => count + rows.length, 0);
    report.documentedOptions = new Set(candidates.flatMap(group => group.map(row => originalPageKey(row.source)))).size;
    report.priorFrames = results.flat().filter(used).length;
    const ready: AssetWrite[] = [];
    let bytes = 0;
    let reusable = 0;
    const attempted = new Map<string, number>();
    let attemptedFiles = 0;
    const diversified = [0, 1, 2, 3, 4, 5].flatMap(position => candidates.flatMap(rows => rows[position] || []));
    // Give an authorized research image a chance without using the slots for reusable options.
    const previewOption = diversified.find(candidate => access(candidate) === 'preview');
    const rank = [
      ...diversified.filter(candidate => access(candidate) === 'publish').slice(0, 2),
      ...(previewOption ? [previewOption] : []), ...diversified,
    ];
    // Try independent sources first, then return to galleries. One failed
    // thumbnail must not exhaust an entire photographer's series.
    const byFile = new Map<string, PhotoCandidate>();
    for (const row of rank) {
      const file = originalPageKey(row.imageUrl!);
      if (!byFile.has(file) || access(byFile.get(file)!) !== 'publish' && access(row) === 'publish') byFile.set(file, row);
    }
    const seenPages = new Set<string>();
    const first: PhotoCandidate[] = [];
    const companions: PhotoCandidate[] = [];
    for (const row of byFile.values()) {
      const page = originalPageKey(row.source);
      (seenPages.has(page) ? companions : first).push(row);
      seenPages.add(page);
    }
    let paused = false;
    for (const candidate of [...first, ...companions]) {
      const key = originalPageKey(candidate.source);
      if (paused || attemptedFiles >= 8 || reusable >= 4 || bytes >= 6 * 1024 * 1024) break;
      if ((attempted.get(key) || 0) >= (seenPages.size === 1 ? 6 : 3)) continue;
      if (ready.length - reusable >= 2 && access(candidate) === 'preview') continue;
      attempted.set(key, (attempted.get(key) || 0) + 1);
      attemptedFiles++;
      const asset = await imageWork.run('cover', async () => {
        const file = await this.downloadBest(candidate, candidate.alternateFiles?.slice(0, 1) || [], () => true);
        if (!file?.bytes) return null;
        report.downloads++;
        if (!editorialResolution(file.width, file.height)) { countOutcome(outcomes, 'undersized'); return null; }
        if (ready.some(prior => prior.bytes && (prior.checksum === file.checksum || nearDuplicate(prior.perceptualHash, file.perceptualHash)))) {
          countOutcome(outcomes, 'duplicate-before-vision');
          return null;
        }
        const jpeg = await visionImage(file.bytes);
        const inspected = await this.model.inspect(frameSubject(candidate), file.evidence, jpeg, true, request.taste);
        report.vision++;
        if (inspected.verdict !== 'consistent' || inspected.quality < coverQualityMinimum) {
          countOutcome(outcomes, inspected.verdict === 'consistent' ? 'low-quality' : 'vision-' + inspected.verdict);
          return null;
        }
        const evidence = preserveArtworkRights(frameSubject(candidate), { ...file.evidence, visualType: file.evidence.visualType || inspected.visualType || undefined });
        const type = commissioningAccess(evidence);
        if (!type) { countOutcome(outcomes, 'permission-withheld'); return null; }
        const preview = await thumbnail(jpeg);
        return { ...file, preview, bytes: type === 'publish' ? file.bytes : null, evidence: { ...evidence, relevance: 'exact' as const,
          matchNote: 'Vision confirms the original catalogue frame. ' + inspected.detail,
          fileState: 'verified' as const, vision: true, visualScore: inspected.quality, viewpoint: inspected.viewpoint,
          visualFocus: inspected.focus || undefined, visualDetail: inspected.visibleDetail || undefined,
          visualType: file.evidence.visualType || inspected.visualType || undefined, visualEdit: inspected.editingNote || undefined } };
      }).catch(error => {
        if (spendingBlock(error)) {
          if (!ready.length) throw error;
          paused = true;
        }
        countOutcome(outcomes, error instanceof AppError ? error.code : 'download-or-inspection-failed');
        return null;
      });
      if (!asset || ready.some(prior => (prior.bytes || !asset.bytes) && (prior.checksum === asset.checksum || nearDuplicate(prior.perceptualHash, asset.perceptualHash))) ||
          bytes + (asset.bytes?.length || 0) + (asset.preview?.length || 0) > 6 * 1024 * 1024) continue;
      ready.push(asset);
      reusable += Number(Boolean(asset.bytes));
      bytes += (asset.bytes?.length || 0) + (asset.preview?.length || 0);
    }
    report.usable = ready.length;
    report.eligible = reusable;
    report.previews = ready.length - reusable;
    const grouped = new Map<string, AssetWrite[]>();
    for (const asset of ready.sort(frameOrder)) {
      const source = originalPageKey(asset.evidence.source);
      grouped.set(source, [...grouped.get(source) || [], asset]);
    }
    return grouped;
  }

  async discover(request: DiscoveryRequest, onReport?: (report: DiscoveryReport) => void,
    onCover?: (idea: PitchedIdea, asset: AssetWrite) => void) {
    if (!this.research) throw new AppError(503, 'openai_config', 'AI research is unavailable. Configure OPENAI_API_KEY to use live discovery, vision and caption refinement.');
    const start = performance.now();
    const { preset, previous } = request;
    const history = request.history || previous.map(subject => ({ subject }));
    const broad = isBroadBrief(request);
    const eraScoped = Boolean(preset.era.trim());
    const prioritiseFrames = request.preference === 'visual-first' || (broad && request.preference !== 'story-first');
    const report: DiscoveryReport = { version: reviewVersion, broad, widened: false, rawLeads: 0, uniqueLeads: 0, developedLeads: 0,
      screenedOutLeads: 0, scoutFailures: 0, visualLeads: 0, leadSources: 0, grounded: 0, duplicates: 0,
      assessed: 0, passed: 0, held: 0, rejected: 0, excerpts: 0, independentlyVerified: 0, originalsChecked: 0, coverAttempts: 0,
      coverFiles: 0, coverVision: 0, confirmedCovers: 0, eligibleCovers: 0, excellent: 0, elapsedMs: 0,
      scoutMs: 0, developmentMs: 0, reviewMs: 0, feasibilityMs: 0 };
    const pool: ReviewedIdea[] = [];
    let scouted: ScoutLead[] = [];
    const intakeKey = createHash('sha256').update(JSON.stringify(request)).digest('hex');
    for (const [key, item] of this.interrupted) if (item.until <= Date.now()) this.interrupted.delete(key);
    const resumed = this.interrupted.get(intakeKey);
    let commissioned = new Map<string, AssetWrite[]>();
    const checkedSources = new Map<string, string>();
    const attempted = new Set<ScoutLead>();
    const considered: DiscoveryHistory[] = [];
    const sweeps = new Map<ReviewedIdea, CoverSweep>();
    let retainedBytes = 0;
    const coverSweep = (entry: ReviewedIdea) => {
      const found = sweeps.get(entry);
      if (found) return found;
      const state: CoverSweep = { attempts: 0, attempted: new Set(), unavailable: false, assets: [] };
      sweeps.set(entry, state);
      return state;
    };
    const retain = (asset: AssetWrite) => {
      const size = (asset.bytes?.length || 0) + (asset.preview?.length || 0);
      if (retainedBytes + size > 8 * 1024 * 1024) return false;
      retainedBytes += size;
      return true;
    };
    const inspectedFor = (idea: PitchedIdea) => [...new Set([...idea.visuals.leads, ...idea.sources]
      .map(source => originalPageKey(source.url)))].flatMap(key => commissioned.get(key) || [])
      .flatMap(asset => {
        const match = identify(idea, asset.evidence);
        if (match.relevance !== 'exact' || objectAddressInscription(idea, null, asset.evidence.visualDetail || null)) return [];
        const evidence = preserveArtworkRights(match.subject, { ...asset.evidence, visualRelation: match.visualRelation,
          ...(idea.commission.items.length && { itemSubject: match.subject.subject }) });
        const access = commissioningAccess(evidence);
        if (!access || (!asset.bytes || access !== 'publish') && !(asset.preview && canPreview(evidence))) return [];
        return [{ ...asset, evidence, bytes: access === 'publish' ? asset.bytes : null }];
      }).sort(frameOrder);
    const attachCommissioned = (entry: ReviewedIdea) => {
      const sweep = coverSweep(entry);
      for (const asset of inspectedFor(entry.idea)) {
        if (sweep.assets.length >= 4 || sweep.assets.some(item => item.checksum === asset.checksum ||
            nearDuplicate(item.perceptualHash, asset.perceptualHash)) || !retain(asset)) continue;
        sweep.assets.push(asset);
      }
      const [proof] = sweep.assets;
      if (!proof) return;
      const ready = Boolean(proof.bytes);
      const cover: Cover = { check: ready ? 'ready' : 'exact', strength: ready ? 'strong' : 'promising', readyCount: sweep.assets.filter(asset => asset.bytes).length,
        coverSource: proof.evidence.source, coverQuality: proof.evidence.visualScore,
        coverCredit: ready ? imageRights(proof.evidence, true).credit : proof.evidence.creator,
        previewAlt: proof.preview ? proof.evidence.title : undefined };
      entry.idea = { ...entry.idea, visuals: { ...entry.idea.visuals, ...cover } };
      sweep.best = cover;
      if (report.visualIntake) report.visualIntake.reused += sweep.assets.length;
    };
    const assessCovers = async (entries: ReviewedIdea[], budget: number) => {
      const phaseStarted = performance.now();
      const pending = entries.filter(entry => {
        const state = coverSweep(entry);
        return state.attempts < 4 && state.assets.filter(asset => asset.bytes).length < 2 &&
          (!state.candidates || state.candidates.some(({ photo }) => !state.attempted.has(originalPageKey(photo.imageUrl!))));
      });
      for (let index = 0; index < pending.length; index += 2) {
        if (report.coverAttempts >= budget) break;
        const share = Math.min(4, Math.max(1, Math.ceil((budget - report.coverAttempts) / (pending.length - index))));
        await Promise.all(pending.slice(index, index + 2).map(async entry => {
          const state = coverSweep(entry);
          if (!state.candidates) report.originalsChecked++;
          entry.idea = await this.assessCover(entry.idea, preset, report, budget, share, state, retain, request.taste);
        }));
      }
      report.feasibilityMs += Math.round(performance.now() - phaseStarted);
    };
    const run = async (widen?: Widening, framesOnly = false) => {
      const seen = [...considered, ...history];
      const available = scouted.filter(lead => !attempted.has(lead));
      const anchored = widen ? [] : available.filter(lead => lead.visualSource && commissioned.has(originalPageKey(lead.visualSource))).slice(0, 3);
      const limit = widen ? 8 : broad ? 15 : 10;
      const selectedLeads = framesOnly ? anchored : [...anchored,
        ...developmentLeads(available.filter(lead => !anchored.includes(lead)), limit - anchored.length, broad, widen)];
      if (framesOnly && !selectedLeads.length) return;
      for (const lead of selectedLeads) attempted.add(lead);
      report.developedLeads += selectedLeads.length;
      const began = performance.now();
      // Read original entries before commissioning. Reuse these bounded excerpts for the independent review.
      for (let cursor = 0; cursor < selectedLeads.length; cursor += 4) {
        await Promise.all(selectedLeads.slice(cursor, cursor + 4).map(async lead => {
          const excerpt = await this.sources.support(lead.source, lead.subject + ' ' + lead.detail).catch(() => null);
          if (excerpt) checkedSources.set(lead.source, excerpt);
        }));
      }
      const excerpts = selectedLeads.flatMap(lead => {
        const excerpt = checkedSources.get(lead.source);
        return excerpt ? [{ url: lead.source, excerpt: excerpt.slice(0, 870) }] : [];
      });
      const allowSearch = !this.model.searchPaused() && (anchored.length > 0 || excerpts.length < (broad ? 5 : 3) || Boolean(widen?.needsReusableCover && selectedLeads.length < 5));
      const pitches = await this.model.discover({
        ...request, history: seen, previous: [...new Set([...seen.map(item => item.subject), ...previous])],
      }, broad, widen, { leads: selectedLeads, limit: framesOnly ? anchored.length : widen ? 4 : broad ? reviewBatchSize : 6, allowSearch, excerpts,
        framesOnly, frames: anchored.flatMap(lead => {
          const asset = lead.visualSource && commissioned.get(originalPageKey(lead.visualSource))?.[0];
          return asset ? [{ source: asset.evidence.source, title: asset.evidence.title, date: asset.evidence.date,
            observation: asset.evidence.visualDetail || asset.evidence.matchNote }] : [];
        }) });
      report.developmentMs += Math.round(performance.now() - began);
      report.grounded += pitches.length;
      const inspected = new Map(pitches.map(idea => [idea, inspectedFor(idea)[0]]));
      const assetLed = (idea: PitchedIdea) => Boolean(inspected.get(idea));
      if (report.visualIntake) report.visualIntake.pitched += pitches.filter(assetLed).length;
      report.visualLeads += pitches.filter(idea => idea.visuals.leads.length > 0).length;
      const fresh: PitchedIdea[] = [];
      for (const idea of pitches) {
        if (seen.some(prior => repeatedStory(idea, prior)) || considered.some(prior => repeatedStory(idea, prior))) continue;
        fresh.push(idea);
        considered.push(historyForIdea(idea));
      }
      report.duplicates += pitches.length - fresh.length;
      if (!fresh.length) return;

      const reviewStarted = performance.now();
      const candidates: ReviewCandidate[] = await Promise.all(fresh.map(async (idea, index) => {
        const photo = inspected.get(idea)?.evidence;
        return {
          id: index + 1, idea,
          evidence: await Promise.all(idea.commission.sketch.hingeSources.map(async url => ({
            url, excerpt: checkedSources.get(url) || await this.sources.support(url, idea.subject + ' ' + idea.commission.sketch.revelation).catch(() => null),
          }))),
          inspectedFrame: photo && { source: photo.source, title: photo.title, creator: photo.creator, date: photo.date,
            observation: photo.visualDetail || photo.matchNote },
        };
      }));
      report.excerpts += candidates.reduce((count, item) => count + item.evidence.filter(source => source.excerpt).length, 0);
      let assessments: IndependentAssessment[];
      try {
        assessments = await this.model.review(candidates, { ...request, history: seen }, broad);
      } catch (error) {
        if (spendingBlock(error)) throw error;
        const detail = error instanceof AppError ? ' ' + error.message : '';
        throw new AppError(502, 'editorial_review_unavailable', 'Independent editorial review is unavailable.' + detail);
      } finally {
        report.reviewMs += Math.round(performance.now() - reviewStarted);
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
        const result = reviewResult(candidate, assessment, broad);
        if (result.decision === 'PASS') {
          const authority = [...candidate.idea.sources.map(item => item.evidence), ...candidate.evidence.flatMap(item => item.excerpt || [])];
          if (unsupportedClaims(candidate.idea.title + ' ' + candidate.idea.commission.pitch, authority).length) {
            report.rejected++;
            continue;
          }
          report.passed++;
          if (report.visualIntake && assetLed(candidate.idea)) report.visualIntake.passed++;
          if (result.standout) report.excellent++;
          if (assessment?.verifiedBySearch) report.independentlyVerified++;
          const { idea } = candidate;
          const hingeSources = [...new Set([result.source, ...idea.commission.sketch.hingeSources])].slice(0, 2);
          const sketch = { ...idea.commission.sketch, ...assessment?.classification, hingeSources };
          const { note, leads } = idea.visuals;
          accepted.push({ idea: { ...idea, commission: { ...idea.commission, sketch }, visuals: { note, leads, strength: 'limited' } },
            score: result.score, standout: result.standout });
        } else if (result.decision === 'HOLD') report.held++;
        else report.rejected++;
      }
      // Already inspected frames can influence ranking only after independent review.
      accepted.forEach(attachCommissioned);
      const proposed = selectIdeas([...pool, ...accepted], history, broad, eraScoped, prioritiseFrames).filter(entry => accepted.includes(entry));
      const backups = selectIdeas(accepted, seen, broad, eraScoped, prioritiseFrames);
      pool.push(...accepted);
      if (!framesOnly) await assessCovers([...new Set([...proposed, ...backups])].slice(0, widen ? 4 : shortlistSize), widen ? 10 : 7);
    };

    try {
      const scoutingStarted = performance.now();
      const plans = scoutingPlans({ ...request, history }, broad);
      const visual = prioritiseFrames ? report.visualIntake = { queries: 0, records: 0, downloads: 0, vision: 0,
        usable: 0, pitched: 0, passed: 0, reused: 0 } : undefined;
      const searches = plans.map(plan => this.model.scout({ ...request, history }, plan, broad));
      const visualScout = plans.findIndex(plan => plan.pathways.includes('image-first'));
      const [intake, frames] = await Promise.all([
        Promise.allSettled(searches),
        resumed ? Promise.resolve(resumed.frames) : visual ? searches[visualScout].then(
          scouting => this.commissionFrames({ ...request, history }, visual, scouting),
          error => spendingBlock(error) ? new Map<string, AssetWrite[]>() : this.commissionFrames({ ...request, history }, visual),
        )
          : Promise.resolve(new Map<string, AssetWrite[]>()),
      ]);
      const blockedScout = intake.find(result => result.status === 'rejected' && spendingBlock(result.reason));
      if (blockedScout?.status === 'rejected' && intake.every(result => result.status === 'rejected')) throw blockedScout.reason;
      commissioned = frames;
      if (resumed) report.resumedFrames = [...frames.values()].flat().length;
      else if (frames.size && request.brandId) {
        if (this.interrupted.size >= 2) this.interrupted.delete(this.interrupted.keys().next().value!);
        this.interrupted.set(intakeKey, { frames, until: Date.now() + 15 * 60_000 });
      }
      // Already inspected originals go straight to commissioning. A scouting call
      // shouldn't have to rediscover their URLs or give up another research pathway.
      const visualLeads: ScoutLead[] = [...commissioned.values()].map(([{ evidence }]) => ({
        source: evidence.source, visualSource: evidence.source, subject: evidence.title.slice(0, 150), family: evidence.title.slice(0, 110),
        detail: (evidence.description || evidence.title).slice(0, 250), visual: (evidence.visualDetail || evidence.title).slice(0, 180),
        pillar: evidence.visualType === 'film-still' ? 'film' : evidence.medium === 'digital-artifact' ? 'digital-life' : 'photography',
        era: 'evergreen', mechanism: 'visual-find', pathway: 'image-first',
      }));
      if (this.model.searchPaused()) {
        const publicPages = [...new Set(plans.flatMap(plan => plan.sources.filter(source => source.access !== 'index-only' &&
          source.retrieval === 'public-articles').slice(0, 3).map(source => source.url)))];
        const material = (await Promise.all(publicPages.map(url => this.sources.channel(url).catch(() => [])))).flat().slice(0, 28);
        if (material.length) {
          const fallback = { pathways: ['story-first', 'creator-first'] as const, pillars: [], limit: 15, sources: [] };
          intake.push(...await Promise.allSettled([this.model.scout({ ...request, history }, fallback, broad, material)]));
        }
        if (!visualLeads.length && !intake.some(result => result.status === 'fulfilled' && result.value.leads.length)) {
          const upstream = intake.find(result => result.status === 'rejected');
          if (upstream?.status === 'rejected') throw upstream.reason;
        }
      }
      const leads = [...visualLeads, ...intake.flatMap(result => result.status === 'fulfilled' ? result.value.leads : [])];
      report.citedLeads = leads.length;
      scouted = screenLeads(leads, history);
      if (scouted.length < (broad ? 6 : 3)) {
        const next = screenLeads(intake.flatMap(result => result.status === 'fulfilled' ? result.value.directCandidates || [] : []), history);
        const tried = new Set(leads.map(lead => originalPageKey(lead.source)));
        const alternatives = next.filter(lead => {
          const key = originalPageKey(lead.source);
          if (tried.has(key)) return false;
          tried.add(key);
          return true;
        }).slice(0, 5);
        const verified = (await Promise.all(alternatives.map(async lead => {
          const excerpt = await this.sources.support(lead.source, lead.subject + ' ' + lead.detail).catch(() => null);
          const anchors = [...new Set(normalized(lead.subject).split(' '))].filter(part => part.length >= 4);
          const words = new Set(normalized(excerpt || '').split(' '));
          if (!excerpt || !anchors.length || anchors.filter(part => words.has(part)).length < Math.min(2, anchors.length)) return [];
          checkedSources.set(lead.source, excerpt);
          return [lead];
        }))).flat();
        report.sourceRecoveredLeads = verified.length;
        scouted = screenLeads([...leads, ...verified], history);
      }
      report.rawLeads = intake.reduce((total, result) => total + (result.status === 'fulfilled' ? result.value.raw : 0), visualLeads.length);
      report.scoutFailures = intake.filter(result => result.status === 'rejected').length;
      report.uniqueLeads = scouted.length;
      report.screenedOutLeads = Math.max(0, report.rawLeads - scouted.length);
      report.leadSources = new Set(scouted.map(lead => sourceHost(lead.source))).size;
      report.pathways = sourcePathways(scouted);
      if (report.visualIntake) {
        report.picturedScoutLeads = scouted.filter(lead => lead.visualSource && commissioned.has(originalPageKey(lead.visualSource))).length;
      }
      report.scoutMs = Math.round(performance.now() - scoutingStarted);
      const hasImageBrief = Boolean(report.picturedScoutLeads);
      const framesOnly = hasImageBrief && scouted.every(lead => lead.visualSource && commissioned.has(originalPageKey(lead.visualSource)));
      await run(undefined, framesOnly);
      const firstShortlist = selectIdeas(pool, history, broad, eraScoped, prioritiseFrames);
      const missing = wideningFor(firstShortlist, broad, eraScoped, prioritiseFrames);
      if (missing && (!hasImageBrief || firstShortlist.length < 4 || missing.needsReusableCover && scouted.some(lead => !attempted.has(lead)))) {
        report.widened = true;
        try { await run(missing); }
        catch (error) {
          report.wideningError = error instanceof AppError ? error.code : 'unexpected';
          if (!pool.length) throw error;
        }
      }
      const selected = selectIdeas(pool, history, broad, eraScoped, prioritiseFrames);
      report.diversity = batchDiversity(selected);
      if (!selected.length) {
        if (!report.grounded) throw new AppError(422, 'no_grounded_ideas', 'No researched pitch had a supported factual detail. Try a narrower brief or add an original source.');
        if (report.duplicates === report.grounded) {
          throw new AppError(422, 'repeated_ideas', 'Research returned topics already in this workspace. Try a different scene, creator or timeframe.');
        }
        throw new AppError(422, 'editorial_no_pass', 'No pitch passed editorial review. Try a more specific subject with an accessible original source and a clear visual angle.');
      }
      // The widened source mix can make an earlier reviewed pitch a better fit.
      await assessCovers(selected, 12);
      const final = selectIdeas(pool, history, broad, eraScoped, prioritiseFrames);
      report.diversity = batchDiversity(final);
      report.confirmedCovers = pool.filter(entry => sweeps.get(entry)?.best).length;
      report.eligibleCovers = pool.filter(entry => entry.idea.visuals.check === 'ready').length;
      report.shortlistEligible = final.filter(entry => (entry.idea.visuals.readyCount || 0) > 0).length;
      report.shortlistWithAlternatives = final.filter(entry => (entry.idea.visuals.readyCount || 0) > 1).length;
      this.interrupted.delete(intakeKey);
      return final.map(entry => {
        for (const asset of coverSweep(entry).assets) onCover?.(entry.idea, asset);
        return entry.idea;
      });
    } finally {
      report.elapsedMs = Math.round(performance.now() - start);
      onReport?.(report);
      console.info(JSON.stringify({ operation: 'editorial_selection', ...report }));
    }
  }

  async photos(story: Story, direction: string, example: PhotoEvidence | undefined, options: PhotoRunOptions | number = {}) {
    const started = performance.now();
    const { imageLimit = 14, known, onAsset, onProgress, taste, mode, trace, prior = [] } = typeof options === 'number' ? { imageLimit: options } : options;
    const subjects = subjectsFor(story.idea);
    const sourceLink = /^https?:\/\/\S+$/i.test(direction.trim()) ? direction.trim() : '';
    const opensOriginal = (url: string) => originalHost(url, story.idea.subject) && !retailImageLead(url);
    if (sourceLink && !originalHost(sourceLink, story.idea.subject)) {
      throw new AppError(400, 'unsafe_source', 'Enter the public HTTPS page for the photographer, gallery or catalogue item.');
    }
    const local = story.preset.researchLanguages.includes('pt-BR');
    const plans = subjects.map(subject => visualSearchPlan(subject, local));
    const existingRoles = new Set(prior.map(visualRole));
    const missing = prior.length ? [
      !existingRoles.has('In use') && 'A documented person using or interacting with the subject',
      !existingRoles.has('Setting') && 'The subject situated in a recognizable cultural setting',
      !existingRoles.has('Detail') && 'A meaningful close detail or original piece of evidence',
    ].filter((role): role is string => Boolean(role)) : [];
    const shots = [...new Set([...missing, ...plans.flatMap(plan => plan.shots)])].slice(0, 5);
    const queries = sourceLink ? [sourceLink] : [...new Set([...plans.map(plan => plan.query), ...subjects.flatMap(subject => photoQueries(subject, direction || story.direction, example, story.preset)
      .slice(0, subjects.length > 1 ? 2 : 7))])];
    const primary = subjects[0];
    const named = namedVisualSubject(primary);
    const byline = example?.creator || story.idea.commission?.sketch?.imageMaker || undefined;
    const indexes: NonNullable<ResearchFeedback['indexes']> = [];
    const indexHints = new Map<string, IndexHint[]>();
    const noteHints = (hints: IndexHint[]) => {
      for (const hint of hints) {
        if (!hint.file || !hint.dimensions) continue;
        const key = originalPageKey(hint.landing);
        const previous = indexHints.get(key) || [];
        if (!previous.some(item => item.file === hint.file)) indexHints.set(key, [...previous, hint]);
      }
    };
    const lookup = async (provider: ImageSearchProvider, query: ImageSearchQuery, subject: string, aliases: string[]) => {
      const start = performance.now();
      let results = 0;
      let pages = 0;
      let outcome = 'ok';
      try {
        const links = await this.sources.searchImages(provider, query, subject, noteHints, count => { results = count; }, aliases, trace);
        pages = links.length;
        return links;
      } catch (error) {
        outcome = error instanceof AppError ? error.code : 'image_search_unavailable';
        throw error;
      } finally { indexes.push({ provider: provider.name, results, pages, outcome, ms: Math.round(performance.now() - start) }); }
    };
    const aliases = [...new Set(subjects.flatMap((subject, index) => [plans[index].identity, ...plans[index].secondaryNames,
      ...(!namedVisualSubject(subject) ? [subject.subject, ...subject.aliases] : [])]))].slice(0, 10);
    const initial = story.idea.visuals.leads.map(lead => lead.url).filter(opensOriginal);
    const citations = [...new Set([...(story.idea.commission?.sketch?.hingeSources || []), ...story.idea.sources.map(source => source.url)])];
    const firstHand = citations.filter(opensOriginal).slice(0, 4);
    const checkedCover = [...new Set([example?.source, story.idea.visuals.coverSource].filter((url): url is string => Boolean(url)))];
    const verified = new Set(known?.map(originalPageKey) || []);
    const matchesKnown = (photo: PhotoCandidate) => [photo.imageUrl!, ...photo.alternateFiles || []].some(url => verified.has(originalPageKey(url)));
    const promisingToClear = (photo: PhotoCandidate) => !matchesKnown(photo) &&
      (photo.relevance === 'exact' || photo.verifiedContext) && imageRights({ ...photo, relevance: 'exact' }, true).status === 'ready' &&
      (!photo.sourceSize || editorialResolution(photo.sourceSize.width, photo.sourceSize.height) || Boolean(photo.alternateFiles?.length) ||
        photo.medium === 'digital-artifact');
    const reading = new Map<string, Promise<PhotoCandidate[]>>();
    const open = (page: string) => {
      const key = originalPageKey(page);
      let records = reading.get(key);
      if (!records) {
        records = this.sources.originals(page, plans[0].identity, true, aliases);
        reading.set(key, records);
      }
      return records;
    };
    const hasLocalChoice = async (catalogued: PhotoCandidate[]) => {
      if (direction || (example && mode !== 'prepare')) return false;
      const existing = await Promise.allSettled([...new Set([...checkedCover, ...initial, ...firstHand])].slice(0, 2).map(open));
      const clearable = [...catalogued, ...existing.flatMap(row => row.status === 'fulfilled' ? row.value : [])]
        .filter(photo => {
          if (!photo.imageUrl) return false;
          const candidate = this.classifyOriginal(story.idea, photo).photo;
          return promisingToClear(candidate) || named?.kind === 'film' && candidate.relevance === 'exact' &&
            candidate.visualType === 'film-still' && !matchesKnown(candidate);
        });
      return new Set(clearable.map(photo => originalPageKey(photo.imageUrl!))).size >= 3;
    };
    const catalogueFirst = subjects.length === 1 && !direction && (!example || mode === 'prepare') && ['object', 'artwork'].includes(primary.kind);
    const catalogued = catalogueFirst ? this.sources.reusableCatalogue(primary, local, true, trace).catch(() => []) : Promise.resolve([]);
    const seed = !sourceLink && (example?.source || story.idea.visuals.coverSource);
    const neighbours = seed ? this.sources.neighbouringFrames(seed).catch(() => []) : Promise.resolve([]);
    const tasks = sourceLink ? [] : [
      { name: 'AI source search', run: this.model.searchPaused()
        ? Promise.resolve([] as string[]) : catalogued.then(hasLocalChoice).then(enough => enough
          ? [] : this.model.leads(story, queries, direction, example, taste, shots).then(leads => leads.map(lead => lead.url))) },
      ...subjects.map(subject => ({ name: 'Original archive catalogue', run: this.sources.searchArchive(subject, story.preset) })),
      ...plans.slice(0, 3).map((plan) => ({ name: 'Openverse source index', run: this.sources.searchIndex(
        plan.query, plan.identity, undefined, noteHints, plan.secondaryNames, trace,
      ) })),
      ...(byline || (primary.aliases[0] && plans[0].query !== visualIdentity(primary)) ? [{ name: 'Creator and alias index', run: this.sources.searchIndex(
        plans[0].identity, plans[0].identity, byline, noteHints, plans[0].secondaryNames, trace,
      ) }] : []),
    ];
    const found = await Promise.allSettled(tasks.map(task => task.run));
    if (trace) for (const [index, result] of found.entries()) {
      const provider = tasks[index].name;
      if (result.status === 'rejected') trace({ stage: 'search', provider,
        outcome: result.reason instanceof AppError ? result.reason.code : 'request-failed' });
      else if (!result.value.length) trace({ stage: 'search', provider, outcome: 'empty' });
      else for (const source of result.value) trace({ stage: 'search', provider, outcome: 'returned', source });
    }
    const unavailable = found.flatMap((result, i) => result.status === 'rejected' ? [tasks[i].name] : []);
    const grounded = found.map(result => result.status === 'fulfilled' ? result.value : []);
    const remembered = [...new Set(prior.map(photo => photo.source).filter(opensOriginal))].slice(0, 3);
    const queues = sourceLink ? [[sourceLink]] : [checkedCover, initial, firstHand, grounded[0], ...grounded.slice(1), remembered,
      story.idea.commission?.items.flatMap(item => item.evidenceUrls) || []];
    const pages = new Set<string>();
    const canonicalPages = new Set<string>();
    const addPage = (url: string) => {
      if (url !== sourceLink && !opensOriginal(url)) {
        trace?.({ stage: 'page', outcome: 'source-filter', source: url });
        return;
      }
      const key = originalPageKey(url);
      if (canonicalPages.has(key)) return;
      canonicalPages.add(key);
      pages.add(url);
    };
    for (let i = 0; i < 6 && pages.size < 16; i++) {
      for (const queue of queues) {
        if (queue[i]) addPage(queue[i]);
        if (pages.size >= 16) break;
      }
    }
    if (trace) for (const source of new Set(queues.flat())) {
      if (opensOriginal(source) && !canonicalPages.has(originalPageKey(source))) trace({ stage: 'page', outcome: 'source-budget', source });
    }
    const stages: NonNullable<ResearchFeedback['stages']> = {
      pageFailures: 0, records: 0, downloaded: 0, imageFailures: 0, undersized: 0, visionChecks: 0, visionFailures: 0, exact: 0, ready: 0,
    };
    const results: AssetWrite[] = [];
    const indexedFiles = new Set<string>();
    let indexContribution: NonNullable<ResearchFeedback['indexes']>[number] | undefined;
    const save = (asset: AssetWrite) => {
      const verifiedFile = ['small', 'native', 'verified'].includes(asset.evidence.fileState || '');
      const eligible = imageRights(asset.evidence, Boolean(asset.bytes)).status === 'ready';
      if (indexContribution && asset.evidence.imageUrl && indexedFiles.has(originalPageKey(asset.evidence.imageUrl))) {
        if (verifiedFile) indexContribution.matched = (indexContribution.matched || 0) + 1;
        if (asset.preview) indexContribution.previews = (indexContribution.previews || 0) + 1;
        if (eligible) indexContribution.eligible = (indexContribution.eligible || 0) + 1;
        if (verifiedFile && asset.evidence.vision && asset.evidence.visualScore >= 7)
          indexContribution.strong = (indexContribution.strong || 0) + 1;
        if (asset.checksum) indexContribution.downloaded = (indexContribution.downloaded || 0) + 1;
      }
      if (verifiedFile && asset.evidence.visualRelation?.role === 'supporting') stages.supporting = (stages.supporting || 0) + 1;
      else if (verifiedFile && asset.evidence.visualRelation?.role === 'reference') stages.references = (stages.references || 0) + 1;
      else if (verifiedFile && asset.evidence.relevance === 'exact') stages.exact++;
      if (verifiedFile && asset.evidence.relevance === 'contextual') {
        stages.contextual = (stages.contextual || 0) + 1;
        if (!asset.evidence.verifiedContext) stages.contextOnly = (stages.contextOnly || 0) + 1;
      }
      if (asset.evidence.relevance === 'rejected') stages.rejected = (stages.rejected || 0) + 1;
      if (asset.preview) stages.previews = (stages.previews || 0) + 1;
      if (eligible) stages.ready++;
      else if (asset.evidence.visualRelation?.role !== 'reference' && (asset.evidence.fileState === 'verified' || asset.evidence.fileState === 'native') &&
          (asset.evidence.relevance === 'exact' || Boolean(asset.evidence.verifiedContext))) stages.reuseBlocked = (stages.reuseBlocked || 0) + 1;
      if (trace) {
        const { evidence } = asset;
        const rights = imageRights(evidence, Boolean(asset.bytes));
        trace({ stage: 'result', outcome: rights.status, source: evidence.source, file: evidence.imageUrl || undefined,
          detail: [evidence.fileState, evidence.relevance, rights.reason].filter(Boolean).join(' · ') });
      }
      if (onAsset) onAsset(asset);
      else results.push(asset);
    };
    const originals = new Map<string, { photo: PhotoCandidate; subject: Idea }>();
    const sourceNotes = new Map([...story.idea.sources.filter(item => originalHost(item.url, story.idea.subject)).map(item => [originalPageKey(item.url), item.title] as const),
      ...initial.map(url => [originalPageKey(url), 'Original source for ' + visualIdentity(primary)] as const),
      ...(sourceLink ? [[originalPageKey(sourceLink), 'Submitted original source'] as const] : [])]);
    const urls = [...pages];
    const rememberOriginal = (original: PhotoCandidate, hints: IndexHint[] = []) => {
      if (!original.imageUrl) return;
      const { subject, photo, indexedSize } = this.classifyOriginal(story.idea, original, hints);
      trace?.({ stage: 'record', outcome: photo.relevance, source: photo.source, file: original.imageUrl, detail: photo.matchNote });
      if (indexedSize) stages.visualIndexMatches = (stages.visualIndexMatches || 0) + 1;
      const { relevance } = photo;
      const key = originalPageKey(original.imageUrl);
      const prior = originals.get(key)?.photo;
      if (!prior || (prior.relevance !== 'exact' && relevance === 'exact') ||
          (prior.rights.kind === 'lead' && photo.rights.kind !== 'lead' && relevance === prior.relevance)) {
        originals.set(key, { photo, subject });
      }
    };
    const readPages = async (urls: string[]) => {
      for (let offset = 0; offset < urls.length; offset += 3) {
        const opened = await Promise.allSettled(urls.slice(offset, offset + 3).map(open));
        for (const [index, result] of opened.entries()) {
          const page = urls[offset + index];
          const sourceNote = sourceNotes.get(originalPageKey(page));
          if (result.status === 'rejected') {
            stages.pageFailures++;
            trace?.({ stage: 'page', source: page, outcome: result.reason instanceof AppError ? result.reason.code : 'request-failed' });
            if (sourceNote) save(declinedPhoto(originalReference(page, sourceNote, 'This original source could not be opened. Use the original link to check access.', true)));
            continue;
          }
          trace?.({ stage: 'page', source: page, outcome: result.value.length ? 'read' : 'no-original', detail: String(result.value.length) });
          if (!result.value.length) {
            stages.noOriginal = (stages.noOriginal || 0) + 1;
            if (sourceNote) save(declinedPhoto(originalReference(page, sourceNote, 'The source was reachable without an identifiable public image file.')));
          }
          for (const record of result.value) {
            const original = sourceLink && result.value.length === 1 && originalPageKey(record.source) === originalPageKey(sourceLink)
              ? await this.sources.matchSubmittedCatalogueItem(story.idea, record) : record;
            const hints = [...(indexHints.get(originalPageKey(urls[offset + index])) || []),
              ...(indexHints.get(originalPageKey(original.source)) || [])];
            rememberOriginal(original, hints);
          }
        }
      }
    };
    await readPages(urls);
    const earlyRecords = await catalogued;
    if (earlyRecords.length) stages.catalogueMatches = earlyRecords.length;
    for (const record of earlyRecords) rememberOriginal(record);
    for (const record of await neighbours) rememberOriginal(record);
    const originalChoices = () => [...originals.values()].filter(({ photo }) => promisingToClear(photo)).length;
    if (!sourceLink && !catalogueFirst && subjects.length === 1 && originalChoices() < 2) {
      const records = await this.sources.reusableCatalogue(primary, local, true, trace).catch(() => { unavailable.push('Reusable visual catalogue'); return []; });
      if (records.length) stages.catalogueMatches = records.length;
      for (const record of records) rememberOriginal(record);
    }
    const mediaLead = !sourceLink && subjects.length === 1 && citations.find(url => encyclopediaMediaLead(url, aliases));
    if (mediaLead && pages.size < 16 && originalChoices() < 2) {
      pages.add(mediaLead);
      canonicalPages.add(originalPageKey(mediaLead));
      await readPages([mediaLead]);
    }
    const dedicated = this.sources.dedicated;
    if (dedicated && !sourceLink && originalChoices() < 3) {
      try {
        const language = local ? 'pt-BR' : story.preset.researchLanguages[0];
        const creator = mode !== 'prepare' && example?.creditRole !== 'courtesy' ? example?.creator : undefined;
        const links = await lookup(dedicated, { query: plans[0].dedicatedQuery, language, creator },
          plans[0].identity, plans[0].secondaryNames);
        const alternatives = links.filter(page => opensOriginal(page) && !canonicalPages.has(originalPageKey(page)));
        const additional = alternatives.slice(0, 3);
        if (trace) for (const source of alternatives.slice(3)) trace({ stage: 'page', outcome: 'supplemental-source-budget', source });
        for (const page of additional) {
          addPage(page);
          sourceNotes.set(originalPageKey(page), 'Indexed source lead for ' + visualIdentity(primary));
        }
        const existingFiles = new Set(originals.keys());
        await readPages(additional);
        indexContribution = indexes.at(-1);
        const added = [...originals].filter(([key]) => !existingFiles.has(key));
        if (indexContribution) Object.assign(indexContribution, { originals: added.length, matched: 0, previews: 0, eligible: 0 });
        for (const [key, { photo }] of added) for (const file of [key, ...photo.alternateFiles || []]) indexedFiles.add(originalPageKey(file));
      } catch { unavailable.push('Dedicated image search'); }
    }
    if (!pages.size && !originals.size && unavailable.length >= found.length) {
      throw new AppError(503, 'photo_research_unavailable', 'Original photo research is unavailable. Retry or add a documented original source.');
    }
    stages.records = originals.size;
    const classified = orderPhotoCandidates([...originals.values()].filter(({ photo }) => !matchesKnown(photo)), story.idea.visuals.coverSource);
    stages.knownFiles = originals.size - classified.length;
    stages.origins = new Set(classified.map(({ photo }) => sourceHost(photo.source))).size;
    const tooSmall = ({ photo, subject }: typeof classified[number]) => Boolean(photo.sourceSize && !photo.alternateFiles?.length &&
      !editorialResolution(photo.sourceSize.width, photo.sourceSize.height) && photo.medium !== 'digital-artifact' &&
      !concernsDigitalArtifact(subject) && !photo.previewAllowed && !photo.rights.preview && !studySize(photo, photo.sourceSize.width, photo.sourceSize.height));
    const viable = classified.filter(item => item.photo.relevance !== 'rejected' && !item.photo.pageContextOnly && !tooSmall(item));
    stages.skippedSmall = classified.filter(tooSmall).length;
    const identifiable = viable.filter(({ photo }) => photo.relevance === 'exact' || photo.relevance === 'contextual');
    stages.matchingRecords = identifiable.length;
    const sparseLimit = identifiable.length ? Math.min(2, Math.max(0, imageLimit - 1)) : Math.min(4, imageLimit);
    const sparse = viable.filter(({ photo }) => photo.relevance === 'uncertain' &&
      (sourceNotes.has(originalPageKey(photo.source)) || (photo.sourceTitle && photo.visualType) ||
      normalized(photo.title + ' ' + photo.description).includes(normalized(visualIdentity(primary))))).slice(0, sparseLimit);
    const perItem = subjects.length > 1 ? subjects.flatMap(subject => identifiable.find(candidate => candidate.subject.subject === subject.subject) || []) : [];
    const perPage = new Map<string, number>();
    const galleryOverflow: typeof classified = [];
    const candidates = [...new Set([...perItem, ...identifiable, ...sparse])].filter(entry => {
      const { photo } = entry;
      const key = originalPageKey(photo.source);
      const count = perPage.get(key) || 0;
      const orderedCollection = Boolean(photo.documentedCollection && photo.catalogueItem);
      const limit = orderedCollection ? 7 : photo.productionTitle ? 3 : 4;
      if (count >= limit) {
        if (photo.relevance === 'exact' && (couldReuse(photo) || canPreview(photo))) galleryOverflow.push(entry);
        return false;
      }
      perPage.set(key, count + 1);
      return true;
    }).slice(0, imageLimit);
    // Source diversity is a first pass, not a hard cut. Use spare capacity
    // for strong alternatives, within the same download and vision limits.
    candidates.push(...galleryOverflow.slice(0, Math.max(0, imageLimit - candidates.length)));
    if (trace) for (const entry of originals.values()) {
      const { photo } = entry;
      const outcome = matchesKnown(photo) ? 'already-saved' : candidates.includes(entry) ? 'selected'
        : photo.pageContextOnly ? 'page-context-only' : photo.relevance === 'rejected' ? 'rejected'
          : tooSmall(entry) ? 'resolution-filter' : photo.relevance === 'uncertain' && !sparse.includes(entry)
            ? 'insufficient-identity-or-sparse-limit' : 'page-or-download-limit';
      trace({ stage: 'queue', outcome, source: photo.source, file: photo.imageUrl || undefined });
    }
    stages.candidateRecords = candidates.length;
    onProgress?.(0, candidates.length);
    const fingerprints = typeof options === 'number' ? [] : [...options.fingerprints || []];
    let completed = 0;
    const variantLimit = Math.min(6, imageLimit);
    for (const { photo, subject } of candidates) {
      let inspected: AssetWrite | null;
      try {
        inspected = await imageWork.run('research', async () => {
        const alternates = (photo.alternateFiles || []).filter(file => !verified.has(originalPageKey(file))).slice(0, 2);
        const image = await this.downloadBest(photo, alternates, () => {
          if ((stages.variantFetches || 0) >= variantLimit) return false;
          stages.variantFetches = (stages.variantFetches || 0) + 1;
          return true;
        }, trace);
        stages.downloaded++;
        if (!photo.catalogueItem && fingerprints.some(item => item.imageUrl !== photo.imageUrl &&
            (item.checksum && item.checksum === image.checksum || nearDuplicate(item.perceptualHash, image.perceptualHash)))) {
          trace?.({ stage: 'vision', outcome: 'duplicate-before-vision', source: photo.source });
          return null;
        }
        const small = !editorialResolution(image.width, image.height);
        if (small) stages.undersized++;
        if (this.vision && image.bytes && (!small || photo.medium === 'digital-artifact' || concernsDigitalArtifact(subject) || photo.previewAllowed || photo.rights.preview || studySize(photo, image.width, image.height) || imageRights(photo, true).status === 'ready')) {
          try {
            const jpeg = await visionImage(image.bytes);
            const result = await this.model.inspect(subject, image.evidence, jpeg, false, taste);
            trace?.({ stage: 'vision', outcome: result.verdict, source: photo.source, file: image.evidence.imageUrl || undefined,
              detail: String(result.quality) + ' · ' + result.detail });
            stages.visionChecks++;
            image.evidence.vision = true;
            image.evidence.matchNote += ' ' + result.detail;
            image.evidence.visualScore = result.quality;
            image.evidence.viewpoint = result.viewpoint;
            image.evidence.visualFocus = result.focus || undefined;
            image.evidence.visualDetail = result.visibleDetail || undefined;
            image.evidence.visualEdit = result.editingNote || undefined;
            if (!image.evidence.visualType && result.visualType) image.evidence.visualType = result.visualType;
            image.evidence = preserveArtworkRights(subject, image.evidence);
            if (result.verdict === 'conflict') image.evidence.relevance = 'rejected';
            if (result.verdict === 'uncertain') image.evidence.relevance = 'uncertain';
            if (result.verdict !== 'consistent') {
              delete image.evidence.verifiedContext;
              delete image.evidence.visualRelation;
            } else if (result.quality > 0 && result.quality < 5) stages.lowVisualQuality = (stages.lowVisualQuality || 0) + 1;
            if (result.verdict === 'consistent' && subjects.length === 1 && photo.visualRelation?.contribution !== 'context' &&
                confirmSparseRecord(subject, photo, result.visibleIdentity)) {
              image.evidence.relevance = 'exact';
              image.evidence.matchNote = 'The original record and a visible inscription confirm this subject. ' + result.detail;
            }
          } catch (error) {
            if (spendingBlock(error)) throw error;
            stages.visionFailures++;
            trace?.({ stage: 'vision', outcome: error instanceof AppError ? error.code : 'inspection-failed',
              source: photo.source, file: image.evidence.imageUrl || undefined });
          }
        } else trace?.({ stage: 'vision', outcome: this.vision ? 'resolution-or-no-file' : 'unconfigured',
          source: photo.source, file: image.evidence.imageUrl || undefined });
        if (!image.evidence.vision && (image.evidence.verifiedContext || image.evidence.rights.kind !== 'item-record')) {
          delete image.evidence.verifiedContext;
          image.evidence.relevance = 'uncertain';
          image.evidence.matchNote = 'This original lead needs a successful vision check before it can be used.';
        }
        const verifiedImage = !photo.pageContextOnly && ['exact', 'contextual'].includes(image.evidence.relevance);
        const native = small && nativeArtifact(image.evidence, image.width, image.height);
        image.evidence.fileState = verifiedImage ? native ? 'native' : small ? 'small' : 'verified' : 'unverified';
        if (small && verifiedImage) {
          image.evidence.matchNote += ` Native file is ${image.width} × ${image.height} pixels.` +
            (native ? ' Shown at native size in the carousel.' : '');
        }
        const ready = verifiedImage && (!small || native) && imageRights(image.evidence, true).status === 'ready';
        if (image.bytes && verifiedImage) {
          if (canPreview(image.evidence)) image.preview = await thumbnail(image.bytes);
          else if (!ready && image.evidence.vision) stages.previewWithheld = (stages.previewWithheld || 0) + 1;
        }
        if (!ready) image.bytes = null;
        return image;
        });
      } catch (error) {
        if (spendingBlock(error)) {
          unavailable.push('Inspection paused by the spending limit. Saved images remain available.');
          break;
        }
        const busy = error instanceof AppError && error.code === 'media_busy';
        if (busy) stages.busy = (stages.busy || 0) + 1;
        else stages.imageFailures++;
        inspected = declinedPhoto({ ...stripCandidateHints(photo), fileState: busy ? 'unverified' : 'unavailable',
          matchNote: error instanceof AppError ? error.message : 'The original file could not be retrieved.' });
      }
      if (inspected) {
        if (inspected.bytes) fingerprints.push({ checksum: inspected.checksum, perceptualHash: inspected.perceptualHash, imageUrl: inspected.evidence.imageUrl });
        save(inspected);
      }
      onProgress?.(++completed, candidates.length);
    }
    for (const entry of classified.filter(entry => !candidates.includes(entry)).slice(0, 8)) {
      const { photo } = entry;
      const small = tooSmall(entry);
      save(declinedPhoto({ ...stripCandidateHints(photo), fileState: small ? 'small' : 'unverified',
        ...(small && photo.sourceSize ? { originalSize: photo.sourceSize } : {}) }));
    }
    if (stages.pageFailures) unavailable.push(stages.pageFailures + ' original page requests');
    if (stages.imageFailures) unavailable.push(stages.imageFailures + ' image requests or decodes');
    if (stages.visionFailures) unavailable.push(stages.visionFailures + ' vision checks');
    if (stages.busy) unavailable.push(stages.busy + ' images deferred while processing was busy');
    stages.elapsedMs = Math.round(performance.now() - started);
    console.info(JSON.stringify({ operation: 'photo_funnel', pages: pages.size, ...stages, ...(indexes.length ? { indexes } : {}) }));
    return { assets: results, feedback: { queries, shots, examined: pages.size, duplicates: 0, unavailable: [...new Set(unavailable)], stages,
      ...(indexes.length ? { indexes } : {}) } };
  }

  async write(story: Story, preset: Preset, options: CaptionOptions) {
    if (this.caption) {
      const links = [...new Set([...(story.idea.commission?.sketch?.hingeSources || []), ...story.idea.sources.map(source => source.url)])]
        .filter(url => originalHost(url, story.idea.subject)).slice(0, 2);
      const excerpts = (await Promise.all(links.map(async url => {
        const text = await this.sources.support(url, story.idea.subject + " " + story.idea.angle).catch(() => null);
        return text ? [{ url, text }] : [];
      }))).flat();
      return { text: await this.model.caption(story, preset, options, excerpts),
        method: options.photos?.length ? 'Photo-aware caption proposal' : 'Provisional caption proposal' };
    }
    if (options.selection || options.direction || options.mode === 'rewrite' || options.mode === 'hook') throw new AppError(503, 'openai_config', 'AI refinement needs OPENAI_API_KEY. You can continue editing the caption directly.');
    return { text: [story.idea.title, story.idea.angle, story.idea.sources[0].evidence].join('\n\n').slice(0, 2000), method: 'Source-based starting point' };
  }

  async soundtrack(story: Story, photos: Asset[], direction: string, taste?: TasteContext) {
    if (!this.music) throw new AppError(503, 'music_config', 'Music suggestions need an AI connection and a recording catalogue. You can add a track manually.');
    const market = story.brandId === brazilPublication || story.preset.researchLanguages.includes('pt-BR') ? 'BR' : 'US';
    const leads = await this.model.musicLeads(story, photos, direction, taste);
    return this.catalogue.shortlist(leads, market, { previous: story.creative.tracks,
      storyText: [story.idea.subject, story.idea.angle, ...story.idea.context, story.caption].join(' '), direction });
  }

  async manual(idea: Idea, input: { source?: string; imageUrl?: string; title: string; creator: string; note: string; date: string; exact: boolean; owned?: boolean }, file?: Buffer) {
    if (input.owned) {
      if (!file || !input.creator || !input.exact) throw new AppError(422, 'creator_upload', 'Add your local file, credit and exact-subject confirmation.');
      const source = input.source || 'urn:mildincident:editor-upload';
      const photo = await inspectImage(file, {
        source, sourceName: 'Editor upload', imageUrl: null,
        title: input.title, creator: input.creator, description: input.note, date: input.date,
        relevance: 'exact', vision: false, viewpoint: 'other', visualScore: 0, fileState: 'verified',
        matchNote: 'The editor confirmed the subject and ownership of this original file.', rights: ownedUploadRights(source),
      });
      photo.preview = await thumbnail(photo.bytes!);
      return photo;
    }
    const source = input.source;
    if (!source) throw new AppError(422, 'photo_source', 'Enter the original source or identify this upload as your own file.');
    const originals = await this.sources.originals(source, idea.subject).catch(() => []);
    const original = input.imageUrl ? originals.find(photo => photo.imageUrl === input.imageUrl)
      : originals.find(photo => identify(idea, photo).relevance === 'exact') || originals[0];
    if (original?.imageUrl && (!input.imageUrl || original.imageUrl === input.imageUrl)) {
      const response = await this.sources.http.get(original.imageUrl, PHOTO_BYTES_MAX, imageTypes)
        .catch(error => { if (!file) throw error; return null; });
      if (response) {
        const details = { ...original, imageUrl: response.url };
        const { subject, relevance, matchNote } = identify(idea, details);
        const checked = await inspectImage(response.bytes, { ...details, relevance, matchNote,
          itemSubject: relevance === 'exact' && subjectsFor(idea).length > 1 ? subject.subject : undefined }, true);
        const uploaded = file ? await inspectImage(file, details) : null;
        if (!uploaded || uploaded.checksum === checked.checksum) {
          if (['uncertain', 'rejected'].includes(checked.evidence.relevance)) {
            throw new AppError(422, 'photo_subject', 'This original record does not verify the exact subject. Try another source or add your documented file.');
          }
          if (imageRights(checked.evidence, true).status === 'ready') checked.preview = await thumbnail(checked.bytes!);
          return checked;
        }
      }
    }
    const reply = file ? null : await this.sources.http.get(input.imageUrl || source, PHOTO_BYTES_MAX, imageTypes);
    const photo: PhotoEvidence = {
      source, sourceName: new URL(source).hostname, imageUrl: reply?.url || null,
      title: input.title, creator: input.creator, description: input.note, date: input.date,
      relevance: input.exact && subjectsFor(idea).length === 1 ? 'exact' : 'uncertain', vision: false, viewpoint: 'other', visualScore: 0,
      matchNote: input.exact && subjectsFor(idea).length === 1 ? 'Original image identified by the editor.' : 'The exact subject has not been confirmed.',
      rights: { kind: 'lead', url: source, license: '', statement: '', flags: [], checkedAt: new Date().toISOString() },
    };
    return inspectImage(file || reply!.bytes, photo, !file);
  }

  async permittedOriginal(photo: PhotoEvidence, expected: string | null) {
    return imageWork.run('manual', async () => {
      const asset = await this.download(photo);
      if (expected && asset.checksum !== expected) throw new AppError(409, 'photo_changed', 'The downloaded image changed. Find the current original before using it.');
      if (!editorialResolution(asset.width, asset.height) && !nativeArtifact(asset.evidence, asset.width, asset.height)) {
        throw new AppError(422, 'image_resolution', 'This original is below the carousel resolution minimum.');
      }
      if (imageRights(asset.evidence, true).status !== 'ready') throw new AppError(422, 'photo_subject', 'The source must verify this exact image before it can join the carousel.');
      asset.preview = await thumbnail(asset.bytes!);
      return asset;
    });
  }
}
