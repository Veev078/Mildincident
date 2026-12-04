import { z } from 'zod';
import type { Target } from '../config.ts';
import { AppError, measured } from '../errors.ts';
import { credentialedJson } from './http.ts';

const Channel = z.object({
  id: z.string(), organizationId: z.string(), name: z.string(), service: z.string(),
  isLocked: z.boolean(), isDisconnected: z.boolean(), allowedActions: z.array(z.string()),
});
export const RemotePost = z.object({
  id: z.string(), channelId: z.string(), status: z.string(), dueAt: z.string().nullable(), text: z.string(),
  assets: z.array(z.object({
    id: z.string().nullable(), status: z.string(), type: z.string(),
    image: z.object({ altText: z.string().nullable() }).nullable().optional(),
  })),
  metadata: z.object({ __typename: z.string(), type: z.string().optional() }).nullable(),
});
export type RemotePost = z.infer<typeof RemotePost>;
export type BufferMedia = { id: string; alt: string };
export interface DraftProvider {
  check(target: Target): Promise<void>;
  upload(target: Target, bytes: Buffer, name: string): Promise<string>;
  create(target: Target, caption: string, media: BufferMedia[]): Promise<string>;
  read(id: string): Promise<RemotePost | null>;
}

export class DraftRejected extends Error {}

const PostFields = 'id channelId status dueAt text assets { id status type ... on ImageAsset { image { altText } } } metadata { __typename ... on InstagramPostMetadata { type } }';

export class BufferDrafts implements DraftProvider {
  readonly token: string | undefined;
  readonly send: typeof credentialedJson;
  constructor(token: string | undefined, send = credentialedJson) {
    this.token = token;
    this.send = send;
  }

  private async graphql(query: string, variables: Record<string, unknown>) {
    if (!this.token) throw new AppError(503, 'buffer_config', 'The Buffer access token is unavailable.');
    const reply = await this.send('https://api.buffer.com', {
      method: 'POST', headers: { Authorization: 'Bearer ' + this.token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, variables }),
    });
    const payload = z.object({ data: z.record(z.string(), z.unknown()).nullable().optional(), errors: z.array(z.unknown()).optional() }).parse(reply.body);
    if (!reply.ok || payload.errors?.length || !payload.data) throw new AppError(502, 'buffer_response', 'Buffer could not confirm the request.');
    return payload.data;
  }

  async check(target: Target) {
    return measured('buffer', 'channel_read', async () => {
      const json = await this.graphql(
        'query VerifyChannel($id:ChannelId!) { channel(input:{id:$id}) { id organizationId name service isLocked isDisconnected allowedActions } }', { id: target.channelId },
      ).catch(() => {
        throw new AppError(502, 'buffer_channel_access', 'Buffer could not verify the bound channel. Check the credential and channel read access.');
      });
      const parsed = Channel.safeParse(json.channel);
      if (!parsed.success || parsed.data.service !== 'instagram' || parsed.data.id !== target.channelId
        || parsed.data.organizationId !== target.organizationId || cleanHandle(parsed.data.name) !== cleanHandle(target.handle)
        || parsed.data.isDisconnected || parsed.data.isLocked) {
        throw new AppError(409, 'buffer_channel_mismatch', 'The bound Instagram channel could not be matched or is disconnected or locked.');
      }
    });
  }

  async upload(target: Target, bytes: Buffer, name: string) {
    return measured('buffer', 'image_upload', async () => {
      const metadata = 'filename ' + Buffer.from(name).toString('base64') + ',organizationId ' + Buffer.from(target.organizationId).toString('base64');
      const reply = await this.send('https://uploads.buffer.com/uploads', {
        method: 'POST', headers: {
          Authorization: 'Bearer ' + this.token, 'Tus-Resumable': '1.0.0',
          'Content-Type': 'application/offset+octet-stream', 'Upload-Length': String(bytes.length), 'Upload-Metadata': metadata,
        }, body: new Uint8Array(bytes),
      }, 23_000).catch(() => {
        throw new AppError(502, 'buffer_upload_unavailable', 'Buffer’s media upload service could not be reached. Check access to uploads.buffer.com.');
      });
      const result = z.object({ id: z.string().min(1), status: z.literal('ready'), type: z.literal('image'), mimeType: z.literal('image/jpeg'), source: z.string().url() }).safeParse(reply.body);
      if (reply.status !== 201 || !result.success || new URL(result.data.source).protocol !== 'https:') {
        throw new AppError(502, 'buffer_upload_rejected', 'Buffer did not confirm the JPEG upload. Check the assets:write scope and retry.');
      }
      return result.data.id;
    });
  }

  async create(target: Target, text: string, media: BufferMedia[]) {
    return measured('buffer', 'draft_create', async () => {
      const data = await this.graphql(
        'mutation CreateApprovedDraft($input:CreatePostInput!) { createPost(input:$input) { __typename ... on PostActionSuccess { post { id } } } }', {
          input: {
            channelId: target.channelId, text,
            mode: 'addToQueue', schedulingType: 'notification', saveToDraft: true,
            assets: media.map(item => ({ image: { id: item.id, metadata: { altText: item.alt } } })),
            metadata: { instagram: { type: 'post', shouldShareToFeed: true } },
          },
        },
      );
      const payload = z.object({ __typename: z.string(), post: z.object({ id: z.string().min(1) }).optional() }).parse(data.createPost);
      if (payload.__typename === 'PostActionSuccess' && payload.post?.id) return payload.post.id;
      if (['InvalidInputError', 'UnauthorizedError', 'NotFoundError', 'LimitReachedError'].includes(payload.__typename)) {
        throw new DraftRejected('Buffer declined the draft. Check draft permissions, channel settings and image limits.');
      }
      throw new AppError(502, 'buffer_ambiguous', 'Buffer did not confirm whether it created the draft.');
    });
  }

  async read(id: string) {
    return measured('buffer', 'draft_read', async () => {
      const data = await this.graphql('query VerifyDraft($id:PostId!) { post(input:{id:$id}) { ' + PostFields + ' } }', { id });
      return data.post == null ? null : RemotePost.parse(data.post);
    });
  }
}

export function cleanHandle(handle: string) { return handle.trim().replace(/^@/, '').toLowerCase(); }
