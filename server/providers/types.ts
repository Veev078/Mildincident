import type { Asset, CaptionOptions, Idea, MusicTrack, PhotoEvidence, Preset, ResearchFeedback, Story } from '../../shared/domain.ts';
import type { AssetWrite } from '../db.ts';

export interface EditorialProvider {
  readonly research: boolean;
  readonly vision: boolean;
  readonly caption: boolean;
  readonly music: boolean;
  discover(request: { preset: Preset; direction: string; previous: string[] }): Promise<Idea[]>;
  photos(story: Story, direction: string, example: PhotoEvidence | undefined): Promise<{ assets: AssetWrite[]; feedback: ResearchFeedback }>;
  write(story: Story, preset: Preset, operation: CaptionOptions): Promise<{ text: string; method: string }>;
  soundtrack(story: Story, photos: Asset[], direction: string): Promise<MusicTrack[]>;
}
