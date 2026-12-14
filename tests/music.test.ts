import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MusicBrainz, type TrackLead } from '../server/providers/music.ts';
import { OriginalSources } from '../server/providers/sources.ts';
import { imageRights } from '../server/rights.ts';
import type { PublicHttp } from '../server/providers/http.ts';

test('catalogue verification requires exact recording and artist credit', async () => {
  const id = 'be4dea40-c2b9-4643-8296-77927c0fb860';
  const provider = new MusicBrainz({
    async json(url) {
      assert.equal(url.hostname, 'musicbrainz.org');
      assert.equal(url.pathname, '/ws/2/recording');
      assert.equal(url.searchParams.get('query'), 'recording:"A Cidade" AND artist:"Chico Science & Nação Zumbi"');
      const item = { id, title: 'A Cidade', 'first-release-date': '1994', 'artist-credit': [{ name: 'Chico Science & Nação Zumbi' }] };
      return { recordings: [
        { ...item, id: '6918e68b-4905-4986-91ac-f9fdb4579502', 'artist-credit': [{ name: 'A tribute band' }] },
        { ...item, id: '43e83552-3756-4949-93a7-2adfd331e726', title: 'A Cidade (Live)' }, item,
      ] };
    },
  });
  const track = await provider.find({ artist: 'Chico Science & Nação Zumbi', title: 'A Cidade', mood: 'Percussive', rationale: 'Matches the Recife music scene.' });
  assert.equal(track?.id, id);
  assert.equal(track?.year, '1994');
  assert.equal(track?.source, 'musicbrainz');
  assert.equal(track?.url, 'https://musicbrainz.org/recording/' + id);
});

test('Met adapter uses the primary image and exact item rights with no domain-wide grant', async () => {
  let publicDomain = true;
  const sources = new OriginalSources({
    async json(url: URL) {
      assert.equal(url.href, 'https://collectionapi.metmuseum.org/public/collection/v1/objects/283118');
      return {
        objectID: 283118, isPublicDomain: publicDomain, primaryImage: 'https://images.metmuseum.org/fixture-original.jpg',
        title: 'Pierrot Running', artistDisplayName: 'Nadar', objectDate: '1854–55',
        constituents: [{ role: 'Artist', name: 'Nadar' }, { role: 'Photographer', name: 'Adrien Tournachon' }],
      };
    },
  } as PublicHttp);
  const url = 'https://www.metmuseum.org/art/collection/search/283118';
  const [image] = await sources.originals(url, 'Pierrot Running');
  assert.equal(image.creator, 'Nadar and Adrien Tournachon');
  assert.equal(imageRights({ ...image, relevance: 'exact' }, true).status, 'ready');
  publicDomain = false;
  const [restricted] = await sources.originals(url, 'Pierrot Running');
  assert.equal(imageRights({ ...restricted, relevance: 'exact' }, true).status, 'research');
});

test('catalogue outage falls back to an independently matched Apple recording', async () => {
  let primary = 0;
  const provider = new MusicBrainz({
    async json(url) {
      if (url.hostname === 'musicbrainz.org') { primary++; throw new Error('catalogue unavailable'); }
      assert.equal(url.hostname, 'itunes.apple.com');
      assert.equal(url.searchParams.get('country'), 'BR');
      const record = { trackId: 25, kind: 'song', artistName: 'Nara Leão', trackName: 'Diz Que Fui por Aí',
        trackViewUrl: 'https://music.apple.com/br/album/record/20?i=25', releaseDate: '1964-01-01' };
      return { results: [{ ...record, trackId: 24, trackName: 'Diz Que Fui por Aí (Live)' }, record] };
    },
  });
  const lead = { artist: 'Nara Leão', title: 'Diz Que Fui por Aí', mood: 'Gentle syncopation', rationale: 'Space for the opening line.' };
  assert.equal((await provider.find(lead, 'BR'))?.id, 'apple-25');
  assert.equal((await provider.find(lead, 'BR'))?.source, 'apple');
  assert.equal(primary, 1);
});

test('a failed recording can be replaced by an independently verified choice for the same musical direction', async t => {
  const provider = new MusicBrainz({ async json() { throw new Error('stub catalogue lookup'); } });
  const find = t.mock.method(provider, 'find', async (lead: TrackLead) => lead.title === 'Unconfirmed' ? null : {
    ...lead, id: lead.title, year: '', url: 'https://musicbrainz.org/recording/example', source: 'musicbrainz' as const,
  });
  const lead = (artist: string, title: string, direction: TrackLead['direction']): TrackLead =>
    ({ artist, title, direction, mood: 'Night rhythm', rationale: 'A steady pulse beneath the opening frame.' });
  const tracks = await provider.shortlist([
    lead('First Artist', 'Unconfirmed', 'overall'), lead('Second Artist', 'A scene recording', 'cultural'),
    lead('Third Artist', 'A club recording', 'contemporary'), lead('Fourth Artist', 'An early recording', 'nostalgic'),
    lead('Fifth Artist', 'An unexpected recording', 'contrast'), lead('First Artist', 'The verified alternative', 'overall'),
  ]);
  assert.equal(find.mock.callCount(), 6);
  assert.equal(tracks[0].title, 'The verified alternative');
  assert.deepEqual(tracks.map(track => track.direction), ['overall', 'cultural', 'contemporary', 'nostalgic', 'contrast']);
  assert.equal(new Set(tracks.map(track => track.artist)).size, 5);
});

test('music refresh favors a creative fit and skips previous recordings and incidental named artists', async t => {
  const provider = new MusicBrainz({ async json() { throw new Error('stub catalogue lookup'); } });
  const find = t.mock.method(provider, 'find', async (lead: TrackLead) => ({
    ...lead, id: lead.title, year: '', url: 'https://musicbrainz.org/recording/example', source: 'musicbrainz' as const,
  }));
  const lead = (artist: string, title: string, direction: TrackLead['direction']): TrackLead =>
    ({ artist, title, direction, mood: 'Patient rhythm', rationale: 'Leaves room for the closing frame.' });
  const old = lead('Earlier Artist', 'Already suggested', 'overall');
  const previous = await find(old);
  assert.ok(previous);
  const tracks = await provider.shortlist([
    old, lead('Named Singer', 'Matching headline', 'overall'), lead('Different Artist', 'A different rhythm', 'overall'),
    lead('Named Singer', 'A local recording', 'cultural'), lead('Other Named Artist', 'Another literal association', 'contemporary'),
    lead('New Voice', 'A club recording', 'contemporary'),
  ], 'BR', { previous: [previous], storyText: 'The article mentions Named Singer and Other Named Artist.' });
  assert.equal(tracks[0].title, 'A different rhythm');
  assert.ok(!tracks.some(track => track.title === old.title));
  assert.equal(tracks.filter(track => ['Named Singer', 'Other Named Artist'].includes(track.artist)).length, 1);
});
