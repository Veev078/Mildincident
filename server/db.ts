import { mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { emptyCreative, presetInput, type CaptionBasis, type CreativeReference, type CreativeGuidance, type Asset, type Brand, type Creative, type DiscoveryHistory, type Idea, type Media, type MusicChoice, type PhotoEvidence, type Preset, type PresetInput, type Receipt, type ReceiptState, type Story } from '../shared/domain.ts';
import { presets, previousPresets, type Target } from './config.ts';
import { AppError } from './errors.ts';
import { imageRights } from './rights.ts';

type Row = Record<string, unknown>;
export type StoredAsset = Asset & { checksum: string | null; perceptualHash: string | null; bytes: Buffer | null };
export type AssetWrite = {
  evidence: PhotoEvidence; width: number; height: number;
  checksum: string | null; perceptualHash: string | null; bytes: Buffer | null;
};
export type Snapshot = {
  target: Target; text: string; slides: Array<{ id: string; checksum: string; alt: string; x: number; y: number }>;
  frame: Media['frame'];
  music?: MusicChoice;
};
export type Attempt = Receipt & { attemptId: string; snapshot: Snapshot; fingerprint: string; mediaIds: string[] };

export const now = () => new Date().toISOString();
const defaultMedia: Media = { frame: 'portrait', slides: [] };
const applicationId = 0x4d495632;
const identityPart = (value: string) => value.normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

function presetFrom(row: Row): Preset {
  return { ...JSON.parse(String(row.profile)), id: String(row.id), revision: Number(row.revision) };
}

function storyFrom(row: Row): Story {
  const idea = JSON.parse(String(row.idea)) as Idea;
  if (idea.visuals.preview || row.has_preview === 1) {
    idea.visuals.hasPreview = true;
    delete idea.visuals.preview;
  }
  return {
    id: String(row.id), brandId: String(row.brand_id), presetId: String(row.preset_id),
    preset: JSON.parse(String(row.preset_snapshot)),
    direction: String(row.direction), status: row.status as Story['status'],
    idea, caption: String(row.caption),
    media: JSON.parse(String(row.media)), revision: Number(row.revision),
    creative: { ...emptyCreative(), ...JSON.parse(String(row.creative)) },
    createdAt: String(row.created_at), updatedAt: String(row.updated_at),
  };
}

function assetFrom(row: Row): StoredAsset {
  const evidence = JSON.parse(String(row.evidence)) as PhotoEvidence;
  const hasBytes = row.bytes instanceof Uint8Array;
  const hasImage = hasBytes || row.has_image === 1;
  return {
    ...evidence, id: String(row.id), width: Number(row.width), height: Number(row.height), hasImage,
    eligibility: imageRights(evidence, hasImage),
    checksum: row.checksum as string | null, perceptualHash: row.perceptual_hash as string | null,
    bytes: hasBytes ? Buffer.from(row.bytes as Uint8Array) : null,
  };
}

export function publicAsset(asset: StoredAsset): Asset {
  const { checksum: _checksum, perceptualHash: _hash, bytes: _bytes, ...rest } = asset;
  return rest;
}

export function publicReceipt(attempt: Attempt | null): Receipt | null {
  if (!attempt) return null;
  const { attemptId: _id, snapshot: _snapshot, fingerprint: _fingerprint, mediaIds: _media, ...receipt } = attempt;
  return receipt;
}

export class Store {
  readonly db: DatabaseSync;
  readonly fixture: boolean;

  constructor(path: string, fixture: boolean, brands: Brand[]) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(path);
    this.fixture = fixture;
    try {
      this.db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
      this.transaction(() => {
        const version = Number(this.db.prepare('PRAGMA user_version').get()?.user_version);
        const id = Number(this.db.prepare('PRAGMA application_id').get()?.application_id);
        const occupied = this.db.prepare("SELECT 1 FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' LIMIT 1").get();
        if ((occupied || version || id) && id !== applicationId) throw new Error('Choose a fresh MILDINCIDENT V2 database path.');
        if (version > 3) throw new Error('This database needs a newer version of MILDINCIDENT.');
        if (version === 0) {
          this.db.exec(readFileSync(new URL('./migrations/001-initial.sql', import.meta.url), 'utf8'));
          this.db.prepare('INSERT INTO workspace_meta VALUES (?, ?)').run('mode', fixture ? 'fixture' : 'editorial');
          this.db.exec('PRAGMA application_id = ' + applicationId + '; PRAGMA user_version = 1');
        }
        const mode = this.db.prepare("SELECT value FROM workspace_meta WHERE key='mode'").get()?.value;
        if (mode !== (fixture ? 'fixture' : 'editorial')) throw new Error('Use a separate database for fixture mode.');
        if (version < 2) {
          this.db.exec(readFileSync(new URL('./migrations/002-editorial.sql', import.meta.url), 'utf8'));
          const snapshot = this.db.prepare('UPDATE stories SET preset_snapshot=? WHERE preset_id=?');
          const original: Record<string, [string, string]> = {
            'forgotten-pop-culture': ['curious, understated, editorial', 'documented original archival photography'],
            brazil: ['culturally curious, specific, stylish', 'authentic documentary and archival photography'],
            'strange-history': ['factual, surprising, restrained', 'event-specific historical documentation'],
            'art-design': ['visual, minimal, culturally informed', 'original creator or institutional archives'],
          };
          for (const preset of previousPresets) {
            const [tone, visual] = original[preset.id];
            snapshot.run(JSON.stringify({ ...preset, tone, visual }), preset.id);
          }
          this.db.exec('PRAGMA user_version = 2');
        }
        if (version < 3) {
          // Compare the parsed profile with the exact historical default.
          // Revision 1 also protects an editor who saved the original values intentionally.
          const rows = this.db.prepare('SELECT brand_id,profile FROM editorial_presets WHERE id=? AND revision=1');
          const update = this.db.prepare('UPDATE editorial_presets SET profile=?,revision=2 WHERE brand_id=? AND id=? AND revision=1');
          for (const { id: presetId, revision: _previous, ...previousProfile } of previousPresets) {
            const current = presets.find(preset => preset.id === presetId);
            if (!current) continue;
            const { id: _id, revision: _revision, ...currentProfile } = current;
            for (const row of rows.all(presetId)) {
              const stored = presetInput.safeParse(JSON.parse(String(row.profile)));
              if (stored.success && JSON.stringify(stored.data) === JSON.stringify(previousProfile)) {
                update.run(JSON.stringify(currentProfile), String(row.brand_id), presetId);
              }
            }
          }
          this.db.exec('PRAGMA user_version = 3');
        }
        const addBrand = this.db.prepare('INSERT INTO brands VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET name=excluded.name');
        const addPreset = this.db.prepare('INSERT OR IGNORE INTO editorial_presets (brand_id,id,profile) VALUES (?,?,?)');
        for (const brand of brands) {
          addBrand.run(brand.id, brand.name);
          for (const { id, revision: _revision, ...profile } of presets) addPreset.run(brand.id, id, JSON.stringify(profile));
        }
      });
      this.db.exec('PRAGMA journal_mode = WAL;');
    } catch (error) {
      this.db.close();
      throw error;
    }
  }

  transaction<T>(run: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const value = run();
      this.db.exec('COMMIT');
      return value;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  list(brand: string) {
    return this.db.prepare(`
      SELECT id, brand_id, preset_id, preset_snapshot, direction, status,
        json_remove(idea, '$.visuals.preview') AS idea,
        json_type(idea, '$.visuals.preview') = 'text' AS has_preview,
        caption, media, revision, creative, created_at, updated_at
      FROM stories WHERE brand_id=? ORDER BY updated_at DESC, rowid DESC`)
      .all(brand).map(storyFrom);
  }

  get(brand: string, id: string) {
    const row = this.db.prepare('SELECT * FROM stories WHERE brand_id=? AND id=?').get(brand, id);
    if (!row) throw new AppError(404, 'story_missing', 'This story is unavailable in the selected brand.');
    return storyFrom(row);
  }

  discoveryHistory(brand: string): DiscoveryHistory[] {
    return this.db.prepare(`
      SELECT status, json_extract(idea, '$.subject') AS subject,
        json_extract(idea, '$.title') AS title, json_extract(idea, '$.aliases') AS aliases,
        json_extract(idea, '$.commission.sketch.subjectFamily') AS family,
        json_extract(idea, '$.visuals.coverSource') AS cover,
        json_extract(idea, '$.sources[0].url') AS source
      FROM stories WHERE brand_id=? ORDER BY updated_at DESC, rowid DESC LIMIT 50`)
      .all(brand).map(row => {
        const source = row.cover || row.source;
        return { subject: String(row.subject), title: String(row.title), aliases: JSON.parse(String(row.aliases || '[]')),
          family: typeof row.family === 'string' ? row.family : undefined,
          source: typeof source === 'string' ? new URL(source).hostname.replace(/^www\./, '') : undefined,
          declined: row.status === 'declined' };
      });
  }

  coverPreview(brand: string, id: string) {
    const row = this.db.prepare("SELECT json_extract(idea, '$.visuals.preview') AS preview FROM stories WHERE brand_id=? AND id=?").get(brand, id);
    if (typeof row?.preview !== 'string') throw new AppError(404, 'preview_missing', 'There is no verified cover preview for this story.');
    return Buffer.from(row.preview, 'base64');
  }

  creativeReference(brand: string): CreativeReference | null {
    const key = 'creative-reference/' + brand;
    const row = this.db.prepare('SELECT value FROM workspace_meta WHERE key=?').get(key);
    return row ? JSON.parse(String(row.value)) as CreativeReference : null;
  }

  saveCreativeReference(brand: string, revision: number, input: Omit<CreativeReference, 'revision'>) {
    return this.transaction(() => {
      const current = this.creativeReference(brand);
      if ((current?.revision || 0) !== revision) throw new AppError(409, 'reference_conflict', 'Someone revised this reference. Reload it before saving.');
      const entry = { ...input, revision: revision + 1 };
      const key = 'creative-reference/' + brand;
      const save = this.db.prepare('INSERT INTO workspace_meta (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
      const value = JSON.stringify(entry);
      save.run(key + '/' + entry.revision, value);
      save.run(key, value);
      return entry;
    });
  }

  creativeGuidance(brand: string): CreativeGuidance | undefined {
    const entry = this.creativeReference(brand);
    if (!entry?.active) return undefined;
    const { revision, audience, hypothesis, confidence, experiment } = entry;
    return { revision, audience, hypothesis, confidence, experiment };
  }

  presets(brand: string): Preset[] {
    return this.db.prepare('SELECT id,revision,profile FROM editorial_presets WHERE brand_id=? ORDER BY rowid').all(brand).map(presetFrom);
  }

  preset(brand: string, id: string): Preset {
    const row = this.db.prepare('SELECT id,revision,profile FROM editorial_presets WHERE brand_id=? AND id=?').get(brand, id);
    if (!row) throw new AppError(404, 'preset_missing', 'This editorial preset is unavailable in the selected brand.');
    return presetFrom(row);
  }

  savePreset(brand: string, input: PresetInput, existing?: { id: string; revision: number }) {
    return this.transaction(() => {
      if (existing) {
        const result = this.db.prepare('UPDATE editorial_presets SET profile=?,revision=revision+1 WHERE brand_id=? AND id=? AND revision=?')
          .run(JSON.stringify(input), brand, existing.id, existing.revision);
        if (!result.changes) throw new AppError(409, 'preset_conflict', 'The preset changed in another session. Reopen it before saving.');
        return this.preset(brand, existing.id);
      }
      if (this.presets(brand).length >= 60) throw new AppError(409, 'preset_limit', 'This brand has reached the preset limit.');
      const id = randomUUID();
      this.db.prepare('INSERT INTO editorial_presets (brand_id,id,profile) VALUES (?,?,?)').run(brand, id, JSON.stringify(input));
      return this.preset(brand, id);
    });
  }

  addIdeas(brand: string, preset: Preset, direction: string, ideas: Idea[]) {
    return this.transaction(() => {
      const insert = this.db.prepare(
        'INSERT OR IGNORE INTO stories (id, brand_id, preset_id, direction, identity, status, idea, media, created_at, updated_at, preset_snapshot) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      );
      const saved: Story[] = [];
      const batch = randomUUID();
      const history = this.db.prepare(`SELECT json_extract(idea, '$.subject') AS subject, json_extract(idea, '$.date') AS date,
        json_extract(idea, '$.place') AS place, json_extract(idea, '$.aliases') AS aliases FROM stories WHERE brand_id=?`)
        .all(brand).map(row => ({ subject: String(row.subject), date: String(row.date), place: String(row.place), aliases: JSON.parse(String(row.aliases)) as string[] }));
      for (const idea of ideas) {
        const names = new Set([idea.subject, ...idea.aliases].map(identityPart));
        if (history.some(previous => identityPart(previous.date) === identityPart(idea.date)
          && identityPart(previous.place) === identityPart(idea.place)
          && [previous.subject, ...previous.aliases].some(name => names.has(identityPart(name))))) continue;
        const id = randomUUID();
        const identity = [idea.subject, idea.date, idea.place].map(identityPart).join('|');
        const at = now();
        const result = insert.run(id, brand, preset.id, direction, identity, 'candidate', JSON.stringify({ ...idea, batch, batchRank: saved.length }), JSON.stringify(defaultMedia), at, at, JSON.stringify(preset));
        if (result.changes) { saved.push(this.get(brand, id)); history.push(idea); }
      }
      return saved;
    });
  }

  assertWritable(story: Story, revision?: number) {
    if (revision !== undefined && story.revision !== revision) {
      throw new AppError(409, 'revision_conflict', 'This story changed in another session. Reload before saving.');
    }
    const state = this.attempt(story.id)?.state;
    if (state && state !== 'rejected') {
      throw new AppError(409, 'handoff_locked', 'The approved revision is locked while its Buffer draft is tracked.');
    }
  }

  edit(brand: string, id: string, revision: number, edit: {
    title?: string; angle?: string; caption?: string; captionBasis?: CaptionBasis; media?: Media; decision?: 'approved' | 'declined';
    savedForLater?: boolean; skipReason?: string; music?: MusicChoice;
  }) {
    return this.transaction(() => {
      const story = this.get(brand, id);
      this.assertWritable(story, revision);
      if (edit.decision && story.status !== 'candidate') throw new AppError(409, 'already_decided', 'This story already has an editorial decision.');
      if ((edit.media || edit.caption !== undefined || edit.music) && story.status !== 'approved') {
        throw new AppError(409, 'needs_selection', 'Select this story for Studio first.');
      }
      if (edit.media) {
        const assets = new Map(this.assetList(id).map(asset => [asset.id, asset]));
        if (edit.media.slides.some(slide => {
          const item = assets.get(slide.id);
          return !item?.hasImage || !['exact', 'contextual'].includes(item.relevance);
        })) {
          throw new AppError(400, 'invalid_slides', 'Choose photographs with a verified preview from this story.');
        }
      }
      const idea = { title: edit.title ?? story.idea.title, angle: edit.angle ?? story.idea.angle,
        ...(edit.angle !== undefined && edit.angle !== story.idea.angle && story.idea.commission
          ? { commission: { ...story.idea.commission, pitch: edit.angle.slice(0, 460) } } : {}) };
      const creative = { ...story.creative,
        captionBasis: edit.caption === undefined ? story.creative.captionBasis : edit.captionBasis ?? 'manual',
        music: edit.music ?? story.creative.music,
        savedForLater: edit.decision ? false : edit.savedForLater ?? story.creative.savedForLater,
        skipReason: edit.skipReason ?? story.creative.skipReason };
      if (creative.preparation) {
        const steps = { ...creative.preparation.steps };
        if (edit.media?.slides.length && steps.photos.status === 'failed') steps.photos = { status: 'kept', message: 'Saved your carousel selection.' };
        if (edit.caption?.trim() && steps.caption.status === 'failed') steps.caption = { status: 'kept', message: 'Saved your caption.' };
        if (edit.music && edit.music.kind !== 'open' && steps.music.status === 'failed') steps.music = { status: 'kept', message: 'Saved your music choice.' };
        creative.preparation = { ...creative.preparation, steps };
      }
      const at = now();
      this.db.prepare('UPDATE stories SET idea=json_patch(idea,?), caption=?, media=?, status=?, creative=?, revision=revision+1, updated_at=? WHERE id=?')
        .run(JSON.stringify(idea), edit.caption ?? story.caption, JSON.stringify(edit.media ?? story.media), edit.decision ?? story.status, JSON.stringify(creative), at, id);
      const event = edit.decision === 'approved' ? 'approve' : edit.decision === 'declined' ? 'decline' : 'edit';
      this.db.prepare('INSERT INTO preference_events (story_id, brand_id, event, at) VALUES (?, ?, ?, ?)').run(id, brand, event, at);
      return this.get(brand, id);
    });
  }

  updateCreative(brand: string, id: string, change: (state: Creative) => Creative) {
    return this.transaction(() => {
      const story = this.get(brand, id);
      this.assertWritable(story);
      this.db.prepare('UPDATE stories SET creative=? WHERE id=?').run(JSON.stringify(change(story.creative)), id);
      return this.get(brand, id);
    });
  }

  assetList(storyId: string) {
    return this.db.prepare('SELECT id,evidence,width,height,(bytes IS NOT NULL) AS has_image FROM assets WHERE story_id=? ORDER BY rowid')
      .all(storyId).map(row => publicAsset(assetFrom(row)));
  }

  assets(storyId: string) {
    return this.db.prepare('SELECT * FROM assets WHERE story_id=? ORDER BY rowid').all(storyId).map(assetFrom);
  }

  asset(storyId: string, id: string) {
    const row = this.db.prepare('SELECT * FROM assets WHERE story_id=? AND id=?').get(storyId, id);
    if (!row) throw new AppError(404, 'photo_missing', 'This photograph is unavailable.');
    return assetFrom(row);
  }

  addAsset(storyId: string, asset: AssetWrite) {
    const id = randomUUID();
    const identity = asset.evidence.imageUrl || asset.checksum || asset.evidence.source;
    const result = this.db.prepare(
      'INSERT OR IGNORE INTO assets (id, story_id, identity, evidence, width, height, checksum, perceptual_hash, bytes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(id, storyId, identity, JSON.stringify(asset.evidence), asset.width, asset.height, asset.checksum, asset.perceptualHash, asset.bytes, now());
    return result.changes ? this.asset(storyId, id) : null;
  }

  resolvePhotoLead(story: Story, assetId: string, asset: AssetWrite) {
    this.assertWritable(story);
    this.db.prepare('UPDATE assets SET evidence=?,width=?,height=?,checksum=?,perceptual_hash=?,bytes=? WHERE story_id=? AND id=? AND bytes IS NULL')
      .run(JSON.stringify(asset.evidence), asset.width, asset.height, asset.checksum, asset.perceptualHash, asset.bytes, story.id, assetId);
    return this.asset(story.id, assetId);
  }

  updateEvidence(story: Story, assetId: string, evidence: PhotoEvidence) {
    this.assertWritable(story);
    this.db.prepare('UPDATE assets SET evidence=? WHERE story_id=? AND id=?')
      .run(JSON.stringify(evidence), story.id, assetId);
  }

  attempt(storyId: string): Attempt | null {
    const row = this.db.prepare('SELECT * FROM publication_receipts WHERE story_id=?').get(storyId);
    if (!row) return null;
    return {
      attemptId: String(row.attempt_id), state: row.state as ReceiptState, postId: row.provider_id as string | null,
      expectedRevision: Number(row.revision), fingerprint: String(row.fingerprint),
      snapshot: JSON.parse(String(row.snapshot)), mediaIds: JSON.parse(String(row.media_ids)),
      message: String(row.message), checkedAt: String(row.checked_at), fixture: this.fixture,
    };
  }

  reserve(story: Story, snapshot: Snapshot, fingerprint: string) {
    this.assertWritable(story);
    const preparation = story.creative.preparation;
    if (preparation && ['pending', 'running'].includes(preparation.steps.music.status)) {
      const steps = { ...preparation.steps, music: { status: 'kept', message: 'Approved with the current music choice.' } };
      this.db.prepare('UPDATE stories SET creative=? WHERE id=?').run(
        JSON.stringify({ ...story.creative, preparation: { ...preparation, steps, updatedAt: now() } }), story.id);
    }
    const id = randomUUID();
    this.db.prepare(
      "INSERT INTO publication_receipts (story_id,attempt_id,state,revision,fingerprint,snapshot,message,checked_at) VALUES (?, ?, 'preparing', ?, ?, ?, ?, ?) ON CONFLICT(story_id) DO UPDATE SET attempt_id=excluded.attempt_id,state='preparing',revision=excluded.revision,fingerprint=excluded.fingerprint,snapshot=excluded.snapshot,provider_id=NULL,media_ids='[]',message=excluded.message,checked_at=excluded.checked_at",
    ).run(story.id, id, story.revision, fingerprint, JSON.stringify(snapshot), 'Checking the channel and preparing the approved images.', now());
    return id;
  }

  updateAttempt(storyId: string, attemptId: string, previous: ReceiptState, state: ReceiptState, message: string, postId?: string, mediaIds?: string[]) {
    const result = this.db.prepare(
      'UPDATE publication_receipts SET state=?,message=?,provider_id=coalesce(?,provider_id),media_ids=coalesce(?,media_ids),checked_at=? WHERE story_id=? AND attempt_id=? AND state=?',
    ).run(state, message, postId ?? null, mediaIds ? JSON.stringify(mediaIds) : null, now(), storyId, attemptId, previous);
    return Boolean(result.changes);
  }
}
