import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BufferDrafts } from '../server/providers/buffer.ts';
import { verifyRemote } from '../server/publication.ts';
import type { Snapshot } from '../server/db.ts';

const target = { organizationId: 'org-example', channelId: 'channel-example', handle: 'my-example' };
const copy = 'The approved text\n\nImage credits\nArchive';
const media = [{ id: 'uploaded-1', alt: 'Opening image' }, { id: 'uploaded-2', alt: 'Detail image' }];
const post = {
  id: 'draft-test', channelId: target.channelId, status: 'draft', dueAt: null, text: copy,
  assets: media.map(asset => ({ id: asset.id, type: 'image', status: 'ready', image: { altText: asset.alt } })),
  metadata: { __typename: 'InstagramPostMetadata', type: 'post' },
};

test('Buffer adapter preflights exact Instagram target, uploads JPEG, creates draft only and reads it independently', async () => {
  const calls: string[] = [];
  const provider = new BufferDrafts('fixture-token', async (url, options) => {
    assert.equal((options.headers as Record<string, string>).Authorization, 'Bearer fixture-token');
    if (url === 'https://uploads.buffer.com/uploads') {
      calls.push('upload');
      assert.equal((options.headers as Record<string, string>)['Tus-Resumable'], '1.0.0');
      assert.match((options.headers as Record<string, string>)['Upload-Metadata'], /organizationId/);
      assert.ok(options.body instanceof Uint8Array);
      return { status: 201, ok: true, body: { id: 'uploaded-1', status: 'ready', type: 'image', mimeType: 'image/jpeg', source: 'https://buffer.example.org/image.jpg' } };
    }
    const { query, variables } = JSON.parse(String(options.body));
    assert.equal(url, 'https://api.buffer.com');
    if (query.includes('VerifyChannel')) {
      calls.push('channel read');
      assert.equal(variables.id, target.channelId);
      return { status: 200, ok: true, body: { data: { channel: { id: target.channelId, organizationId: target.organizationId, service: 'instagram', name: target.handle, isLocked: false, isDisconnected: false, allowedActions: ['manageUpdates'] } } } };
    }
    if (query.includes('CreateApprovedDraft')) {
      calls.push('draft write');
      assert.deepEqual(variables.input, {
        channelId: target.channelId, text: copy, mode: 'addToQueue', schedulingType: 'notification', saveToDraft: true,
        assets: media.map(item => ({ image: { id: item.id, metadata: { altText: item.alt } } })),
        metadata: { instagram: { type: 'post', shouldShareToFeed: true } },
      });
      assert.equal('dueAt' in variables.input, false);
      return { status: 200, ok: true, body: { data: { createPost: { __typename: 'PostActionSuccess', post: { id: post.id } } } } };
    }
    calls.push('draft read');
    assert.equal(variables.id, post.id);
    return { status: 200, ok: true, body: { data: { post } } };
  });
  await provider.check(target);
  assert.equal(await provider.upload(target, Buffer.from('jpeg'), 'one.jpg'), 'uploaded-1');
  assert.equal(await provider.create(target, copy, media), post.id);
  assert.deepEqual(await provider.read(post.id), post);
  assert.deepEqual(calls, ['channel read', 'upload', 'draft write', 'draft read']);
  await assert.rejects(provider.check({ ...target, handle: 'other-brand' }), /could not be matched/);
});

test('verification requires unscheduled draft, exact caption, ordered media IDs, alt text and Instagram post metadata', () => {
  const snapshot: Snapshot = { target, frame: 'portrait', text: copy, slides: media.map((item, n) => ({ id: 'local-' + n, checksum: 'f', alt: item.alt, x: 50, y: 50 })) };
  const check = (candidate: typeof post | null) => verifyRemote(candidate, post.id, snapshot, media.map(item => item.id));
  assert.equal(check(post), true);
  assert.equal(check(null), false);
  assert.equal(check({ ...post, dueAt: '2027-01-01T00:00:00Z' } as unknown as typeof post), false);
  assert.equal(check({ ...post, status: 'scheduled' }), false);
  assert.equal(check({ ...post, channelId: 'other-channel' }), false);
  assert.equal(check({ ...post, text: copy + ' ' }), false);
  assert.equal(check({ ...post, assets: [...post.assets].reverse() }), false);
  assert.equal(check({ ...post, assets: [{ ...post.assets[0], image: { altText: 'Different alt' } }, post.assets[1]] }), false);
  assert.equal(check({ ...post, metadata: { __typename: 'InstagramPostMetadata', type: 'reel' } }), false);
});
