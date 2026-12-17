import { randomUUID } from 'node:crypto';
import type { OperationCost, UsageOperation } from '../shared/api-usage.ts';
import { textSlide, preparationActive, type CaptionOptions, type Media, type PhotoEvidence, type PhotoResearchProgress, type Preparation, type StepName, type StepState, type Story } from '../shared/domain.ts';
import { musicCarouselKey, plannableVisual, suggestedSequence, verifiedVisual, visibleVisual, visualRole } from '../shared/production.ts';
import { now, publicAsset, Store, type AssetWrite } from './db.ts';
import { AppError } from './errors.ts';
import { nearDuplicate } from './images.ts';
import type { EditorialProvider } from './providers/types.ts';
import type { UsageLedger } from './usage-ledger.ts';
import { canPreview, imageRights } from './rights.ts';

export const rightsOrder = { ready: 0, attention: 1, research: 2 };
const sameSelection = (a: Story, b: Story) => JSON.stringify(a.media) === JSON.stringify(b.media);
const visualResearchVersion = 8;

export class StudioProduction {
  readonly store: Store;
  readonly editorial: EditorialProvider;
  private readonly usage: UsageLedger;
  private readonly pending = new Set<string>();
  private readonly preparing = new Set<string>();
  private readonly photoJobs = new Map<string, Promise<import('../shared/domain.ts').ResearchFeedback>>();

  constructor(store: Store, editorial: EditorialProvider, usage: UsageLedger) {
    this.store = store;
    this.editorial = editorial;
    this.usage = usage;
  }

  isIdle() { return this.pending.size === 0 && this.preparing.size === 0; }
  storyBusy(id: string) { return this.preparing.has(id) || [...this.pending].some(key => key.startsWith(id + '/')); }

  async once<T>(key: string, run: () => Promise<T>) {
    if (this.pending.has(key)) throw new AppError(409, 'in_progress', 'This operation is already running. Wait for its result.');
    this.pending.add(key);
    try { return await run(); } finally { this.pending.delete(key); }
  }

  private track<T>(story: Story, operation: UsageOperation, work: () => Promise<T>, onComplete?: (cost: OperationCost) => void) {
    return this.usage.run({ operation, brandId: story.brandId, presetId: story.presetId, storyId: story.id }, work, { onComplete });
  }

  private current(story: Story) { return this.store.get(story.brandId, story.id); }
  private selected(story: Story) {
    const assets = new Map(this.store.assetList(story.id).map(asset => [asset.id, asset]));
    return story.media.slides.flatMap(slide => textSlide(slide) ? [] : assets.get(slide.id) || []);
  }

  savePhoto(story: Story, photo: AssetWrite) {
    return this.store.transaction(() => {
      const current = this.current(story);
      this.store.assertWritable(current);
      const existing = this.store.assetMetadataList(story.id);
      const prior = photo.evidence.imageUrl ? existing.find(asset => asset.imageUrl === photo.evidence.imageUrl) : undefined;
      const ready = imageRights(photo.evidence, Boolean(photo.bytes)).status === 'ready';
      const duplicate = photo.checksum && existing.some(asset => {
        if (asset.id === prior?.id) return false;
        // The same photograph can have a documented grant at a different origin.
        if (ready && asset.eligibility.status !== 'ready') return false;
        if (asset.checksum === photo.checksum) return true;
        const distinctItem = asset.documentedCollection && asset.documentedCollection === photo.evidence.documentedCollection &&
          asset.catalogueItem && photo.evidence.catalogueItem && asset.catalogueItem !== photo.evidence.catalogueItem;
        return !distinctItem && nearDuplicate(asset.perceptualHash, photo.perceptualHash);
      });
      if (prior) {
        const refreshed = photo.evidence;
        if (prior.permissionPendingAt) refreshed.permissionPendingAt = prior.permissionPendingAt;
        if (prior.dismissed) refreshed.dismissed = true;
        if (!photo.checksum && (prior.hasImage || prior.hasPreview || prior.checksum)) return 'duplicate';
        if (photo.checksum && prior.checksum && prior.checksum !== photo.checksum) {
          const { id: _id, hasImage: _image, hasPreview: _preview, eligibility: _rights, width: _width, height: _height, ...evidence } = publicAsset(prior);
          this.store.updateEvidence(current, prior.id, { ...evidence,
            rights: { ...evidence.rights, flags: ['The original file changed after this version was checked. Replace this image.'] },
          });
          return 'duplicate';
        }
        if (['permission', 'private-grant'].includes(prior.rights.kind) && !refreshed.rights.flags.length) refreshed.rights = prior.rights;
        if (!prior.hasImage && !duplicate && (photo.bytes || (photo.preview && !prior.hasPreview) || (photo.checksum && !prior.checksum))) {
          this.store.resolvePhotoLead(current, prior.id, photo);
          return 'added';
        }
        if (!prior.checksum || !['uncertain', 'rejected'].includes(refreshed.relevance) || refreshed.vision) {
          this.store.updateEvidence(current, prior.id, refreshed);
        }
        return 'duplicate';
      }
      if (duplicate) return 'duplicate';
      // Keep the library bounded without letting rejected URLs crowd out actual photos.
      if (existing.length >= 48 && (!photo.bytes && !photo.preview || existing.filter(item => item.hasImage || item.hasPreview).length >= 48)) return 'limit';
      return this.store.addAsset(story.id, photo) ? 'added' : 'duplicate';
    });
  }

  photoResearch(story: Story) {
    const saved = this.store.photoResearch(story.id);
    if (saved?.state !== 'running' || this.pending.has(story.id + '/photos')) return saved;
    const recovered: PhotoResearchProgress = { ...saved, state: 'interrupted', message: 'Photo research stopped. Saved images are still here. Search again to continue.' };
    this.store.savePhotoResearch(story.id, recovered);
    return recovered;
  }

  photos(story: Story, direction: string, example?: PhotoEvidence, mode: 'prepare' | 'research' = 'research', retry = false) {
    this.store.assertWritable(story);
    const job = this.once(story.id + '/photos', () => this.track(story, 'photos', async () => {
      const previous = this.store.photoResearch(story.id);
      let progress: PhotoResearchProgress = { state: 'running', completed: 0, message: 'Finding original sources.', engine: visualResearchVersion };
      const record = (data: Partial<PhotoResearchProgress>) => {
        progress = { ...progress, ...data };
        this.store.savePhotoResearch(story.id, progress);
      };
      record({});
      const direct = /^https?:\/\/\S+$/i.test(direction.trim());
      let reused = 0;
      if (!direct && !example) for (const asset of this.store.rememberedPhotos(story)) {
        if (this.savePhoto(story, asset) === 'added') reused++;
      }
      const previousAssets = this.store.assetMetadataList(story.id);
      const known = previousAssets.flatMap(asset => {
        const recentlyChecked = !direct && !(retry && asset.permissionPendingAt) && previous?.engine === visualResearchVersion && asset.vision && (asset.relevance === 'exact' || Boolean(asset.verifiedContext)) &&
          (asset.hasPreview || !canPreview(asset)) &&
          ['verified', 'native'].includes(asset.fileState || '') && Date.now() - Date.parse(asset.rights.checkedAt) < 86_400_000;
        return asset.imageUrl && (asset.dismissed || recentlyChecked || !direct && asset.eligibility.status === 'ready') ? [asset.imageUrl] : [];
      });
      let duplicates = 0;
      let limited = false;
      const onAsset = (asset: AssetWrite) => {
        const result = this.savePhoto(story, asset);
        if (result === 'duplicate') duplicates++;
        if (result === 'limit') limited = true;
      };
      try {
        const result = await this.editorial.photos(story, direction, example, {
          mode, known, onAsset,
          fingerprints: previousAssets.filter(asset => asset.eligibility.status === 'ready')
            .map(({ checksum, perceptualHash, imageUrl }) => ({ checksum, perceptualHash, imageUrl })),
          prior: previousAssets.filter(asset => !asset.dismissed && verifiedVisual(asset)).slice(0, 12).map(publicAsset),
          taste: this.store.tasteContext(story.brandId, story.presetId, 'photography', story.idea.subject + ' ' + direction),
          onProgress: (completed, total) => record({ completed, total, message: 'Checking original images.' }),
        });
        for (const asset of result.assets) onAsset(asset);
        if (reused) result.feedback.reused = reused;
        result.feedback.duplicates += duplicates;
        if (limited) result.feedback.unavailable.push('This story has reached its photo research limit.');
        record({ state: 'complete', message: 'Photo research finished.', feedback: result.feedback });
        return result.feedback;
      } catch (error) {
        record({ state: 'interrupted', message: error instanceof AppError ? error.message : 'Photo research stopped. Saved images are still here. Try again.' });
        throw error;
      }
    }));
    if (this.photoJobs.has(story.id)) return job;
    this.photoJobs.set(story.id, job);
    return job.finally(() => this.photoJobs.delete(story.id));
  }

  caption(story: Story, options: CaptionOptions, media: Media = story.media, onComplete?: (cost: OperationCost) => void) {
    const selected = this.selected({ ...story, media });
    if (selected.length !== media.slides.filter(slide => !textSlide(slide)).length || selected.some(photo => !plannableVisual(photo))) {
      throw new AppError(400, 'caption_photos', 'Choose visuals from this story before requesting a caption.');
    }
    const photos = selected.filter(photo => verifiedVisual(photo) && (photo.relevance === 'exact' || photo.verifiedContext));
    return this.once(story.id + '/caption', () => this.track(story, 'caption', async () => {
      const result = await this.editorial.write(story, story.preset, { ...options, photos, guidance: this.store.creativeGuidance(story.brandId),
        taste: this.store.tasteContext(story.brandId, story.presetId, 'writing', story.idea.subject + ' ' + story.idea.angle) });
      return { ...result, basis: photos.length && selected.every(photo => photo.eligibility.status === 'ready') ? 'photos' as const : 'provisional' as const };
    }, onComplete));
  }

  async soundtrack(story: Story, direction: string, onComplete?: (cost: OperationCost) => void) {
    this.store.assertWritable(story);
    return this.once(story.id + '/music', () => this.track(story, 'music', async () => {
      const tracks = await this.editorial.soundtrack(story, this.selected(story).filter(verifiedVisual), direction,
        this.store.tasteContext(story.brandId, story.presetId, 'music', story.idea.subject + ' ' + direction));
      const current = this.current(story);
      if (!sameSelection(story, current) || current.caption !== story.caption) throw new AppError(409, 'music_input_changed', 'The carousel or caption changed. Refresh music for the latest version.');
      return this.store.updateCreative(story.brandId, story.id, creative => ({ ...creative, tracks, musicForCarousel: musicCarouselKey(story.media) }));
    }, onComplete));
  }

  recover(story: Story) {
    const preparation = story.creative.preparation;
    if (!preparation || this.preparing.has(story.id) || !preparationActive(preparation)) return story;
    return this.store.updateCreative(story.brandId, story.id, creative => {
      const steps = { ...preparation.steps };
      for (const name of Object.keys(steps) as StepName[]) {
        if (steps[name].status === 'running' || steps[name].status === 'pending') {
          steps[name] = { status: 'failed', message: 'Preparation was interrupted. Retry this step when ready.' };
        }
      }
      return { ...creative, preparation: { ...preparation, steps, updatedAt: now() } };
    });
  }

  begin(story: Story, revision: number, retryPhotos = false) {
    if (this.preparing.has(story.id)) return this.current(story);
    this.store.assertWritable(story, revision);
    const pending: StepState = { status: 'pending', message: 'Waiting' };
    const previous = story.creative.preparation?.steps;
    const kept = (name: 'caption' | 'music'): StepState => {
      const step = previous?.[name];
      return step && step.status !== 'pending' && step.status !== 'running'
        ? step : { status: 'kept', message: name === 'caption' ? 'Caption left as saved.' : 'Music left as saved.' };
    };
    const preparation: Preparation = {
      id: randomUUID(), steps: { photos: pending, caption: retryPhotos ? kept('caption') : pending, music: retryPhotos ? kept('music') : pending }, updatedAt: now(),
    };
    this.preparing.add(story.id);
    try {
      const updated = this.store.updateCreative(story.brandId, story.id, creative => ({ ...creative, preparation }));
      void this.produce(story, preparation.id, retryPhotos).catch(error => {
        if (!(error instanceof AppError && error.code === 'handoff_locked')) console.error(JSON.stringify({ event: 'studio_preparation_interrupted' }));
      }).finally(() => { this.preparing.delete(story.id); });
      return updated;
    } catch (error) {
      this.preparing.delete(story.id);
      throw error;
    }
  }

  private async produce(story: Story, runId: string, retryPhotos: boolean) {
    const record = (name: StepName, step: StepState) => this.store.updateCreative(story.brandId, story.id, creative => {
      const job = creative.preparation;
      if (!job || job.id !== runId || (name === 'music' && job.steps.music.status === 'kept')) return creative;
      return { ...creative, preparation: { ...job, steps: { ...job.steps, [name]: step }, updatedAt: now() } };
    });
    const step = async (name: StepName, work: (current: Story) => Promise<StepState>) => {
      record(name, { status: 'running', message: 'Working' });
      let outcome: StepState;
      try {
        outcome = await work(this.current(story));
      } catch (error) {
        outcome = { status: 'failed', message: error instanceof AppError ? error.message : 'This step could not finish. Try again.' };
      }
      record(name, outcome);
    };
    await step('photos', async current => {
      const before = this.store.assetList(story.id);
      const picked = current.media.slides.some(slide => !textSlide(slide));
      const initial = suggestedSequence(before, current.media.frame, current.idea);
      const openResearch = this.photoJobs.get(story.id);
      const savedResearch = this.store.photoResearch(story.id);
      const legacyShortfall = savedResearch?.engine !== visualResearchVersion && before.filter(asset => asset.eligibility.status === 'ready').length < 2;
      const scopedItems = current.idea.commission?.items || [];
      const hasSequence = initial.slides.length >= 2 && scopedItems.every(item => initial.slides.some(slide =>
        before.some(asset => asset.id === slide.id && asset.itemSubject === item.subject)));
      let interrupted = false;
      if (openResearch || retryPhotos || !hasSequence && (savedResearch?.state !== 'complete' || legacyShortfall)) {
        const seeded = before.find(asset => asset.eligibility.status === 'ready' &&
          (asset.source === current.idea.visuals.coverSource || current.media.slides.some(slide => slide.id === asset.id)));
        try { await (openResearch || this.photos(current, '', seeded, 'prepare', retryPhotos)); }
        catch (error) {
          if (!picked && !initial.slides.length && !suggestedSequence(this.store.assetList(story.id), current.media.frame, current.idea).slides.length) throw error;
          interrupted = true;
        }
      }
      const latest = this.current(story);
      const library = this.store.assetList(story.id);
      const cleared = suggestedSequence(library, latest.media.frame, latest.idea);
      const ready = library.filter(asset => asset.hasImage && asset.eligibility.status === 'ready').length;
      const options = interrupted ? 'Photo research paused. Saved options remain available.' : ready === 1
        ? 'One cleared image. Find better photos or add a credited original for more options.'
        : ready > 1 ? ready + ' cleared options on the photo board.' : 'See the photo board for original sources and permission options.';
      if (picked || !sameSelection(current, latest)) return { status: 'kept', message: 'Kept your carousel. ' + options };
      if (!cleared.slides.length) {
        const working = suggestedSequence(library, latest.media.frame, latest.idea, 'working');
        if (working.slides.some(slide => library.some(asset => asset.id === slide.id && asset.hasPreview))) {
          const slides = [...working.slides, ...latest.media.slides.filter(textSlide)].slice(0, 10);
          this.store.edit(story.brandId, story.id, latest.revision, { learnedCover: false, media: { ...working, slides } });
          return { status: 'failed', message: 'A working carousel is saved. Clear the selected photos before exporting.' };
        }
        return { status: 'failed', message: working.slides.length
          ? 'A working sequence is available. Review clearance before exporting.'
          : 'No cleared original surfaced. Review the source links or add a credited image.' };
      }
      const missing = scopedItems.filter(item => !cleared.slides.some(slide =>
        library.some(asset => asset.id === slide.id && asset.itemSubject === item.subject)));
      if (missing.length) return { status: 'failed', message: 'Missing cleared images for ' +
        missing.map(item => item.subject).join(', ') + '. The other photographs are saved.' };
      if (cleared.slides.length === 1) {
        const lead = library.find(photo => photo.id === cleared.slides[0].id);
        if (!lead || lead.visualScore < 8 || ['Briefing', 'Object study'].includes(visualRole(lead))) {
          return { status: 'failed', message: 'Review the available frame before using it alone, or find another view.' };
        }
      }
      const slides = [...cleared.slides, ...latest.media.slides.filter(textSlide)].slice(0, 10);
      this.store.edit(story.brandId, story.id, latest.revision, { learnedCover: false, media: { ...cleared, slides } });
      return { status: 'ready', message: cleared.slides.length === 1 ? 'A strong lead can carry a single-image post. ' + options : cleared.slides.length + ' images sequenced. ' + options };
    });
    if (retryPhotos) return;
    await step('caption', async current => {
      if (current.caption.trim() && (current.creative.captionBasis !== 'provisional' || !current.media.slides.some(slide => !textSlide(slide)))) {
        return { status: 'kept', message: 'Kept your saved caption.' };
      }
      if (!this.selected(current).some(visibleVisual)) return { status: 'failed', message: 'Choose a visible image before preparing a caption for this carousel.' };
      const result = await this.caption(current, { mode: 'draft', length: 'adaptive' });
      const latest = this.current(story);
      if (latest.caption !== current.caption) return { status: 'kept', message: 'Kept your caption edits.' };
      if (!sameSelection(current, latest)) return { status: 'failed', message: 'The carousel changed. Generate a caption for the current sequence.' };
      this.store.edit(story.brandId, story.id, latest.revision, { caption: result.text, captionBasis: result.basis });
      return { status: 'ready', message: result.method + ' saved.' };
    });
    await step('music', async current => {
      if (current.creative.music.kind !== 'open') return { status: 'kept', message: 'Kept your music choice.' };
      if (!this.selected(current).some(visibleVisual)) return { status: 'failed', message: 'Choose a visible image before scoring this carousel.' };
      const matchingTracks = current.creative.tracks.length && (!current.media.slides.length && !current.creative.musicForCarousel ||
        current.creative.musicForCarousel === musicCarouselKey(current.media));
      const refreshed = matchingTracks ? current : await this.soundtrack(current, '');
      const track = refreshed.creative.tracks[0];
      const latest = this.current(story);
      if (latest.creative.preparation?.steps.music.status !== 'running') return { status: 'kept', message: 'Kept your existing music choice.' };
      if (latest.creative.music.kind !== 'open') return { status: 'kept', message: 'Kept your music choice.' };
      if (!track) return { status: 'failed', message: 'No verified recordings found. Enter a track or continue without music.' };
      this.store.edit(story.brandId, story.id, latest.revision, { music: { kind: 'track', track, note: '' }, learnedMusic: false });
      return { status: 'ready', message: 'Track saved for finishing in Instagram.' };
    });
  }
}
