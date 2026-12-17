import type { Asset, CaptionOptions, DiscoveryRequest, Idea, MusicTrack, PhotoEvidence, Preset, ResearchFeedback, Story } from '../../shared/domain.ts';
import type { AssetWrite } from '../db.ts';
import type { TasteContext } from '../../shared/taste.ts';

export type PhotoTrace = (event: {
  stage: 'search' | 'index' | 'catalogue' | 'page' | 'record' | 'queue' | 'download' | 'vision' | 'result';
  outcome: string;
  provider?: string;
  query?: string;
  source?: string;
  file?: string;
  detail?: string;
}) => void;

export type PhotoRunOptions = {
  imageLimit?: number;
  mode?: 'prepare' | 'research';
  known?: readonly string[];
  prior?: readonly PhotoEvidence[];
  fingerprints?: ReadonlyArray<Pick<AssetWrite, 'checksum' | 'perceptualHash'> & { imageUrl: string | null }>;
  onAsset?: (asset: AssetWrite) => void;
  onProgress?: (completed: number, total: number) => void;
  taste?: TasteContext;
  trace?: PhotoTrace;
};

export interface EditorialProvider {
  readonly research: boolean;
  readonly vision: boolean;
  readonly caption: boolean;
  readonly music: boolean;
  discover(request: DiscoveryRequest): Promise<Idea[]>;
  photos(story: Story, direction: string, example: PhotoEvidence | undefined, options?: PhotoRunOptions): Promise<{ assets: AssetWrite[]; feedback: ResearchFeedback }>;
  write(story: Story, preset: Preset, operation: CaptionOptions): Promise<{ text: string; method: string }>;
  soundtrack(story: Story, photos: Asset[], direction: string, taste?: TasteContext): Promise<MusicTrack[]>;
}
