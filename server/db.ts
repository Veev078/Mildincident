import { KnowledgeStore } from './knowledge.ts';
import type { KnowledgeUse } from '../shared/knowledge.ts';
import { globalPublication, publicationDefaults, type PublicationProfile, type PublicationSettings } from '../shared/publications.ts';
import { textSlide, type Slide } from '../shared/domain.ts';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { emptyCreative, presetInput, type CaptionBasis, type CreativeReference, type CreativeGuidance, type Asset, type Brand, type Creative, type DiscoveryHistory, type Idea, type Media, type MusicChoice, type PhotoEvidence, type PhotoResearchProgress, type Preset, type PresetInput, type Receipt, type ReceiptState, type Story } from '../shared/domain.ts';
import { bufferTarget, presets, previousPresets, startingPresets, type Target } from './config.ts';
import { AppError } from './errors.ts';
import { sourceHost } from './editorial-selection.ts';
import { canPreview, imageRights } from './rights.ts';
import { musicCarouselKey, plannableVisual } from '../shared/production.ts';
import type { ReferenceDraft, ReferenceEntry } from '../shared/intake.ts';
import type { Reaction } from '../shared/taste.ts';
import { TasteStore } from './taste.ts';

type Row = Record<string, unknown>;
export type StoredAsset = Asset & { checksum: string | null; perceptualHash: string | null; bytes: Buffer | null };
export type AssetWrite = {
  evidence: PhotoEvidence; width: number; height: number;
  checksum: string | null; perceptualHash: string | null; bytes: Buffer | null;
  preview?: Buffer | null;
};
export type Snapshot = {
  target: Target; text: string; slides: Array<Slide & { checksum: string | null; alt: string; native?: boolean }>;
  frame: Media['frame'];
  music?: MusicChoice;
};
export type Attempt = Receipt & { attemptId: string; snapshot: Snapshot; fingerprint: string; mediaIds: string[] };

export const now = () => new Date().toISOString();
const defaultMedia: Media = { frame: 'portrait', slides: [] };
const applicationId = 0x4d495632;
const identityPart = (value: string) => value.normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const digest = (parts: unknown) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const subjectKeys = (idea: Idea) => [...new Set([idea.subject, ...idea.aliases].map(identityPart).filter(Boolean))]
  .map(name => digest([name, identityPart(idea.date), identityPart(idea.place)]));
const publicationPending = (state: Story['handoffState']) => state === 'preparing' || state === 'sending' || state === 'unknown';
const assetColumns = 'id,evidence,width,height,checksum,perceptual_hash,(bytes IS NOT NULL) AS has_image,(preview IS NOT NULL) AS has_preview';
const bufferView = (value: Uint8Array) => Buffer.from(value.buffer, value.byteOffset, value.byteLength);
const verifiedThumbnail = `assets.story_id=stories.id AND assets.preview IS NOT NULL
  AND permitted_thumbnail(assets.evidence, assets.bytes IS NOT NULL, assets.checksum)`;
const storyProjection = `
  id, brand_id, preset_id, preset_snapshot, direction, status,
  json_remove(idea, '$.visuals.preview', '$.visuals.hasPreview') AS idea,
  (coalesce(json_type(idea, '$.visuals.preview') = 'text', 0) OR
    EXISTS (SELECT 1 FROM assets WHERE ${verifiedThumbnail})) AS has_preview,
  (SELECT value FROM workspace_meta WHERE key='taste-reaction/' || stories.brand_id || '/' || stories.id) AS reaction,
  (SELECT state FROM publication_receipts WHERE story_id=stories.id) AS handoff_state,
  caption, media, revision, creative, created_at, updated_at, trashed_at`;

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
    trashedAt: typeof row.trashed_at === 'string' ? row.trashed_at : undefined,
    feedback: typeof row.reaction === 'string' ? JSON.parse(row.reaction) : undefined,
    handoffState: typeof row.handoff_state === 'string' ? row.handoff_state as ReceiptState : undefined,
  };
}

function assetFrom(row: Row): StoredAsset {
  const evidence = JSON.parse(String(row.evidence)) as PhotoEvidence;
  if (evidence.rights.kind === 'private-grant' && evidence.rights.privateGrant?.assetHash !== row.checksum) {
    evidence.rights.flags = ['The private grant is for a different version of this image.'];
  }
  const bytes = row.bytes instanceof Uint8Array ? bufferView(row.bytes) : null;
  const hasImage = Boolean(bytes) || row.has_image === 1;
  const eligibility = imageRights(evidence, hasImage);
  const hasPreview = (row.has_preview === 1 || hasImage) && (eligibility.status === 'ready' || canPreview(evidence));
  return {
    ...evidence, id: String(row.id), width: Number(row.width), height: Number(row.height), hasImage, hasPreview,
    eligibility,
    checksum: row.checksum as string | null, perceptualHash: row.perceptual_hash as string | null,
    bytes,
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
  readonly taste: TasteStore;
  readonly knowledge: KnowledgeStore;

  constructor(path: string, fixture: boolean, brands: Brand[]) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(path);
    this.taste = new TasteStore(this.db);
    this.knowledge = new KnowledgeStore(this.db);
    this.fixture = fixture;
    try {
      this.db.function('permitted_thumbnail', (value, hasImage, checksum) => {
        const evidence = JSON.parse(String(value)) as PhotoEvidence;
        if (!Array.isArray(evidence.rights?.flags) || typeof evidence.rights.license !== 'string') return 0;
        if (evidence.rights.kind === 'private-grant' && evidence.rights.privateGrant?.assetHash !== checksum) return 0;
        return Number(imageRights(evidence, hasImage === 1).status === 'ready' || canPreview(evidence));
      });
      this.db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA cache_size = -4096;');
      if (!this.db.prepare('PRAGMA user_version').get()?.user_version && !this.db.prepare("SELECT 1 FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' LIMIT 1").get()) {
        this.db.exec('PRAGMA auto_vacuum = INCREMENTAL');
      }
      this.transaction(() => {
        const version = Number(this.db.prepare('PRAGMA user_version').get()?.user_version);
        const id = Number(this.db.prepare('PRAGMA application_id').get()?.application_id);
        const occupied = this.db.prepare("SELECT 1 FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' LIMIT 1").get();
        if ((occupied || version || id) && id !== applicationId) throw new Error('Choose a fresh MILDINCIDENT V2 database path.');
        if (version > 7) throw new Error('This database needs a newer version of MILDINCIDENT.');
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
        if (version < 4) {
          this.db.exec(readFileSync(new URL('./migrations/003-photo-preview.sql', import.meta.url), 'utf8'));
          this.db.exec('PRAGMA user_version = 4');
        }
        if (version < 5) {
          this.db.exec(readFileSync(new URL('./migrations/004-story-lifecycle.sql', import.meta.url), 'utf8'));
          this.db.exec('PRAGMA user_version = 5');
        }
        if (version < 6) {
          this.db.exec(readFileSync(new URL('./migrations/005-archive-purge.sql', import.meta.url), 'utf8'));
          this.db.exec('PRAGMA user_version = 6');
        }
        if (version < 7) {
          this.db.exec(readFileSync(new URL('./migrations/006-api-usage.sql', import.meta.url), 'utf8'));
          this.db.exec('PRAGMA user_version = 7');
        }
        const addBrand = this.db.prepare('INSERT INTO brands VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET name=excluded.name');
        const addPreset = this.db.prepare('INSERT OR IGNORE INTO editorial_presets (brand_id,id,profile) VALUES (?,?,?)');
        for (const brand of brands) {
          addBrand.run(brand.id, brand.name);
          for (const { id, revision: _revision, ...profile } of startingPresets(brand.id)) addPreset.run(brand.id, id, JSON.stringify(profile));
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

  managedPublications(): Brand[] {
    return this.db.prepare(`SELECT id,name FROM brands JOIN workspace_meta ON key='managed-publication/' || id ORDER BY id`)
      .all().map(row => ({ id: String(row.id), name: String(row.name) }));
  }

  publicationTargets() {
    const prefix = 'publication-target/';
    return new Map(this.db.prepare('SELECT key,value FROM workspace_meta WHERE key>=? AND key<?')
      .all(prefix, prefix + '\uffff').map(row => [String(row.key).slice(prefix.length), bufferTarget.parse(JSON.parse(String(row.value)))]));
  }

  bindPublication(brand: string, target: Target, provisioned: ReadonlyMap<string, Target>) {
    this.transaction(() => {
      const bindings = [...this.publicationTargets(), ...provisioned];
      if (bindings.some(([id, existing]) => id === brand || existing.channelId === target.channelId)) {
        throw new AppError(409, 'destination_in_use', 'This publication or Instagram channel already has a destination binding.');
      }
      this.db.prepare('INSERT INTO workspace_meta VALUES (?,?)').run('publication-target/' + brand, JSON.stringify(target));
    });
  }

  createPublication(profile: PublicationProfile) {
    return this.transaction(() => {
      const id = 'publication-' + randomUUID();
      const settings = { ...profile, revision: 1 };
      this.db.prepare('INSERT INTO brands VALUES (?,?)').run(id, profile.name);
      const save = this.db.prepare('INSERT INTO workspace_meta VALUES (?,?)');
      save.run('managed-publication/' + id, '1');
      save.run('publication-profile/' + id, JSON.stringify(settings));
      const { id: _id, revision: _revision, ...base } = presets[0];
      const preset = presetInput.parse({ ...base, name: profile.language === 'pt-BR' ? 'Cultura visual' : 'Culture and design',
        audience: profile.audience.slice(0, 220) || base.audience, tone: profile.identity.slice(0, 300) || base.tone,
        language: profile.language, researchLanguages: profile.researchLanguages, music: profile.music.slice(0, 280) || base.music });
      this.db.prepare('INSERT INTO editorial_presets (brand_id,id,profile) VALUES (?,?,?)').run(id, 'editorial', JSON.stringify(preset));
      return { id, name: settings.name, settings, draftTarget: null };
    });
  }

  publication(brand: string): PublicationSettings {
    const key = 'publication-profile/' + brand;
    const saved = this.db.prepare('SELECT value FROM workspace_meta WHERE key=?').get(key);
    if (saved) return JSON.parse(String(saved.value)) as PublicationSettings;
    const row = this.db.prepare('SELECT name FROM brands WHERE id=?').get(brand);
    if (!row) throw new AppError(404, 'publication_missing', 'This publication is unavailable.');
    return { ...publicationDefaults(brand, String(row.name)), revision: 0 };
  }

  savePublication(brand: string, revision: number, profile: PublicationProfile) {
    return this.transaction(() => {
      const previous = this.publication(brand);
      if (previous.revision !== revision) throw new AppError(409, 'publication_conflict', 'The publication changed. Reload its settings.');
      if (brand === globalPublication && profile.name !== previous.name) {
        throw new AppError(409, 'publication_name_locked', 'The existing MILDINCIDENT publication keeps its name.');
      }
      const key = 'publication-profile/' + brand;
      const next = { ...profile, revision: revision + 1 };
      this.db.prepare('INSERT INTO workspace_meta VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
        .run(key, JSON.stringify(next));
      return next;
    });
  }

  list(brand: string) {
    return this.db.prepare(`
      SELECT ${storyProjection}
      FROM stories WHERE brand_id=? ORDER BY updated_at DESC, rowid DESC`)
      .all(brand).map(storyFrom);
  }

  get(brand: string, id: string) {
    const row = this.db.prepare(`SELECT ${storyProjection} FROM stories WHERE brand_id=? AND id=?`).get(brand, id);
    if (!row) throw new AppError(404, 'story_missing', 'This story is unavailable in the selected brand.');
    return storyFrom(row);
  }

  discoveryHistory(brand: string): DiscoveryHistory[] {
    return this.db.prepare(`
      SELECT status, json_extract(idea, '$.subject') AS subject,
        json_extract(idea, '$.title') AS title, json_extract(idea, '$.aliases') AS aliases,
        json_extract(idea, '$.commission.items') AS items,
        json_extract(idea, '$.commission.sketch.subjectFamily') AS family,
        json_extract(idea, '$.commission.sketch.pillar') AS pillar,
        json_extract(idea, '$.commission.sketch.era') AS era,
        json_extract(idea, '$.commission.sketch.hingeSources[0]') AS evidence,
        json_extract(idea, '$.visuals.coverSource') AS coverSource,
        json_extract(idea, '$.sources[0].url') AS source
      FROM stories WHERE brand_id=? ORDER BY updated_at DESC, rowid DESC LIMIT 50`)
      .all(brand).map(row => {
        const source = row.evidence || row.source;
        const aliases: string[] = JSON.parse(String(row.aliases || '[]'));
        const items: NonNullable<Idea['commission']>['items'] = JSON.parse(String(row.items || '[]'));
        return { subject: String(row.subject), title: String(row.title), aliases: [...aliases, ...items.flatMap(item => [item.subject, ...item.aliases])],
          family: typeof row.family === 'string' ? row.family : undefined,
          pillar: typeof row.pillar === 'string' ? row.pillar : undefined,
          era: typeof row.era === 'string' ? row.era : undefined,
          source: typeof source === 'string' ? sourceHost(source) : undefined,
          coverSource: typeof row.coverSource === 'string' ? row.coverSource : undefined,
          declined: row.status === 'declined', approved: row.status === 'approved' };
      });
  }

  coverPreview(brand: string, id: string) {
    const row = this.db.prepare("SELECT json_extract(idea, '$.visuals.preview') AS preview FROM stories WHERE brand_id=? AND id=?").get(brand, id);
    if (typeof row?.preview === 'string') return Buffer.from(row.preview, 'base64');
    if (row) {
      // Pick from metadata first so SQLite only returns one thumbnail BLOB.
      const thumbnail = this.db.prepare(`SELECT preview FROM assets WHERE id=(
        SELECT assets.id FROM assets JOIN stories ON stories.id=assets.story_id
        WHERE stories.brand_id=? AND stories.id=? AND ${verifiedThumbnail}
        ORDER BY (assets.id=json_extract(stories.media, '$.slides[0].id')) DESC,
          (json_extract(assets.evidence, '$.source')=json_extract(stories.idea, '$.visuals.coverSource')) DESC,
          (assets.bytes IS NOT NULL) DESC,
          (json_extract(assets.evidence, '$.relevance')='exact') DESC,
          json_extract(assets.evidence, '$.visualScore') DESC, assets.rowid LIMIT 1
      )`).get(brand, id)?.preview;
      if (thumbnail instanceof Uint8Array) return bufferView(thumbnail);
    }
    throw new AppError(404, 'preview_missing', 'There is no verified cover preview for this story.');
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

  referenceEntries(brand: string): ReferenceEntry[] {
    const prefix = 'creative-intake/' + brand + '/';
    const entries = this.db.prepare(`SELECT value FROM workspace_meta WHERE substr(key,1,?)=?
      ORDER BY json_extract(value,'$.savedAt') DESC LIMIT 100`)
      .all(prefix.length, prefix).map(row => JSON.parse(String(row.value)) as ReferenceEntry);
    const legacy = this.creativeReference(brand);
    if (legacy) entries.push({ ...legacy, id: 'legacy', presetId: null, basis: 'saved reference', savedAt: '' });
    return entries.sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  }

  addReference(brand: string, input: ReferenceDraft & { active: boolean; presetId: string | null }) {
    return this.transaction(() => this.writeReference(brand, { ...input, id: randomUUID(), revision: 1, savedAt: now() }));
  }

  updateReference(brand: string, id: string, revision: number, active: boolean) {
    if (id === 'legacy') {
      const legacy = this.creativeReference(brand);
      if (!legacy) throw new AppError(404, 'reference_missing', 'This creative reference is unavailable.');
      if (legacy.revision !== revision) throw new AppError(409, 'reference_conflict', 'This reference has changed. Reload it before saving.');
      const { revision: _previous, ...input } = legacy;
      return { ...this.saveCreativeReference(brand, revision, { ...input, active }), id, presetId: null, basis: 'saved reference', savedAt: '' } satisfies ReferenceEntry;
    }
    return this.transaction(() => {
      const match = this.db.prepare('SELECT value FROM workspace_meta WHERE key=?').get('creative-intake/' + brand + '/' + id);
      if (!match) throw new AppError(404, 'reference_missing', 'This creative reference is unavailable.');
      const entry: ReferenceEntry = JSON.parse(String(match.value));
      if (entry.revision !== revision) throw new AppError(409, 'reference_conflict', 'This reference has changed. Reload it before saving.');
      return this.writeReference(brand, { ...entry, active, revision: revision + 1, savedAt: now() });
    });
  }

  private writeReference(brand: string, entry: ReferenceEntry) {
    const key = brand + '/' + entry.id;
    const save = this.db.prepare('INSERT INTO workspace_meta (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
    const value = JSON.stringify(entry);
    save.run('creative-intake-history/' + key + '/' + entry.revision, value);
    save.run('creative-intake/' + key, value);
    return entry;
  }

  referenceGuidance(brand: string, presetId: string): CreativeGuidance[] | undefined {
    const prefix = 'creative-intake/' + brand + '/';
    const entries = this.db.prepare(`SELECT value FROM workspace_meta WHERE substr(key,1,?)=?
      AND json_extract(value,'$.active')=1
      AND (json_extract(value,'$.presetId')=? OR json_extract(value,'$.presetId') IS NULL)
      ORDER BY json_extract(value,'$.presetId') IS NULL, json_extract(value,'$.savedAt') DESC LIMIT 4`)
      .all(prefix.length, prefix, presetId).map(row => JSON.parse(String(row.value)) as ReferenceEntry);
    return entries.length ? entries.map(({ revision, audience, hypothesis, confidence, experiment }) => ({
      revision, audience, hypothesis, confidence, experiment,
    })) : undefined;
  }

  tasteReferences(brand: string, scope: string | null) {
    const prefix = 'creative-intake/' + brand + '/';
    const entries = this.db.prepare(`SELECT value FROM workspace_meta WHERE key>=? AND key<? AND json_extract(value,'$.active')=1
      AND (json_extract(value,'$.presetId')=? OR json_extract(value,'$.presetId') IS NULL)
      ORDER BY json_extract(value,'$.savedAt') DESC`)
      .all(prefix, prefix + '\uffff', scope).map(row => JSON.parse(String(row.value)) as ReferenceEntry);
    const legacy = this.creativeReference(brand);
    if (legacy?.active) entries.push({ ...legacy, id: 'legacy', presetId: null, basis: 'saved reference', savedAt: '' });
    return entries;
  }

  tasteContext(brand: string, preset: string, use: KnowledgeUse = 'discovery', query = '') {
    const profile = this.publication(brand);
    return { ...this.taste.context(brand, preset, this.tasteReferences(brand, preset)),
      publication: { audience: profile.audience, identity: profile.identity, ...(use === 'music' && { music: profile.music }) },
      knowledge: this.knowledge.context(brand, preset, use, query) };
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

  addIdeas(brand: string, preset: Preset, direction: string, ideas: Idea[], openingId?: string, verifiedCovers?: ReadonlyMap<Idea, readonly AssetWrite[]>, vaultSequence=false) {
    return this.transaction(() => {
      if (openingId) {
        const existing = this.db.prepare('SELECT id FROM stories WHERE brand_id=? AND id=?').get(brand, openingId);
        if (existing) return [this.get(brand, openingId)];
        if (this.db.prepare('SELECT 1 FROM purged_stories WHERE brand_id=? AND story_id=?').get(brand, openingId)) return [];
      }
      const insert = this.db.prepare(
        'INSERT OR IGNORE INTO stories (id, brand_id, preset_id, direction, identity, status, idea, media, created_at, updated_at, preset_snapshot) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      );
      const saved: Story[] = [];
      const batch = randomUUID();
      const history = this.db.prepare(`SELECT json_extract(idea, '$.subject') AS subject, json_extract(idea, '$.date') AS date,
        json_extract(idea, '$.place') AS place, json_extract(idea, '$.aliases') AS aliases FROM stories WHERE brand_id=?`)
        .all(brand).map(row => ({ subject: String(row.subject), date: String(row.date), place: String(row.place), aliases: JSON.parse(String(row.aliases)) as string[] }));
      const purged = new Set(this.db.prepare('SELECT value FROM purged_stories, json_each(subject_keys) WHERE brand_id=?')
        .all(brand).map(row => String(row.value)));
      for (const idea of ideas) {
        if (subjectKeys(idea).some(key => purged.has(key))) continue;
        const names = new Set([idea.subject, ...idea.aliases].map(identityPart));
        if (history.some(previous => identityPart(previous.date) === identityPart(idea.date)
          && identityPart(previous.place) === identityPart(idea.place)
          && [previous.subject, ...previous.aliases].some(name => names.has(identityPart(name))))) continue;
        const id = openingId || randomUUID();
        const identity = [idea.subject, idea.date, idea.place].map(identityPart).join('|');
        const at = now();
        const accepted = (verifiedCovers?.get(idea) || []).slice(0, vaultSequence ? 6 : 4).flatMap(asset => {
          if (asset.bytes && asset.checksum && imageRights(asset.evidence, true).status === 'ready') return [asset];
          return asset.preview && canPreview(asset.evidence) ? [{ ...asset, bytes: null }] : [];
        });
        const readyCount = accepted.filter(asset => asset.bytes).length;
        const result = insert.run(id, brand, preset.id, direction, identity, openingId ? 'approved' : 'candidate',
          JSON.stringify({ ...idea, ...(verifiedCovers && { visuals: { ...idea.visuals, readyCount, ...(accepted.length && { preview: undefined }),
              ...(!readyCount && idea.visuals.check === 'ready' && { check: 'research', strength: 'limited', coverCredit: undefined }),
              ...(!accepted.length && !idea.visuals.preview && { previewAlt: undefined }) } }),
            batch, batchRank: saved.length, ...(verifiedCovers && !vaultSequence && { fromDiscovery: true }) }), JSON.stringify(defaultMedia), at, at, JSON.stringify(preset));
        if (result.changes) {
          const inserted = accepted.map(asset => this.addAsset(id, asset));
          if (vaultSequence) {
            if (inserted.length !== verifiedCovers?.get(idea)?.length || inserted.some(a => !a)) throw new AppError(409,"vault_incomplete","Could not retain every original.");
            const frame = accepted.every(a=>a.height>a.width) ? "portrait" : "square";
            const slides = inserted.map(asset=>({id:asset!.id,x:50,y:50,fit:"contain"}));
            this.db.prepare("UPDATE stories SET media=? WHERE id=?").run(JSON.stringify({frame,slides}),id);
          }
          if (openingId) this.db.prepare('INSERT INTO preference_events (story_id,brand_id,event,at) VALUES (?,?,?,?)').run(id, brand, 'approve', at);
          saved.push(this.get(brand, id));
          history.push(idea);
        }
      }
      return saved;
    });
  }

  assertWritable(story: Story, revision?: number) {
    if (story.trashedAt) throw new AppError(409, 'story_trashed', 'Restore this story from Archive before editing.');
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
    savedForLater?: boolean; skipReason?: string; music?: MusicChoice; learnedMusic?: boolean; learnedCover?: boolean;
  }) {
    return this.transaction(() => {
      const story = this.get(brand, id);
      // A decision may have committed before the response reached Discover. Treat
      // a replay as a read, including after Studio has advanced the revision.
      if (!story.trashedAt && edit.decision === story.status) return story;
      this.assertWritable(story, revision);
      if (edit.decision && story.status !== 'candidate') throw new AppError(409, 'already_decided', 'This story already has an editorial decision.');
      if ((edit.media || edit.caption !== undefined || edit.music) && story.status !== 'approved') {
        throw new AppError(409, 'needs_selection', 'Select this story for Studio first.');
      }
      if (edit.media) {
        const assets = new Map(this.assetList(id).map(asset => [asset.id, asset]));
        if (edit.media.slides.some(slide => {
          const item = assets.get(slide.id);
          if (textSlide(slide)) return Boolean(item);
          return !item || !plannableVisual(item) || Boolean(slide.composition && !item.eligibility.edits);
        })) {
          throw new AppError(400, 'invalid_slides', 'Choose verified visuals or original source placeholders from this story.');
        }
      }
      const idea = { title: edit.title ?? story.idea.title, angle: edit.angle ?? story.idea.angle,
        ...(edit.angle !== undefined && edit.angle !== story.idea.angle && story.idea.commission
          ? { commission: { ...story.idea.commission, pitch: edit.angle.slice(0, 460) } } : {}) };
      const creative = { ...story.creative,
        captionBasis: edit.caption === undefined ? story.creative.captionBasis : edit.captionBasis ?? 'manual',
        captionForCarousel: edit.caption === undefined ? story.creative.captionForCarousel : musicCarouselKey(edit.media ?? story.media),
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
      const after = this.get(brand, id);
      const first = edit.learnedCover !== false && edit.media?.slides.find(slide => !textSlide(slide))?.id;
      const cover = first && first !== story.media.slides.find(slide => !textSlide(slide))?.id ? this.asset(id, first, false).viewpoint : undefined;
      this.taste.observe(story, after, cover, Boolean(edit.music && edit.learnedMusic !== false));
      return after;
    });
  }

  feedback(brand: string, id: string, feedback: Reaction) {
    return this.transaction(() => {
      const story = this.get(brand, id);
      if (story.trashedAt) throw new AppError(409, 'story_trashed', 'Restore this story before leaving feedback.');
      this.taste.react(story, feedback);
      return this.get(brand, id);
    });
  }

  transition(brand: string, id: string, revision: number, action: 'trash' | 'restore' | 'return') {
    return this.transaction(() => {
      const story = this.get(brand, id);
      if (action === 'trash' && story.trashedAt || action === 'restore' && !story.trashedAt) return story;
      if (story.revision !== revision) throw new AppError(409, 'revision_conflict', 'The story changed. Reload it before moving it.');
      if (action === 'return') {
        this.assertWritable(story, revision);
        if (story.status !== 'approved') return story;
        this.db.prepare("UPDATE stories SET status='candidate', creative=json_set(creative,'$.preparation',NULL), revision=revision+1, updated_at=? WHERE id=?").run(now(), id);
      } else {
        this.db.prepare('UPDATE stories SET trashed_at=?,revision=revision+1,updated_at=? WHERE id=?').run(action === 'trash' ? now() : null, now(), id);
      }
      return this.get(brand, id);
    });
  }

  trashPlan(brand: string, busy: (id: string) => boolean) {
    const rows = this.db.prepare(`SELECT stories.id, stories.revision, state FROM stories LEFT JOIN publication_receipts ON stories.id=publication_receipts.story_id
      WHERE brand_id=? AND trashed_at IS NOT NULL ORDER BY id`).all(brand);
    const candidates = rows.filter(row => !publicationPending(row.state as Story['handoffState']) && !busy(String(row.id)))
      .map(row => ({ id: String(row.id), revision: Number(row.revision) }));
    return { candidates, token: digest(candidates), blocked: rows.length - candidates.length };
  }

  purgeStory(brand: string, id: string, revision: number, keepPass: boolean) {
    return this.transaction(() => {
      const alreadyPurged = this.db.prepare('SELECT 1 FROM purged_stories WHERE story_id=? AND brand_id=?').get(id, brand);
      if (alreadyPurged) return [id];
      const story = this.get(brand, id);
      if (story.revision !== revision) throw new AppError(409, 'revision_conflict', 'The story changed. Reload it before deleting.');
      this.removeTrashed(story, keepPass);
      return [id];
    });
  }

  emptyTrash(brand: string, token: string, keepPass: boolean, busy: (id: string) => boolean) {
    return this.transaction(() => {
      const plan = this.trashPlan(brand, busy);
      if (plan.token !== token) throw new AppError(409, 'trash_changed', 'Trash changed. Review it before deleting permanently.');
      for (const candidate of plan.candidates) this.removeTrashed(this.get(brand, candidate.id), keepPass);
      return plan.candidates.map(candidate => candidate.id);
    });
  }

  private removeTrashed(story: Story, keepPass: boolean) {
    if (!story.trashedAt) throw new AppError(409, 'story_not_trashed', 'Move this story to Trash before deleting permanently.');
    if (publicationPending(story.handoffState)) {
      throw new AppError(409, 'handoff_locked', 'Restore this story and resolve its Buffer handoff before deleting.');
    }
    const attempt = this.attempt(story.id);
    const receipt = attempt?.state === 'verified' ? JSON.stringify({ postId: attempt.postId, attemptId: attempt.attemptId,
      state: attempt.state, checkedAt: attempt.checkedAt, fingerprint: attempt.fingerprint, expectedRevision: attempt.expectedRevision,
      channelId: attempt.snapshot.target.channelId, mediaIds: attempt.mediaIds }) : null;
    const commission = story.idea.commission;
    const feedback = keepPass && story.feedback?.reaction === 'pass'
      ? JSON.stringify({ format: commission?.format ?? null, grain: commission?.sketch?.grain ?? null }) : null;
    const { id, brandId, presetId } = story;
    this.db.prepare('INSERT INTO purged_stories VALUES (?,?,?,?,?,?,?)')
      .run(id, brandId, presetId, JSON.stringify(subjectKeys(story.idea)), receipt, feedback, now());
    this.db.prepare('DELETE FROM assets WHERE story_id=?').run(id);
    this.db.prepare('DELETE FROM preference_events WHERE story_id=?').run(id);
    this.db.prepare('DELETE FROM publication_receipts WHERE story_id=?').run(id);
    const observations = 'taste-observation/' + brandId + '/' + id + '/';
    this.db.prepare('DELETE FROM workspace_meta WHERE key IN (?,?) OR (key>=? AND key<?)')
      .run('photo-research/' + id, 'taste-reaction/' + brandId + '/' + id, observations, observations + '\uffff');
    this.db.prepare('DELETE FROM stories WHERE id=? AND brand_id=?').run(id, brandId);
  }

  reclaimTrash() {
    // Existing stores can reuse freed pages without a full-file rewrite. A store
    // with incremental vacuum can also release a bounded number of pages.
    this.db.exec('PRAGMA busy_timeout = 0;');
    try {
      if (Number(this.db.prepare('PRAGMA auto_vacuum').get()?.auto_vacuum) === 2) this.db.exec('PRAGMA incremental_vacuum(128)');
      this.db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();
    } finally {
      this.db.exec('PRAGMA busy_timeout = 5000;');
    }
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
    return this.assetMetadataList(storyId).map(publicAsset);
  }

  assetMetadataList(storyId: string) {
    return this.db.prepare(`SELECT ${assetColumns} FROM assets WHERE story_id=? ORDER BY rowid`).all(storyId).map(assetFrom);
  }

  *rememberedPhotos(story: Story): Generator<AssetWrite> {
    const leads = [...story.idea.sources, ...story.idea.visuals.leads].map(source => source.url);
    if (!leads.length || story.idea.commission?.items.length) return;
    const rows = this.db.prepare(`SELECT a.id,a.story_id,s.idea FROM assets a JOIN stories s ON s.id=a.story_id
      WHERE s.brand_id=? AND s.id<>? AND s.status='approved' AND s.trashed_at IS NULL
      AND a.bytes IS NOT NULL AND json_extract(a.evidence,'$.source') IN (SELECT value FROM json_each(?))
      AND json_extract(a.evidence,'$.relevance')='exact' AND json_extract(a.evidence,'$.vision')=1
      AND json_extract(a.evidence,'$.rights.kind') IN ('item-record','image-object')
      AND coalesce(json_extract(a.evidence,'$.dismissed'),0)=0 ORDER BY a.created_at DESC LIMIT 10`)
      .all(story.brandId, story.id, JSON.stringify(leads));
    let reused = 0;
    const files = new Set<string>();
    for (const row of rows) {
      const brief: Idea = JSON.parse(String(row.idea));
      if (brief.kind !== story.idea.kind || identityPart(brief.subject) !== identityPart(story.idea.subject) ||
          identityPart(brief.date) !== identityPart(story.idea.date) || identityPart(brief.place) !== identityPart(story.idea.place)) continue;
      const asset = this.asset(String(row.story_id), String(row.id));
      if (!asset.imageUrl || !asset.bytes || files.has(asset.imageUrl) || asset.eligibility.status !== 'ready' || !asset.rights.license.startsWith('https://creativecommons.org/')) continue;
      const { id, bytes, width, height, checksum, perceptualHash, hasImage, hasPreview, eligibility, permissionPendingAt, ...evidence } = asset;
      const preview = this.assetThumbnail(String(row.story_id), id);
      files.add(asset.imageUrl);
      yield { evidence, width, height, checksum, perceptualHash, bytes, preview: preview.stored ? preview.bytes : null };
      if (++reused === 3) return;
    }
  }

  asset(storyId: string, id: string, withBytes = true) {
    const columns = withBytes ? assetColumns + ',bytes' : assetColumns;
    const row = this.db.prepare(`SELECT ${columns} FROM assets WHERE story_id=? AND id=?`).get(storyId, id);
    if (!row) throw new AppError(404, 'photo_missing', 'This photograph is unavailable.');
    return assetFrom(row);
  }

  assetThumbnail(storyId: string, id: string) {
    if (!this.asset(storyId, id, false).hasPreview) throw new AppError(404, 'image_missing', 'No verified image preview is available.');
    const row = this.db.prepare(`SELECT (preview IS NOT NULL) AS stored,coalesce(preview,bytes) AS data FROM assets
      WHERE story_id=? AND id=? AND json_extract(evidence,'$.relevance') IN ('exact','contextual')`).get(storyId, id);
    if (!(row?.data instanceof Uint8Array)) throw new AppError(404, 'image_missing', 'No verified image preview is available.');
    return { bytes: bufferView(row.data), stored: row.stored === 1 };
  }

  addAsset(storyId: string, asset: AssetWrite) {
    const id = randomUUID();
    const identity = asset.evidence.imageUrl || asset.checksum || asset.evidence.source;
    const result = this.db.prepare(
      'INSERT OR IGNORE INTO assets (id, story_id, identity, evidence, width, height, checksum, perceptual_hash, bytes, preview, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(id, storyId, identity, JSON.stringify(asset.evidence), asset.width, asset.height, asset.checksum, asset.perceptualHash, asset.bytes, asset.preview ?? null, now());
    return result.changes ? this.asset(storyId, id, false) : null;
  }

  resolvePhotoLead(story: Story, assetId: string, asset: AssetWrite) {
    this.assertWritable(story);
    this.db.prepare('UPDATE assets SET evidence=?,width=?,height=?,checksum=?,perceptual_hash=?,bytes=?,preview=? WHERE story_id=? AND id=? AND bytes IS NULL')
      .run(JSON.stringify(asset.evidence), asset.width, asset.height, asset.checksum, asset.perceptualHash, asset.bytes, asset.preview ?? null, story.id, assetId);
    return this.asset(story.id, assetId, false);
  }

  photoResearch(storyId: string): PhotoResearchProgress | undefined {
    const row = this.db.prepare('SELECT value FROM workspace_meta WHERE key=?').get('photo-research/' + storyId);
    return row ? JSON.parse(String(row.value)) as PhotoResearchProgress : undefined;
  }

  savePhotoResearch(storyId: string, progress: PhotoResearchProgress) {
    this.db.prepare('INSERT INTO workspace_meta (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
      .run('photo-research/' + storyId, JSON.stringify(progress));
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
