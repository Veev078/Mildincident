import {zipSync,strToU8} from 'fflate';
import { textSlide, preparationBlocksHandoff, type PhotoEvidence, type Story } from '../shared/domain.ts';
import { Store, type Snapshot, type Attempt } from './db.ts';
import type { Configuration } from './config.ts';
import { AppError } from './errors.ts';
import { editorialResolution, hash, imageWork, nativeArtifact, renderSlide } from './images.ts';
import { prepareCaption, slideCredit } from './rights.ts';
import { DraftRejected, type DraftProvider, type RemotePost } from './providers/buffer.ts';

export const verificationMessage = 'The draft was read back from Buffer. Its channel, caption and ordered images match, and it has no scheduled time.';
const uncertain = 'Buffer may have saved the draft. Check again with its draft ID. Another draft will not be created automatically.';
const assetAlt = (asset: PhotoEvidence) => (asset.title || asset.description).slice(0, 240);

export function verifyRemote(post: RemotePost | null, id: string, snapshot: Snapshot, mediaIds: string[]) {
  return Boolean(post && post.id === id && post.channelId === snapshot.target.channelId
    && post.dueAt === null && post.status === 'draft' && post.text === snapshot.text
    && post.metadata?.__typename === 'InstagramPostMetadata' && post.metadata.type === 'post'
    && post.assets.length === mediaIds.length && mediaIds.length === snapshot.slides.length
    && post.assets.every((asset, i) => asset.id === mediaIds[i] && asset.status === 'ready'
      && asset.type === 'image' && asset.image?.altText === snapshot.slides[i].alt));
}

export class Publication {
  readonly store: Store;
  readonly config: Configuration;
  readonly provider: DraftProvider;
  constructor(store: Store, config: Configuration, provider: DraftProvider) {
    this.store = store;
    this.config = config;
    this.provider = provider;
  }

  private eligible(story: Story) {
    if (story.status !== 'approved') throw new AppError(409, 'not_approved', 'Select this story for Studio first.');
    if (!story.caption.trim()) throw new AppError(422, 'empty_caption', 'Write and save a caption before approving.');
    if (!story.media.slides.some(slide => !textSlide(slide))) throw new AppError(422, 'empty_carousel', 'Select at least one photograph before approving.');
    if (story.creative.captionBasis === 'provisional')
        throw new AppError(409, 'review_caption', 'Update the caption for these photos and save again.');
    const assets = story.media.slides.map(slide => textSlide(slide) ? null : this.store.asset(story.id, slide.id, false));
    for (const [i, asset] of assets.entries()) {
      if (!asset) continue;
      if (asset.eligibility.status !== 'ready' || !asset.hasImage || !asset.checksum) {
        throw new AppError(422, 'photo_ineligible', asset.title.slice(0, 100) + ' — ' + asset.eligibility.reason);
      }
      if (story.media.slides[i].composition && !asset.eligibility.edits) {
        throw new AppError(422, 'photo_edits', 'This image requires permission for the selected composition.');
      }
      if (!editorialResolution(asset.width, asset.height) && !nativeArtifact(asset, asset.width, asset.height)) {
        throw new AppError(422, 'photo_resolution', asset.title.slice(0, 100) + ' is too small for the approved carousel.');
      }
    }
    const text = prepareCaption(story.caption, assets.flatMap((asset, i) => {
      const slide = story.media.slides[i];
      return asset ? [slideCredit(asset.eligibility.credit, Boolean(slide.composition), asset.fileState === 'native', slide.fit === 'contain')] : [];
    }), story.preset.language);
    if ([...text].length > 2200) throw new AppError(422, 'caption_length', 'The caption and credits exceed 2,200 characters. Shorten the caption.');
    return { text, assets };
  }

  async download(story: Story, revision: number) {
    const check = () => {
      const current = this.store.get(story.brandId, story.id);
      if (current.trashedAt || current.revision !== revision || story.revision !== revision)
        throw new AppError(409, 'stale_export', 'Reload the latest saved version before downloading.');
      if (preparationBlocksHandoff(current.creative.preparation))
        throw new AppError(409, 'preparing', 'Wait for preparation to finish.');
      return this.eligible(current);
    };
    const {text,assets} = check();
    const files: Record<string,Uint8Array> = {'caption.txt':strToU8(text)};
    const notes = [story.idea.title, 'Upload the numbered JPEGs in order. Keep the credits in caption.txt.'];
    const music = story.creative.music;
    if (music?.kind === 'track') notes.push('Check in Instagram: '+music.track.artist+' — '+music.track.title, music.track.url || '', music.note);
    let total = 0;
    for (const [index,slide] of story.media.slides.entries()) {
      const number = String(index+1).padStart(2,'0');
      const asset = assets[index];
      notes.push('', number+' · '+(asset ? assetAlt(asset) : 'Text slide'), asset?.source || '');
      const jpg = await imageWork.run('handoff', async () => {
        const file = asset ? this.store.asset(story.id,slide.id) : null;
        if (asset && (!file?.bytes || file.checksum !== asset.checksum || file.eligibility.status !== 'ready'))
          throw new AppError(409,'changed_photo','A photo changed. Reload the post.');
        return renderSlide(file?.bytes || null,story.media.frame,slide,!!file && nativeArtifact(file,file.width,file.height));
      });
      total += jpg.length;
      if (total > 32000000) throw new AppError(413,'package_size','Download these large slides individually.');
      files[number+'.jpg'] = jpg;
    }
    check();
    files['notes.txt'] = strToU8(notes.join('\n'));
    return Buffer.from(zipSync(files,{level:0}).buffer);
  }

  async submit(brandId: string, storyId: string, revision: number) {
    const target = this.config.targets.get(brandId);
    if (!this.config.allowBuffer || !target || (!this.config.fixture && !this.config.bufferToken)) {
      throw new AppError(503, 'buffer_config', 'Draft delivery needs an enabled Buffer credential and a channel bound to this brand.');
    }

    const reservation = this.store.transaction(() => {
      const story = this.store.get(brandId, storyId);
      this.store.assertWritable(story, revision);
      if (preparationBlocksHandoff(story.creative.preparation)) throw new AppError(409, 'preparation_active', 'Wait for photo and caption preparation before approving this revision.');
      const { text, assets } = this.eligible(story);
      const snapshot: Snapshot = {
        target, text, frame: story.media.frame, music: story.creative.music,
        slides: story.media.slides.map((slide, i) => {
          const asset = assets[i];
          const withText = [slide.composition?.headline, slide.composition?.label, asset && assetAlt(asset)].filter(Boolean).join(' · ');
          return { ...slide, alt: withText.slice(0, 240), checksum: asset?.checksum ?? null,
            ...(asset && nativeArtifact(asset, asset.width, asset.height) ? { native: true } : {}) };
        }),
      };
      const fingerprint = hash(JSON.stringify(snapshot));
      return { attemptId: this.store.reserve(story, snapshot, fingerprint), snapshot };
    });

    const { attemptId, snapshot } = reservation;
    const record = this.store.updateAttempt.bind(this.store, storyId, attemptId);
    const mediaIds: string[] = [];
    try {
      await this.provider.check(target);
      for (const [index, slide] of snapshot.slides.entries()) {
        const mediaId = await imageWork.run('handoff', async () => {
          const asset = textSlide(slide) ? null : this.store.asset(storyId, slide.id);
          if (asset && (!asset.bytes || asset.checksum !== slide.checksum || asset.eligibility.status !== 'ready' ||
            slide.composition && !asset.eligibility.edits)) {
            throw new AppError(409, 'photo_changed', 'A photograph changed during preparation. Review the saved carousel.');
          }
          const bytes = await renderSlide(asset?.bytes || null, snapshot.frame, slide, slide.native);
          return this.provider.upload(target, bytes, 'mildincident-' + (index + 1) + '.jpg');
        });
        mediaIds.push(mediaId);
      }
    } catch (error) {
      const message = error instanceof AppError ? error.message : 'The approved images could not be prepared for Buffer.';
      record('preparing', 'rejected', message);
      return this.store.attempt(storyId)!;
    }

    if (!record('preparing', 'sending', 'Sending this approved revision as an unscheduled draft.', undefined, mediaIds)) return this.store.attempt(storyId)!;
    let id: string;
    try {
      id = await this.provider.create(target, snapshot.text, mediaIds.map((id, i) => ({ id, alt: snapshot.slides[i].alt })));
    } catch (error) {
      if (error instanceof DraftRejected) record('sending', 'rejected', error.message);
      else record('sending', 'unknown', uncertain);
      return this.store.attempt(storyId)!;
    }
    record('sending', 'unknown', 'Buffer returned a draft ID. Waiting for independent verification.', id);
    return this.checkAttempt(storyId, this.store.attempt(storyId)!, id);
  }

  async reconcile(brandId: string, storyId: string, externalId?: string) {
    this.store.get(brandId, storyId);
    const attempt = this.store.attempt(storyId);
    if (!attempt) throw new AppError(404, 'no_receipt', 'There is no draft to verify.');
    if (attempt.state === 'verified' || attempt.state === 'rejected') return attempt;
    if (attempt.state === 'preparing') {
      if (Date.now() - Date.parse(attempt.checkedAt) > 4 * 60_000) {
        this.store.updateAttempt(storyId, attempt.attemptId, 'preparing', 'rejected', 'Preparation stopped before draft creation. You can approve the draft again.');
      }
      return this.store.attempt(storyId)!;
    }
    const id = attempt.postId || externalId;
    if (!id) throw new AppError(422, 'draft_id_missing', 'Enter the ID of the draft found in Buffer. This check only reads the specified draft.');
    if (attempt.state === 'sending' && Date.now() - Date.parse(attempt.checkedAt) < 20_000) return attempt;
    return this.checkAttempt(storyId, attempt, id);
  }

  private async checkAttempt(storyId: string, attempt: Attempt, id: string) {
    const post = await this.provider.read(id).catch(() => null);
    const verified = verifyRemote(post, id, attempt.snapshot, attempt.mediaIds);
    const message = verified
      ? (attempt.fixture ? 'Fixture draft read back and verified as unscheduled.' : verificationMessage)
      : attempt.postId ? 'Buffer has not confirmed an exact unscheduled draft. Check this draft again.' : uncertain;
    this.store.updateAttempt(storyId, attempt.attemptId, attempt.state, verified ? 'verified' : 'unknown', message, verified ? id : undefined);
    return this.store.attempt(storyId)!;
  }
}
