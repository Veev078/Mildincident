import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import sharp from 'sharp';
import { emptyCreative, type Asset, type Idea, type Story } from '../shared/domain.ts';
import { sequenceNotes, suggestedSequence } from '../shared/production.ts';
import { globalPublication } from '../shared/publications.ts';
import type { Configuration } from './config.ts';
import type { Store } from './db.ts';
import { AppError } from './errors.ts';
import { editorialResolution, imageWork, inspectImage, renderSlide, visionImage } from './images.ts';
import { LiveEditorial } from './providers/editorial.ts';
import { PHOTO_BYTES_MAX } from './providers/http.ts';
import { identify, stripCandidateHints } from './providers/sources.ts';
import { imageRights, prepareCaption } from './rights.ts';
import type { UsageLedger } from './usage-ledger.ts';

const supplied = [
  'https://commons.wikimedia.org/wiki/File:Orelh%C3%A3o_payphone_at_a_street_corner_with_a_corner_bar,_S%C3%A3o_Paulo.jpg',
  'https://commons.wikimedia.org/wiki/File:Orelh%C3%A3o_no_Parque_Moinhos_de_Vento_25102022EDE2664.jpg',
  'https://www.orelhao.arq.br/imagens',
];

export async function checkPhotoV31(config: Configuration, store: Store, ledger: UsageLedger, log: (event: Record<string, unknown>) => void) {
  const live = new LiveEditorial(config);
  const proofDirectory = resolve(dirname(config.databasePath), '.mildincident-v31-photo-proof');
  const idea: Idea = {
    title: 'The orelhão on the Brazilian street', kind: 'object', subject: 'Brazilian public payphone hood',
    aliases: ['Orelhão', 'Brazilian payphone'], place: 'Brazil', date: '1972 onward',
    context: ['Chu Ming Silveira', 'public telephone design'],
    angle: 'The molded hood became a visible part of public telephone design in Brazilian streets.',
    sources: [], visuals: { note: 'The distinctive hood as a documented street object. Record the date of each picture independently.', strength: 'promising', leads: [] },
  };
  const preset = store.preset(globalPublication, 'art-design');
  const story: Story = { id: randomUUID(), brandId: globalPublication, presetId: preset.id, preset, direction: '', status: 'approved',
    idea, caption: '', creative: emptyCreative(), revision: 1, media: { frame: 'portrait', slides: [] }, createdAt: '', updatedAt: '' };
  const bySource = new Map<string, Asset & { bytes: Buffer }>();
  const photo = async (raw: Awaited<ReturnType<typeof live.sources.originals>>[number], origin: 'independent' | 'supplied') => {
    try {
      if (!raw.imageUrl) return;
      const matched = identify(idea, raw);
      const rights = imageRights({ ...raw, relevance: matched.relevance }, true);
      if (rights.status !== 'ready') {
        log({ stage: 'v31_control_record', origin, source: raw.source, relevance: matched.relevance,
          license: raw.rights.license, rights: rights.status, reason: rights.reason });
        return;
      }
      await imageWork.run('research', async () => {
        let checked: Awaited<ReturnType<typeof inspectImage>> | undefined;
        let originalSize: { width: number; height: number } | undefined;
        for (const url of [raw.imageUrl!, ...(raw.alternateFiles || []).slice(0, 1)]) {
          try {
            const response = await live.sources.http.get(url, PHOTO_BYTES_MAX, 'image/jpeg,image/png,image/webp');
            const metadata = await sharp(response.bytes).metadata();
            originalSize = { width: metadata.width, height: metadata.height };
            checked = await inspectImage(response.bytes, { ...stripCandidateHints(raw), relevance: matched.relevance }, true);
            if (editorialResolution(checked.width, checked.height)) break;
          } catch { /* The declared alternate remains an option. */ }
        }
        log({ stage: 'v31_control_file', origin, source: raw.source, width: checked?.width, height: checked?.height,
          originalSize, catalogueSize: raw.sourceSize, license: raw.rights.license, date: raw.date, relevance: matched.relevance, credit: rights.credit });
        if (!checked?.bytes || !editorialResolution(checked.width, checked.height) || !raw.rights.license || bySource.has(raw.source)) return;
        bySource.set(raw.source, { ...checked.evidence, width: checked.width, height: checked.height, bytes: checked.bytes,
          id: randomUUID(), eligibility: rights, hasImage: true });
      });
    } catch (error) { log({ stage: 'v31_control_file', origin, source: raw.source, error: error instanceof AppError ? error.code : 'file_unavailable' }); }
  };
  await ledger.run({ operation: 'verification', brandId: globalPublication, presetId: preset.id }, async () => {
    const discovered = await live.sources.reusableCatalogue(idea, true);
    log({ stage: 'v31_independent_catalogue', records: discovered.map(record => record.source) });
    for (const item of discovered.slice(0, 3)) await photo(item, 'independent');
    for (const url of supplied) {
      try {
        const records = await live.sources.originals(url, idea.subject);
        log({ stage: 'v31_supplied_source', source: url, count: records.length,
          documented: records.slice(0, 2).map(record => ({ license: record.rights.license, flags: record.rights.flags })) });
        if (url === supplied[2]) continue;
        for (const record of records.slice(0, 1)) await photo(record, 'supplied');
      } catch (error) { log({ stage: 'v31_supplied_source', source: url, error: error instanceof AppError ? error.code : 'source_unavailable' }); }
    }
  }, { maxRequests: 0, onComplete: cost => log({ ...cost, stage: 'v31_control_retrieval_usage' }) });

  const ready: Array<Asset & { bytes: Buffer }> = [];
  if (config.openaiKey && bySource.size) await ledger.run({ operation: 'verification', brandId: globalPublication, presetId: preset.id }, async () => {
    for (const asset of [...bySource.values()].slice(0, 3)) {
      try {
        const result = await imageWork.run('research', async () => live.model.inspect(idea, asset, await visionImage(asset.bytes)));
        log({ stage: 'v31_control_vision', source: asset.source, verdict: result.verdict, quality: result.quality, viewpoint: result.viewpoint, observation: result.visibleDetail });
        if (result.verdict === 'consistent') ready.push({ ...asset, vision: true, visualScore: result.quality, viewpoint: result.viewpoint,
          visualDetail: result.visibleDetail || undefined, visualFocus: result.focus || undefined });
      } catch (error) { log({ stage: 'v31_control_vision', source: asset.source, error: error instanceof AppError ? error.code : 'vision_unavailable' }); }
    }
    if (!ready.length) return 'partial' as const;
    const media = suggestedSequence(ready, 'portrait', idea);
    const chosen = media.slides.map(slide => ready.find(asset => asset.id === slide.id)!);
    mkdirSync(proofDirectory, { recursive: true, mode: 0o700 });
    let caption = '', music: string | null = null;
    try {
      const framedStory = { ...story, media, idea: { ...idea,
        angle: 'An orelhão phone hood photographed in a Brazilian street. Describe the documented scene and the date of the frame.',
        sources: chosen.map(asset => ({ title: asset.title, url: asset.source,
          evidence: [asset.description, asset.date, asset.visualDetail].filter(Boolean).join(' ').slice(0, 520) })) } };
      const copy = await live.write(framedStory, preset, { mode: 'draft', photos: chosen });
      caption = copy.text;
    } catch (error) { log({ stage: 'v31_control_caption', error: error instanceof AppError ? error.code : 'caption_unavailable' }); }
    if (caption) try {
      const [track] = await live.soundtrack({ ...story, caption, media }, chosen, '');
      music = track ? track.artist + ' · ' + track.title : null;
    } catch (error) { log({ stage: 'v31_control_music', error: error instanceof AppError ? error.code : 'music_unavailable' }); }
    const files = [];
    for (const [index, slide] of media.slides.entries()) {
      const bytes = await imageWork.run('preview', () => renderSlide(chosen[index].bytes, media.frame, slide));
      const name = 'orelhao-' + (index + 1) + '.jpg';
      writeFileSync(resolve(proofDirectory, name), bytes, { mode: 0o600 });
      files.push({ name, bytes: bytes.length });
    }
    if (chosen.length > 1) {
      const first = media.slides[0];
      const bytes = await imageWork.run('preview', () => renderSlide(chosen[0].bytes, media.frame, first));
      writeFileSync(resolve(proofDirectory, 'orelhao-single.jpg'), bytes, { mode: 0o600 });
    }
    log({ stage: 'v31_control_production', slides: sequenceNotes(media, ready), files, caption: caption ? prepareCaption(caption, chosen.map(asset => asset.eligibility.credit)) : '',
      music, completed: Boolean(files.length && caption && music), peakRssMiB: Math.round(process.resourceUsage().maxRSS / 1024) });
    return caption && music ? 'success' as const : 'partial' as const;
  }, { maxUsd: .12, maxRequests: 7, providerLimits: { deadline: performance.now() + 48_000, searchRequests: 0 },
    outcome: value => value, onComplete: cost => log({ ...cost, stage: 'v31_control_production_usage' }) });
}
