import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import type { Idea, PhotoEvidence, Preset, Story } from '../../shared/domain.ts';
import type { Target } from '../config.ts';
import { inspectImage } from '../images.ts';
import { photoQueries } from './sources.ts';
import type { EditorialProvider } from './types.ts';
import type { BufferMedia, DraftProvider, RemotePost } from './buffer.ts';

const fixtureBase = 'https://archive.fixture.example/';
const title = {
  'forgotten-pop-culture': ['The Light Study tapes', 'Night Shift on Channel 4', 'A magazine for the last train', 'The Paper Signal'],
  brazil: ['Passagem cromática', 'Tipografia da Maré', 'Cinema de bairro', 'Arquivo do Som'],
  'strange-history': ['The Meridian clock trial', 'The folding cinema experiment', 'The paper observatory', 'A city of borrowed clocks'],
  'art-design': ['Light Study No. 4', 'Soft Geometry', 'The room that turned blue', 'A pavilion of folded paper'],
};

export function fixtureIdeas(preset: Preset, direction: string, previous: string[]): Idea[] {
  const names = title[preset.id as keyof typeof title] || title['art-design'];
  return names.filter(name => !previous.includes(name)).slice(0, 3).map((name, i) => {
    const place = preset.id === 'brazil' ? 'Recife, Brazil' : 'Fixture City';
    const url = fixtureBase + encodeURIComponent(name.toLowerCase().replaceAll(' ', '-'));
    return {
      title: name, subject: name, kind: 'artwork', date: '198' + (i + 1), place,
      aliases: [preset.id === 'brazil' ? 'Travessia de cor' : name + ' exhibition'],
      context: ['Studio Meridian'],
      angle: 'Geometry changes with the light in this fictional archive sequence. A wide photograph establishes the space before a tighter frame catches the surface.' + (direction ? ' Direction: ' + direction + '.' : ''),
      sources: [{ title: 'Synthetic catalogue record', url, evidence: 'Test fixture only. The fictional catalogue identifies the work, its maker and two different views.' }],
      visuals: { note: 'A room-wide frame and a closer study give the carousel a change of scale.', strength: i === 0 ? 'strong' : 'promising', leads: [{ url, note: 'Synthetic original photographs for contract testing.' }] },
    };
  });
}

async function fixtureImage(view: number) {
  const palettes = [
    { sky: '#b9a67e', floor: '#544e37', cloth: '#9f412d', light: '#eed4a3', shade: '#421f1d' },
    { sky: '#9a9582', floor: '#373a30', cloth: '#324b4f', light: '#d5cda9', shade: '#172c34' },
    { sky: '#887e89', floor: '#4c3a43', cloth: '#a25f5d', light: '#e8a47d', shade: '#4b2847' },
  ];
  const p = palettes[view % palettes.length];
  const shapes = view === 0
    ? '<path d="M180 804 386 236l320-52 373 620-290 159z" fill="' + p.shade + '"/><path d="M295 728 409 289l295-66 215 514-162 124z" fill="' + p.cloth + '"/><path d="M409 289 585 490l119-267z" fill="' + p.light + '" opacity=".62"/><path d="M683 437 919 737 757 861z" fill="#6b3027"/>'
    : '<path d="M152 144h835v910H152z" fill="' + p.shade + '"/><path d="M145 850 520 91l438 203-129 731z" fill="' + p.cloth + '"/><path d="M520 91 647 605 958 294z" fill="' + p.light + '" opacity=".74"/><path d="M145 850 647 605l182 420z" fill="' + p.sky + '" opacity=".49"/><path d="m260 750 215-525 112 381z" fill="' + p.shade + '" opacity=".38"/>';
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="1240" height="1260" viewBox="0 0 1240 1260"><defs><linearGradient id="wall" x1="0" y1="0" x2="1" y2="1"><stop stop-color="' + p.light + '"/><stop offset=".65" stop-color="' + p.sky + '"/><stop offset="1" stop-color="' + p.floor + '"/></linearGradient><filter id="texture"><feTurbulence type="fractalNoise" baseFrequency=".46" numOctaves="4" stitchTiles="stitch"/></filter><radialGradient id="v"><stop offset=".4" stop-color="transparent"/><stop offset="1" stop-color="#171511" stop-opacity=".32"/></radialGradient></defs><path fill="url(#wall)" d="M0 0h1240v1260H0z"/><path fill="' + p.floor + '" d="M0 904 1240 736v524H0z" opacity=".72"/><path fill="' + p.sky + '" d="M0 280 200 70v1090L0 1240z" opacity=".3"/>' + shapes + '<path d="M454 977 1159 740l81 128-630 232z" fill="#181512" opacity=".24"/><path d="M0 0h1240v1260H0z" fill="url(#v)"/><path d="M0 0h1240v1260H0z" filter="url(#texture)" opacity=".17"/></svg>';
  return sharp(Buffer.from(svg)).jpeg({ quality: 92 }).toBuffer();
}

export function fixturePhoto(idea: Idea, n: number): PhotoEvidence {
  const names = ['Installation view', 'Folded surface detail', 'Publication reference'];
  const url = fixtureBase + 'photos/view-' + n;
  return {
    source: url, imageUrl: url + '.jpg', sourceName: 'Fixture Archive',
    title: idea.subject + ' — ' + names[n % 3], creator: n === 1 ? 'Meridian Studio' : 'Fixture Archive',
    date: idea.date, description: 'Original synthetic catalogue view of the test installation. Fixture data only.',
    relevance: 'exact', matchNote: 'The fixture catalogue and the synthetic image identify this installation and view.',
    vision: false, visualScore: 9 - n, viewpoint: ['establishing view', 'detail', 'alternate view'][n % 3],
    rights: {
      url, kind: n < 2 ? 'item-record' : 'lead', checkedAt: new Date().toISOString(), flags: [],
      license: n === 0 ? 'https://creativecommons.org/publicdomain/zero/1.0/' : n === 1 ? 'https://creativecommons.org/licenses/by/4.0/' : '',
      statement: n < 2 ? 'Synthetic license evidence for the isolated fixture workspace.' : '',
    },
  };
}

export class FixtureEditorial implements EditorialProvider {
  readonly research = true;
  readonly vision = false;
  readonly caption = true;
  async discover({ preset, direction, previous }: { preset: Preset; direction: string; previous: string[] }) {
    return fixtureIdeas(preset, direction, previous);
  }
  async photos(story: Story, direction: string, example?: PhotoEvidence) {
    const queries = photoQueries(story.idea, direction, example);
    if (/no credible|no photos/i.test(direction)) return { assets: [], feedback: { queries, examined: 3, duplicates: 0, unavailable: [] } };
    const assets = await Promise.all([0, 1, 2].map(async n => inspectImage(await fixtureImage(n), fixturePhoto(story.idea, n))));
    const duplicate = { ...assets[0], evidence: { ...assets[0].evidence, source: fixtureBase + 'reprint', imageUrl: fixtureBase + 'reprint.jpg' } };
    const rejected = { ...assets[1], bytes: null, checksum: null, perceptualHash: null, evidence: {
      ...assets[1].evidence, imageUrl: fixtureBase + 'lookalike.jpg', title: 'A visually similar installation', relevance: 'rejected' as const,
      matchNote: 'The image record identifies a different exhibition.',
    } };
    return { assets: [...assets, duplicate, rejected], feedback: { queries, examined: 5, duplicates: 0, unavailable: [] } };
  }
  async write(story: Story, _preset: Preset, operation: { selection?: string }) {
    return {
      text: operation.selection ? operation.selection.trim() + ' [fixture edit]' :
        'An installation in two distances.\n\n' + story.idea.subject + ' begins with the room and ends at the fold. The change of scale is the story.\n\nSource: synthetic catalogue.',
      method: 'Fixture caption',
    };
  }
}

export class FixtureDrafts implements DraftProvider {
  readonly posts = new Map<string, RemotePost>();
  async check(target: Target) {
    if (target.channelId !== 'fixture-instagram') throw new Error('Unexpected fixture channel.');
  }
  async upload(_target: Target, _bytes: Buffer, _name: string) { return 'fixture-media-' + randomUUID(); }
  async create(target: Target, text: string, media: BufferMedia[]) {
    const id = 'fixture-draft-' + randomUUID();
    this.posts.set(id, {
      id, channelId: target.channelId, status: 'draft', dueAt: null, text,
      metadata: { __typename: 'InstagramPostMetadata', type: 'post' },
      assets: media.map(asset => ({ id: asset.id, type: 'image', status: 'ready', image: { altText: asset.alt } })),
    });
    return id;
  }
  async read(id: string) { return this.posts.get(id) || null; }
}
