import type { Idea, PhotoEvidence, Preset, ResearchFeedback, Story } from '../../shared/domain.ts';
import type { AssetWrite } from '../db.ts';

export interface EditorialProvider {
  readonly research: boolean;
  readonly vision: boolean;
  readonly caption: boolean;
  discover(request: { preset: Preset; direction: string; previous: string[] }): Promise<Idea[]>;
  photos(story: Story, direction: string, example: PhotoEvidence | undefined): Promise<{ assets: AssetWrite[]; feedback: ResearchFeedback }>;
  write(story: Story, preset: Preset, operation: { selection?: string; direction?: string }): Promise<{ text: string; method: string }>;
}
