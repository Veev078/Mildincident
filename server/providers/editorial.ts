import sharp from 'sharp';
import type { Configuration } from '../config.ts';
import type { AssetWrite } from '../db.ts';
import type { Asset, CaptionOptions, PhotoEvidence, Idea, Preset, Story } from '../../shared/domain.ts';
import { AppError } from '../errors.ts';
import { editorialResolution, inspectImage } from '../images.ts';
import { PublicHttp, PHOTO_BYTES_MAX } from './http.ts';
import { OpenAIEditorial } from './openai.ts';
import { classify, OriginalSources, photoQueries } from './sources.ts';
import type { EditorialProvider } from './types.ts';
import { MusicBrainz } from './music.ts';
import { imageRights } from '../rights.ts';

export const sourceAdapterHosts = [
  'api.openverse.org', 'api.artic.edu', 'www.artic.edu', 'loc.gov', 'www.loc.gov', 'tile.loc.gov', 'cdn.loc.gov',
  'collectionapi.metmuseum.org', 'images.metmuseum.org',
];
const declinedPhoto = (evidence: PhotoEvidence): AssetWrite => ({
  evidence, width: 0, height: 0, bytes: null, checksum: null, perceptualHash: null,
});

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

  async discover({ preset, direction, previous }: { preset: Preset; direction: string; previous: string[] }) {
    const ideas = await this.model.discover(preset, direction, previous);
    const assessed = await Promise.all(ideas.map(async idea => {
      const checks = await Promise.allSettled(idea.visuals.leads.slice(0, 2).map(lead => this.sources.originals(lead.url, idea.subject)));
      const relevant = new Set(checks.flatMap(result => result.status === 'fulfilled' ? result.value : [])
        .filter(photo => classify(idea, photo).relevance === 'exact').map(photo => photo.imageUrl));
      const strength = relevant.size > 1 ? 'strong' : relevant.size === 1 ? 'promising' : 'limited';
      return { ...idea, visuals: { ...idea.visuals, strength: strength as Idea['visuals']['strength'],
        note: relevant.size ? idea.visuals.note : 'Original image availability needs a closer check. ' + idea.visuals.note.slice(0, 425) } };
    }));
    return assessed;
  }

  async photos(story: Story, direction: string, example: PhotoEvidence | undefined) {
    const queries = photoQueries(story.idea, direction || story.direction, example, story.preset);
    const searchTasks = [
      this.model.leads(story, queries, direction, example).then(leads => leads.map(lead => lead.url)),
      this.sources.searchArchive(story.idea),
      this.sources.searchIndex(story.idea.subject + ' ' + (story.idea.date.match(/\d{4}/)?.[0] || ''), story.idea.subject),
      ...(story.idea.aliases[0] ? [this.sources.searchIndex(story.idea.aliases[0], story.idea.subject)] : []),
    ];
    const found = await Promise.allSettled(searchTasks);
    const unavailable = found.flatMap((result, i) => result.status === 'rejected'
      ? [['AI source search', 'Original archive catalogue', 'Openverse source index', 'Openverse source index'][i]] : []);
    const initial = story.idea.visuals.leads.map(lead => lead.url);
    const pages = [...new Set([
      ...initial,
      ...found.flatMap(result => result.status === 'fulfilled' ? result.value : []),
    ])].slice(0, 12);
    if (!pages.length && unavailable.length === found.length) {
      throw new AppError(503, 'photo_research_unavailable', 'Original photo research is unavailable. Check provider access or add a photo from a documented original source.');
    }
    const results: AssetWrite[] = [];
    let pageFailures = 0;
    const originals = new Map<string, PhotoEvidence>();
    for (let offset = 0; offset < pages.length; offset += 4) {
      const checked = await Promise.allSettled(pages.slice(offset, offset + 4).map(page => this.sources.originals(page, story.idea.subject)));
      for (const result of checked) {
        if (result.status === 'rejected') { pageFailures++; continue; }
        for (const original of result.value) {
          if (!original.imageUrl || originals.has(original.imageUrl)) continue;
          originals.set(original.imageUrl, { ...original, ...classify(story.idea, original) });
        }
      }
    }
    const near = [...originals.values()].filter(photo => photo.relevance === 'exact' || photo.relevance === 'contextual');
    near.sort((a, b) => Number(b.relevance === 'exact') - Number(a.relevance === 'exact') ||
      Number(imageRights(b, true).status === 'ready') - Number(imageRights(a, true).status === 'ready'));
    results.push(...[...originals.values()].filter(photo => !near.includes(photo)).slice(0, 8).map(declinedPhoto));
    let visionFailures = 0;
    let imageFailures = 0;
    const candidates = near.slice(0, 8);
    for (let offset = 0; offset < candidates.length; offset += 4) {
      const inspected = await Promise.allSettled(candidates.slice(offset, offset + 4).map(async (photo, i) => {
        const reply = await this.sources.http.get(photo.imageUrl!, PHOTO_BYTES_MAX, 'image/jpeg,image/png,image/webp');
        const image = await inspectImage(reply.bytes, { ...photo, imageUrl: reply.url });
        if (!editorialResolution(image.width, image.height)) {
          image.evidence.relevance = 'rejected';
          image.evidence.matchNote = 'The verified original is below the carousel resolution threshold.';
          image.bytes = null;
          return image;
        }
        if (this.vision && offset + i < 6 && image.bytes) {
          try {
            const jpeg = await sharp(image.bytes).resize({ width: 1024, height: 1024, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer();
            const result = await this.model.inspect(story.idea, image.evidence, jpeg);
            image.evidence.vision = true;
            image.evidence.matchNote += ' ' + result.detail;
            image.evidence.visualScore = result.quality;
            image.evidence.viewpoint = result.viewpoint;
            if (result.verdict === 'conflict' || result.verdict === 'uncertain') {
              image.evidence.relevance = result.verdict === 'conflict' ? 'rejected' : 'uncertain';
              image.bytes = null;
            }
          } catch {
            visionFailures++;
          }
        }
        if (!image.evidence.vision && image.evidence.rights.kind !== 'item-record') {
          image.evidence.relevance = 'uncertain';
          image.evidence.matchNote = 'The source is a lead. Vision has not confirmed the photograph against the original record.';
          image.bytes = null;
        }
        return image;
      }));
      for (const result of inspected) {
        if (result.status === 'fulfilled' && result.value) results.push(result.value);
        if (result.status === 'rejected') imageFailures++;
      }
    }
    if (pageFailures || imageFailures) unavailable.push((pageFailures + imageFailures) + ' original source or image requests');
    if (visionFailures) unavailable.push(visionFailures + ' vision checks');
    return {
      assets: results,
      feedback: { queries, examined: pages.length, duplicates: 0, unavailable: [...new Set(unavailable)] },
    };
  }

  async write(story: Story, preset: Preset, options: CaptionOptions) {
    if (this.caption) return { text: await this.model.caption(story, preset, options), method: 'AI caption proposal' };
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
      : originals.find(photo => classify(idea, photo).relevance === 'exact') || originals[0];
    if (original?.imageUrl && (!input.imageUrl || original.imageUrl === input.imageUrl)) {
      const response = await this.sources.http.get(original.imageUrl, PHOTO_BYTES_MAX, 'image/jpeg,image/png,image/webp')
        .catch(error => { if (!file) throw error; return null; });
      if (response) {
        const details = { ...original, imageUrl: response.url };
        const checked = await inspectImage(response.bytes, { ...details, ...classify(idea, details) });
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
      relevance: input.exact ? 'exact' : 'uncertain', vision: false, viewpoint: 'other', visualScore: 0,
      matchNote: input.exact ? 'Original image identified by the editor.' : 'The exact subject has not been confirmed.',
      rights: { kind: 'lead', url: input.source, license: '', statement: '', flags: [], checkedAt: new Date().toISOString() },
    };
    return inspectImage(file || reply!.bytes, photo);
  }
}
