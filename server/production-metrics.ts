import type { ProductionMetrics } from '../shared/production-metrics.ts';
import { musicCarouselKey } from '../shared/production.ts';
import { textSlide } from '../shared/domain.ts';
import { prepareCaption, slideCredit } from './rights.ts';
import type { Store } from './db.ts';

export function publicationMetrics(store: Store, brand: string): ProductionMetrics {
  const stories = store.list(brand).filter(story => !story.trashedAt);
  const failures = { source: 0, file: 0, resolution: 0, relevance: 0, reuse: 0 };
  let selected = 0, relevant = 0, eligible = 0, completed = 0;
  for (const story of stories) {
    const assets = store.assetList(story.id);
    const inSequence = new Map(assets.map(asset => [asset.id, asset]));
    relevant += assets.filter(asset => ['exact', 'contextual'].includes(asset.relevance) && ['small', 'native', 'verified'].includes(asset.fileState || '')).length;
    eligible += assets.filter(asset => asset.hasImage && asset.eligibility.status === 'ready').length;
    const progress = store.photoResearch(story.id)?.feedback?.stages;
    if (progress) {
      failures.source += progress.pageFailures;
      failures.file += progress.imageFailures;
      failures.resolution += progress.undersized;
      failures.relevance += progress.rejected || 0;
      failures.reuse += progress.reuseBlocked || 0;
    }
    if (story.status !== 'approved') continue;
    selected++;
    const photoSlides = story.media.slides.filter(slide => !textSlide(slide));
    const ready = photoSlides.length > 0 && photoSlides.every(slide => {
      const asset = inSequence.get(slide.id);
      return asset?.hasImage && asset.eligibility.status === 'ready';
    }) && story.idea.commission?.items.every(item => photoSlides.some(slide =>
      inSequence.get(slide.id)?.itemSubject === item.subject)) !== false;
    if (story.creative.captionBasis === 'provisional' || story.creative.captionForCarousel &&
        story.creative.captionForCarousel !== musicCarouselKey(story.media)) continue;
    if (!ready || !story.caption.trim() || story.creative.music.kind === 'open') continue;
    const credits = photoSlides.map(slide => {
      const asset = inSequence.get(slide.id)!;
      return slideCredit(asset.eligibility.credit, Boolean(slide.composition), asset.fileState === 'native', slide.fit === 'contain');
    });
    if ([...prepareCaption(story.caption, credits, story.preset.language)].length <= 2200) completed++;
  }
  const started = stories.filter(story => story.idea.fromDiscovery).sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0]?.createdAt;
  const sums = new Map(store.db.prepare(`SELECT operation, COALESCE(SUM(known_micros),0) AS micros
    FROM api_usage WHERE brand_id=? AND updated_at>=? AND operation IN ('discovery','photos','caption','music')
    GROUP BY operation`).all(brand, started || '9999').map(row => [String(row.operation), Number(row.micros) / 1_000_000]));
  const discoveryUsd = sums.get('discovery') || 0;
  const photographyUsd = discoveryUsd + (sums.get('photos') || 0);
  const knownUsd = [...sums.values()].reduce((a, b) => a + b, 0);
  const shortlisted = stories.filter(story => story.idea.fromDiscovery).length;
  return { shortlisted, selected, completed, relevant, eligible, failures, knownUsd,
    spend: { perIdea: shortlisted ? discoveryUsd / shortlisted : null, perRelevant: relevant ? photographyUsd / relevant : null,
      perEligible: eligible ? photographyUsd / eligible : null, perPackage: completed ? knownUsd / completed : null } };
}
