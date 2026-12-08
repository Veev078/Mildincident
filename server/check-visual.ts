import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { AppError } from './errors.ts';
import { emptyCreative, type Asset, type Idea, type Preset, type Story } from '../shared/domain.ts';
import { suggestedSequence } from '../shared/production.ts';
import { brazilPublication, globalPublication } from '../shared/publications.ts';
import { type Configuration } from './config.ts';
import type { Store } from './db.ts';
import { editorialResolution, imageMetrics, imageWork, inspectImage, nativeArtifact, renderSlide } from './images.ts';
import { knownOpenAIMicros, type OpenAIUsage } from './openai-usage.ts';
import { LiveEditorial } from './providers/editorial.ts';
import { PHOTO_BYTES_MAX } from './providers/http.ts';
import { identify, stripCandidateHints } from './providers/sources.ts';
import { imageRights, prepareCaption, slideCredit } from './rights.ts';
import type { UsageLedger } from './usage-ledger.ts';

const diagnostic = {
  phone: [
    'https://commons.wikimedia.org/wiki/File:Nokia_7600.jpg',
    'https://www.finna.fi/Record/vantaa.esine:1006:12',
    'https://www.mobilephonemuseum.com/phone-detail/nokia-7600',
    'https://nokiadesignarchive.aalto.fi/?node=A0437',
  ],
  sand: 'https://publicdomainreview.org/collection/atlantic-city-sand-sculpture/',
  aircraft: 'https://ge.globo.com/futebol/copa-do-mundo/noticia/2026/06/01/por-que-caminhoes-de-bombeiro-jogaram-agua-no-aviao-da-selecao-entenda-tradicao.ghtml',
};
const code = (error: unknown) => error instanceof AppError ? error.code : 'unexpected';
const rss = () => Math.round(process.memoryUsage.rss() / 1024 / 1024);

export async function runVisualCheck(config: Configuration, store: Store, ledger: UsageLedger, log: (event: Record<string, unknown>) => void, mode: 'both' | 'originals' | 'brazil' | 'global' | 'brasil' | 'credited' = 'both', visualFirst = false) {
  const live = new LiveEditorial(config);
  const publicationRun = mode === 'global' || mode === 'brasil';
  const brand = mode === 'brasil' ? brazilPublication : mode === 'global' || mode === 'credited' ? globalPublication : config.brands[0].id;
  const started = performance.now();
  const deadline = started + (publicationRun ? 190_000 : mode === 'brazil' ? 175_000 : 210_000);
  const presetIds = mode === 'brazil' || mode === 'brasil' ? ['brazil'] :
    mode === 'global' ? ['forgotten-pop-culture'] : ['forgotten-pop-culture', 'brazil'];
  const publishLog = log;
  log = event => publishLog({ ...event, publication: brand });
  const cgroupMiB = (field: 'current' | 'max') => {
    try {
      const bytes = Number(readFileSync('/sys/fs/cgroup/memory.' + field, 'utf8'));
      return Number.isFinite(bytes) ? Math.round(bytes / 1024 / 1024) : null;
    } catch { return null; }
  };
  const timing = () => ({ elapsedMs: Math.round(performance.now() - started), rssMiB: rss(),
    cgroupMiB: cgroupMiB('current'), peakRssMiB: Math.round(process.resourceUsage().maxRSS / 1024), memoryLimitMiB: cgroupMiB('max'), memory: imageMetrics() });
  const brief = (preset: Preset, idea: Idea): Story => ({ id: randomUUID(), brandId: brand, presetId: preset.id,
    preset, direction: '', status: 'approved', idea, caption: '', creative: emptyCreative(), revision: 1,
    media: { frame: 'portrait', slides: [] }, createdAt: '', updatedAt: '' });
  const phone = brief(store.preset(globalPublication, 'forgotten-pop-culture'), {
    title: 'When phones were fashion accessories', subject: 'Nokia 7600 fashion handset', kind: 'object',
    date: '2003', place: 'Finland', context: ['Finnish handset'], aliases: ['Nokia 7600'],
    angle: 'Nokia wrapped a phone in a leaf-shaped body with keys flanking the screen.',
    sources: [{ title: 'Mobile Phone Museum', url: diagnostic.phone[2], evidence: 'A catalogue entry for the Nokia 7600.' }],
    visuals: { note: 'The phone and its unusual keypad layout.', strength: 'promising', leads: [] },
  });
  const aircraft = brief(store.preset(brand, 'brazil'), {
    title: 'A water salute for Brazil’s team', subject: 'Water salute for the Brazilian national team aircraft', kind: 'event',
    date: '2026-06-01', place: 'Brazil', context: ['seleção brasileira', 'Corpo de Bombeiros'], aliases: ['batismo do avião da seleção brasileira'],
    angle: 'Airport firefighters used water cannons in a traditional aviation salute.',
    sources: [{ title: 'ge', url: diagnostic.aircraft, evidence: 'The publisher identifies the tradition as an airport fire truck water salute.' }],
    visuals: { note: 'The actual aircraft under a water arch at the airport.', strength: 'promising', leads: [] },
  });

  const credited: Idea = {
    title: 'The sand figures Atlantic City forgot', subject: 'Atlantic City beach sand sculpture postcards', kind: 'event',
    date: 'Early twentieth century', place: 'Atlantic City, New Jersey', context: ['Boardwalk sand sculptors', 'Historic postcards'],
    aliases: ['Atlantic City sand men', 'Atlantic City sand sculpture'],
    angle: 'Atlantic City sand sculptors made reliefs near the boardwalk for tips, and postcard photographs preserved the scenes.',
    sources: [{ title: 'The Public Domain Review', url: diagnostic.sand, evidence: 'The illustrated archive presents Atlantic City sand sculpture postcards.' }],
    visuals: { note: 'An original postcard that shows the sculpted relief and the people around it.', strength: 'promising',
      leads: [{ url: diagnostic.sand, note: 'The illustrated collection and the credits to the original holding institutions.' }] },
  };
  if (mode === 'credited') {
    await ledger.run({ operation: 'verification', brandId: brand, presetId: 'forgotten-pop-culture' }, async () => {
      const originals = await live.sources.originals(diagnostic.sand, credited.subject);
      const licensed = originals.filter(photo => photo.rights.license && !photo.rights.flags.length);
      const files = [];
      for (const candidate of licensed.slice(0, 2)) {
        const file = await imageWork.run('research', async () => {
          const reply = await live.sources.http.get(candidate.imageUrl!, PHOTO_BYTES_MAX, 'image/jpeg,image/png,image/webp');
          const { width, height } = await inspectImage(reply.bytes, stripCandidateHints(candidate), true);
          return { width, height, match: identify(credited, candidate).relevance, license: candidate.rights.license };
        }).catch(error => ({ error: code(error) }));
        files.push({ source: candidate.source, ...file });
      }
      log({ stage: 'credited_originals', count: originals.length, origins: [...new Set(originals.map(photo => photo.source))].slice(0, 6),
        licensed: licensed.length, files, ...timing() });
    }, { maxRequests: 0, onComplete: cost => log({ ...cost, operation: 'editorial_runtime', stage: 'credited_billing', ...timing() }) });
    return;
  }
  const regressions = mode === 'global' ? [{ url: diagnostic.phone[1], story: phone }]
    : mode === 'brasil' ? [{ url: diagnostic.aircraft, story: aircraft }]
    : [...diagnostic.phone.map(url => ({ url, story: phone })), { url: diagnostic.aircraft, story: aircraft }];
  for (const test of visualFirst ? [] : regressions) {
    try {
      const records = await live.sources.originals(test.url, test.story.idea.subject);
      const frame = records.find(item => identify(test.story.idea, item).relevance === 'exact') || records[0];
      const result = frame?.imageUrl ? await imageWork.run('research', async () => {
        const read = async (file: string) => {
          const response = await live.sources.http.get(file, PHOTO_BYTES_MAX, 'image/jpeg,image/png,image/webp');
          return inspectImage(response.bytes, stripCandidateHints(frame), true);
        };
        let decoded = await read(frame.imageUrl!);
        if (!editorialResolution(decoded.width, decoded.height) && frame.alternateFiles?.length) {
          const bigger = await read(frame.alternateFiles[0]).catch(() => null);
          if (bigger && Math.min(bigger.width, bigger.height) > Math.min(decoded.width, decoded.height)) decoded = bigger;
        }
        const match = identify(test.story.idea, frame);
        const rights = imageRights({ ...frame, relevance: match.relevance }, true);
        return { width: decoded.width, height: decoded.height, match: match.relevance,
          license: frame.rights.license || null, rights: rights.status, creator: frame.creator || undefined };
      }).catch(error => ({ fileError: code(error), metadata: frame.sourceSize, license: frame.rights.license || null })) : null;
      log({ stage: 'photo_source', url: test.url, records: records.length, result, ...timing() });
    } catch (error) { log({ stage: 'photo_source', url: test.url, error: code(error), ...timing() }); }
  }
  if (!visualFirst && mode !== 'global') try {
    const evidence = await live.sources.support(diagnostic.aircraft, 'caminhões bombeiros avião seleção saudação água tradição');
    log({ stage: 'aircraft_evidence', retrieved: Boolean(evidence), firefighters: /bombeir/i.test(evidence || ''),
      waterSalute: /água|water salute/i.test(evidence || ''), priestClaim: /padre|sacerdot/i.test(evidence || '') });
  } catch (error) { log({ stage: 'aircraft_evidence', error: code(error) }); }

  if (mode === 'originals' || !config.openaiKey || performance.now() >= deadline) {
    log({ stage: 'visual_originals_summary', providerRequests: 0, ...timing() });
    return;
  }
  if (publicationRun) {
    const settings = store.publication(brand);
    const preset = store.preset(brand, presetIds[0]);
    log({ stage: 'publication_context', name: settings.name, writing: preset.language,
      researchLanguages: preset.researchLanguages, destination: config.targets.get(brand)?.handle ?? null });
  }
  let measured: OpenAIUsage | undefined;
  await ledger.run({ operation: 'verification', brandId: brand, ...(presetIds.length === 1 ? { presetId: presetIds[0] } : {}) }, async usage => {
    measured = usage;
    const step = async <T>(stage: string, run: () => Promise<T>) => {
      const previous = knownOpenAIMicros(usage), requests = usage.requests;
      try { return await run(); }
      catch (error) { log({ stage, error: code(error) }); return undefined; }
      finally { log({ stage: stage + '_usage', requests: usage.requests - requests,
        estimatedUsd: (knownOpenAIMicros(usage) - previous) / 1_000_000, ...timing() }); }
    };
    const access = await step('photo_check_access', async () => { await live.model.checkAccess(); return true; });
    if (!access) return 'failed' as const;
    let completed = 0;
    for (const presetId of presetIds) {
      if (performance.now() >= deadline) break;
      const preset = store.preset(brand, presetId);
      const history = store.discoveryHistory(brand);
      const covers = new Map<Idea, Asset & { bytes: Buffer }>();
      const ideas = await step('fresh_discovery_' + presetId, () => live.discover({
        preset, direction: '', preference: visualFirst ? 'visual-first' : undefined, previous: history.map(item => item.subject), history, taste: store.tasteContext(brand, presetId, 'discovery'),
      }, report => log({ stage: 'photo_check_discovery', presetId, ...report }), (idea, image) => {
        const { evidence, bytes, width, height } = image;
        if (!bytes) return;
        const eligibility = imageRights(evidence, true);
        if (eligibility.status === 'ready') covers.set(idea, { ...evidence, id: randomUUID(), bytes, width, height, hasImage: true, eligibility });
      }));
      if (!ideas?.length) continue;
      log({ stage: 'fresh_shortlist', presetId, ideas: ideas.map(idea => ({ title: idea.title,
        pitch: idea.commission?.pitch, source: idea.commission?.sketch?.hingeSources[0], pillar: idea.commission?.sketch?.pillar, cover: idea.visuals.check })) });
      const selected = [...ideas].sort((a, b) => Number(b.visuals.check === 'ready') - Number(a.visuals.check === 'ready'))[0];
      const story = brief(preset, selected);
      const cover = covers.get(selected);
      const ready: Array<Asset & { bytes: Buffer }> = cover ? [cover] : [];
      covers.clear();
      const photos = !cover || (!visualFirst && deadline - performance.now() > 55_000)
        ? await step('fresh_photos_' + presetId, () => live.photos(story, '', undefined, { imageLimit: cover ? 3 : 5, onAsset: image => {
        const { evidence, width, height, bytes } = image;
        if (!bytes) return;
        const eligibility = imageRights(evidence, true);
        if (eligibility.status === 'ready' && !ready.some(asset => asset.imageUrl === evidence.imageUrl || asset.bytes.equals(bytes))) ready.push({ ...evidence, width, height, bytes, id: randomUUID(), hasImage: true, eligibility });
      } })) : undefined;
      log({ stage: 'fresh_photo_yield', presetId, funnel: photos?.feedback.stages,
        ready: ready.map(asset => ({ source: asset.source, width: asset.width, height: asset.height, relevance: asset.relevance })) });
      if (visualFirst && !ready.length) continue;
      story.media = suggestedSequence(ready, 'portrait', story.idea);
      const selectedPhotos = story.media.slides.map(slide => ready.find(asset => asset.id === slide.id)!);
      const copy = await step('fresh_caption_' + presetId, () => live.write(story, preset, { mode: 'draft', photos: selectedPhotos }));
      if (!copy) continue;
      story.caption = copy.text;
      const tracks = ready.length ? await step('fresh_music_' + presetId, () => live.soundtrack(story, selectedPhotos, '')) : undefined;
      const renders = [];
      for (const [index, asset] of selectedPhotos.entries()) {
        if (!editorialResolution(asset.width, asset.height) && !nativeArtifact(asset, asset.width, asset.height)) continue;
        const cover = presetId === 'brazil' && index === 0;
        const slide = story.media.slides[index];
        const bytes = await imageWork.run('preview', () => renderSlide(asset.bytes, story.media.frame, cover ? {
          ...slide, composition: { style: 'cover', headline: story.idea.title.slice(0, 120), label: story.idea.place.slice(0, 55),
            position: 'bottom', alignment: 'left', size: 'medium', contrast: 'paper' },
        } : slide, nativeArtifact(asset, asset.width, asset.height)));
        renders.push({ presentation: cover ? 'cover' : 'photography only', bytes: bytes.length });
      }
      const creditedCaption = prepareCaption(story.caption, selectedPhotos.map((asset, index) =>
        slideCredit(asset.eligibility.credit, presetId === 'brazil' && index === 0)), preset.language);
      const complete = Boolean(tracks?.length && renders.length && Array.from(creditedCaption).length <= 2200);
      if (complete) completed++;
      log({ stage: 'fresh_package', presetId, title: story.idea.title, caption: creditedCaption,
        soundtrack: tracks?.[0] ? tracks[0].artist + ' · ' + tracks[0].title : null, complete, renders, ...timing() });
    }
    if (mode === 'both' && performance.now() < deadline && usage.requests + 4 < 34 && knownOpenAIMicros(usage) < 570_000) {
      const diagnosticPhoto = await step('phone_research', () => live.photos(phone, '', undefined, {
        imageLimit: 3,
        onAsset: image => {
          if (!image.evidence.vision && !image.bytes) return;
          log({ stage: 'phone_match', source: image.evidence.source, width: image.width, height: image.height,
            relevance: image.evidence.relevance, inspected: image.evidence.vision, reuse: imageRights(image.evidence, Boolean(image.bytes)).status });
        },
      }));
      log({ stage: 'phone_research_result', funnel: diagnosticPhoto?.feedback.stages });
    }
    log({ stage: 'visual_check_summary', completed, ...timing() });
    return completed >= presetIds.length ? 'success' as const : completed ? 'partial' as const : 'failed' as const;
  }, { maxRequests: mode === 'brazil' || publicationRun ? 21 : 34, maxUsd: visualFirst ? .29 : publicationRun ? .38 : mode === 'brazil' ? .35 : .65,
    providerLimits: { deadline, searchRequests: mode === 'brazil' || publicationRun ? 13 : 20 }, outcome: result => result,
    onComplete: cost => log({ ...cost, operation: 'editorial_runtime', stage: 'visual_check_billing', inputTokens: measured?.inputTokens, outputTokens: measured?.outputTokens,
      webSearches: measured?.searchRequests, ...timing() }) });
}
