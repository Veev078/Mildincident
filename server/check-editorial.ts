import { emptyCreative, type Asset, type DiscoveryHistory, type Preset, type Story } from '../shared/domain.ts';
import { suggestedSequence } from '../shared/production.ts';
import { configuration, presets } from './config.ts';
import { AppError } from './errors.ts';
import { LiveEditorial, type DiscoveryReport } from './providers/editorial.ts';
import { existsSync } from 'node:fs';
import { Store } from './db.ts';
import { UsageLedger } from './usage-ledger.ts';
import { imageRights } from './rights.ts';

const cases = ['brazil-en', 'brazil-pt', 'pop-culture', 'art-design', 'custom'] as const;
type Case = typeof cases[number];

function brief(name: Case): { preset: Preset; direction: string } {
  const key = name.startsWith('brazil') ? 'brazil' : name === 'pop-culture' ? 'forgotten-pop-culture' : 'art-design';
  const preset = { ...presets.find(preset => preset.id === key)! };
  if (name === 'brazil-pt') preset.language = 'pt-BR';
  if (name !== 'custom') return { preset, direction: '' };
  return {
    preset: { ...preset, id: 'repair-culture', name: 'Repair Culture',
      niche: 'People repairing and remaking everyday objects in community workshops',
      audience: 'Readers who want to see a specific repair and the people around it',
      topics: ['community repair workshops', 'textile repair', 'repairs of ordinary objects'],
      exclusions: ['generic sustainability tips', 'commercial profiles', 'restoration before-and-after lists'],
      geography: '', era: '', researchLanguages: ['en'] },
    direction: 'Find a specific public project or maker repair with a surprising technique and original photographs. Keep the subject within community repair.',
  };
}

function errorCode(error: unknown) {
  return error instanceof AppError ? error.code : 'unexpected';
}

async function checkCase(live: LiveEditorial, ledger: UsageLedger, name: Case, history: DiscoveryHistory[]) {
  const started = performance.now();
  const { preset, direction } = brief(name);
  return ledger.run({ operation: 'verification', presetId: preset.id }, async usage => {
    let selection: DiscoveryReport | undefined;
    const images: Asset[] = [];
    const extra: { photos?: { exact?: number; ready?: number; unavailable: string[] }; caption?: string; track?: string; errors: Record<string, string> } = { errors: {} };
    try {
      const ideas = await live.discover({ preset, direction, previous: history.map(item => item.subject), history },
        report => { selection = report; });
      const story: Story = {
        id: 'editorial-smoke', brandId: 'editorial-smoke', presetId: preset.id, preset, direction,
        status: 'approved', idea: ideas[0], caption: '', creative: emptyCreative(), revision: 1,
        media: { frame: 'portrait', slides: [] }, createdAt: '', updatedAt: '',
      };
      for (const idea of ideas) history.push({ subject: idea.subject, title: idea.title,
        family: idea.commission?.sketch?.subjectFamily, aliases: idea.aliases });
      if (name === 'brazil-pt' || name === 'art-design') {
        try {
          const { assets, feedback } = await live.photos(story, '', undefined, 3);
          const available = assets.filter(asset => asset.bytes).map(({ evidence, width, height }, index): Asset => ({
            ...evidence, width, height, id: 'source-' + index, hasImage: true, eligibility: imageRights(evidence, true),
          }));
          const media = suggestedSequence(available, 'portrait', story.idea);
          images.push(...media.slides.flatMap(slide => available.find(asset => asset.id === slide.id) || []));
          extra.photos = { exact: feedback.stages?.exact, ready: feedback.stages?.ready, unavailable: feedback.unavailable };
        } catch (error) { extra.errors.photos = errorCode(error); }
      }
      try {
        story.caption = (await live.write(story, preset, { mode: 'draft', photos: images })).text;
        extra.caption = story.caption;
      } catch (error) { extra.errors.caption = errorCode(error); }
      if (name === 'pop-culture') {
        try {
          const [track] = await live.soundtrack(story, images, '');
          if (track) extra.track = track.artist + ' — ' + track.title;
          else extra.errors.music = 'no_verified_track';
        } catch (error) { extra.errors.music = errorCode(error); }
      }
      return { case: name, language: preset.language, status: extra.caption ? 'generated' : 'caption_failed',
        selection, ideas: ideas.map(idea => ({
          title: idea.title, subject: idea.subject, pitch: idea.commission?.pitch, pillar: idea.commission?.sketch?.pillar,
          era: idea.commission?.sketch?.era, photo: idea.visuals.check, coverSource: idea.visuals.coverSource,
          evidence: idea.commission?.sketch?.hingeSources[0],
        })), captionPhotoCount: images.length, ...extra, usage, ms: Math.round(performance.now() - started) };
    } catch (error) {
      const code = errorCode(error);
      const status = ['editorial_no_pass', 'no_grounded_ideas', 'repeated_ideas'].includes(code) ? 'no_shortlist' : 'blocked';
      return { case: name, status, code, selection, usage, ms: Math.round(performance.now() - started) };
    }
  }, { maxRequests: 24, outcome: result => result.status === 'generated'
    ? 'errors' in result && Object.keys(result.errors).length ? 'partial' : 'success' : 'failed' });
}

async function main() {
  const [authorization, selected] = process.argv.slice(2);
  if (authorization !== '--live' || (selected !== 'all' && !cases.some(name => name === selected))) {
    console.error('Usage: npm run check:editorial -- --live <' + [...cases, 'all'].join('|') + '>');
    process.exitCode = 2;
    return;
  }
  const config = configuration();
  if (config.fixture || !config.openaiKey) {
    console.error(JSON.stringify({ operation: 'editorial_smoke', status: 'blocked', code: config.fixture ? 'fixture_mode' : 'openai_config' }));
    process.exitCode = 2;
    return;
  }
  if (process.env.MI_RENDER_STAGING === '1' && !existsSync(config.databasePath)) {
    console.error(JSON.stringify({ operation: 'editorial_smoke', status: 'blocked', code: 'persistent_usage_ledger_required' }));
    process.exitCode = 2;
    return;
  }
  const live = new LiveEditorial(config);
  const store = new Store(config.databasePath, false, config.brands);
  const ledger = new UsageLedger(store);
  const history: DiscoveryHistory[] = [];
  const selectedCases = selected === 'all' ? cases : [selected as Case];
  let successful = 0;
  try {
    for (const name of selectedCases) {
      const result = await checkCase(live, ledger, name, history);
      // The output uses built-in briefs and public sources. No Buffer client is opened.
      console.log(JSON.stringify({ operation: 'editorial_smoke', reasoningModel: live.model.model, visionModel: live.model.visionModel, ...result }));
      if (result.status === 'generated') successful++;
    }
    if (successful !== selectedCases.length) process.exitCode = 1;
  } finally { store.db.close(); }
}
await main();
