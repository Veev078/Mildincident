import { setTimeout } from 'node:timers/promises';
import { z } from 'zod';
import { musicDirections, type MusicDirection, type MusicTrack } from '../../shared/domain.ts';
import { AppError, measured } from '../errors.ts';
import { normalized } from './sources.ts';
import type { PublicHttp } from './http.ts';

export type TrackLead = { artist: string; title: string; mood: string; rationale: string; direction?: MusicDirection };
const catalogueId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const recording = z.object({
  id: z.string().regex(catalogueId), title: z.string().min(1).max(240),
  'first-release-date': z.string().max(20).optional(),
  'artist-credit': z.array(z.object({ name: z.string(), joinphrase: z.string().optional(), artist: z.object({ name: z.string() }).optional() })).min(1),
});
const catalogue = z.object({ recordings: z.array(z.unknown()).max(12) });
const appleSong = z.object({
  trackId: z.number().int().positive(), kind: z.literal('song'), artistName: z.string(),
  trackName: z.string(), trackViewUrl: z.string().url(), releaseDate: z.string().optional(),
});
const escapeTerms = (value: string) => value.replace(/["\\]/g, '\\$&');
const identity = (artist: string, title: string) => normalized(artist) + '|' + normalized(title);

export class MusicBrainz {
  private readonly http: Pick<PublicHttp, 'json'>;
  private tail: Promise<void> = Promise.resolve();
  private next = 0;
  private retryPrimaryAfter = 0;
  constructor(http: Pick<PublicHttp, 'json'>) { this.http = http; }

  private async primary(lead: TrackLead): Promise<MusicTrack | null> {
    const url = new URL('https://musicbrainz.org/ws/2/recording');
    url.search = new URLSearchParams({
      query: 'recording:"' + escapeTerms(lead.title) + '" AND artist:"' + escapeTerms(lead.artist) + '"',
      fmt: 'json', limit: '8',
    }).toString();
    const job = this.tail.then(async () => {
      if (Date.now() < this.next) await setTimeout(this.next - Date.now());
      this.next = Date.now() + 1100;
      return measured('musicbrainz', 'verify_recording', () => this.http.json(url));
    });
    this.tail = job.then(() => undefined, () => undefined);
    const candidates = catalogue.parse(await job).recordings.flatMap(raw => {
      const parsed = recording.safeParse(raw);
      return parsed.success ? [parsed.data] : [];
    });
    const exact = candidates.flatMap(candidate => {
      const credits = candidate['artist-credit'];
      const artist = credits.map(credit => credit.name + (credit.joinphrase || '')).join('');
      const canonical = credits.map(credit => (credit.artist?.name || credit.name) + (credit.joinphrase || '')).join('');
      if (identity(artist, candidate.title) !== identity(lead.artist, lead.title)
        && identity(canonical, candidate.title) !== identity(lead.artist, lead.title)) return [];
      return [{
        id: candidate.id, artist, title: candidate.title, year: candidate['first-release-date']?.match(/^\d{4}/)?.[0] || '',
        mood: lead.mood, rationale: lead.rationale, direction: lead.direction, url: 'https://musicbrainz.org/recording/' + candidate.id, source: 'musicbrainz' as const,
      }];
    });
    return exact.sort((a, b) => (a.year || '9999').localeCompare(b.year || '9999'))[0] || null;
  }

  async find(lead: TrackLead, market = 'US'): Promise<MusicTrack | null> {
    if (Date.now() >= this.retryPrimaryAfter) {
      try {
        const track = await this.primary(lead);
        if (track) return track;
      } catch {
        this.retryPrimaryAfter = Date.now() + 60_000;
      }
    }
    const url = new URL('https://itunes.apple.com/search');
    url.search = new URLSearchParams({ term: lead.artist + ' ' + lead.title, country: market, media: 'music', entity: 'song', limit: '8' }).toString();
    const rows = z.object({ results: z.array(z.unknown()).max(12) }).parse(
      await measured('apple_catalogue', 'verify_recording', () => this.http.json(url)),
    ).results;
    for (const row of rows) {
      const parsed = appleSong.safeParse(row);
      if (!parsed.success) continue;
      const track = parsed.data;
      if (identity(track.artistName, track.trackName) !== identity(lead.artist, lead.title)) continue;
      const link = new URL(track.trackViewUrl);
      if (link.protocol !== 'https:' || !['music.apple.com', 'itunes.apple.com'].includes(link.hostname) || link.username || link.password || link.port) continue;
      return { id: 'apple-' + track.trackId, artist: track.artistName, title: track.trackName,
        year: track.releaseDate?.match(/^\d{4}/)?.[0] || '', mood: lead.mood, rationale: lead.rationale, direction: lead.direction, url: link.href, source: 'apple' };
    }
    return null;
  }

  async shortlist(leads: TrackLead[], market?: string, options: { previous?: readonly MusicTrack[]; storyText?: string; direction?: string } = {}) {
    const previous = new Set((options.previous || []).map(track => identity(track.artist, track.title)));
    const story = ' ' + normalized(options.storyText || '') + ' ';
    const direction = ' ' + normalized(options.direction || '') + ' ';
    const literal = (lead: TrackLead) => {
      const name = normalized(lead.artist);
      return name.length >= 4 && story.includes(' ' + name + ' ') && !direction.includes(' ' + name + ' ');
    };
    const candidates = leads.slice(0, 8).filter(lead => !previous.has(identity(lead.artist, lead.title)));
    const artists = new Set<string>();
    const firstChoices = musicDirections.flatMap(direction => {
      const matches = candidates.filter(candidate => candidate.direction === direction && !artists.has(normalized(candidate.artist)));
      const lead = matches.find(candidate => !literal(candidate)) || matches[0];
      if (!lead) return [];
      artists.add(normalized(lead.artist));
      return [lead];
    });
    const tracks: MusicTrack[] = [];
    const seen = new Set<string>();
    const pickedArtists = new Set<string>();
    let literalPick = false;
    let failures = 0;
    for (const lead of [...firstChoices, ...candidates.filter(candidate => !firstChoices.includes(candidate))]) {
      const key = identity(lead.artist, lead.title);
      const artist = normalized(lead.artist);
      if (seen.has(key) || pickedArtists.has(artist) || literalPick && literal(lead)) continue;
      seen.add(key);
      try {
        const track = await this.find(lead, market);
        if (track && !previous.has(identity(track.artist, track.title)) && !pickedArtists.has(normalized(track.artist)) &&
            !tracks.some(existing => existing.id === track.id)) {
          tracks.push(track);
          pickedArtists.add(normalized(track.artist));
          literalPick ||= literal(lead);
        }
      } catch {
        failures++;
        if (failures >= 2) break;
      }
      if (tracks.length === 5) break;
    }
    if (!tracks.length && failures) throw new AppError(502, 'music_catalogue', 'The recording catalogues could not verify these tracks. Try again or add a track manually.');
    if (!tracks.length) throw new AppError(422, 'music_no_matches', 'No exact catalogue matches. Try a more specific scene, era or artist, or enter a track.');
    const preference = (track: MusicTrack) => track.direction ? musicDirections.indexOf(track.direction) : musicDirections.length;
    return tracks.sort((a, b) => preference(a) - preference(b));
  }
}
