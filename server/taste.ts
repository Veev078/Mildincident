import type { DatabaseSync } from 'node:sqlite';
import { emptyDirections, type Reaction, type ResearchLibraryEntry, type TasteContext, type TasteRevision, type TasteSignals } from '../shared/taste.ts';
import type { Story } from '../shared/domain.ts';
import type { ReferenceEntry } from '../shared/intake.ts';
import { AppError } from './errors.ts';
import foundation from '../config/creative-principles.json' with { type: 'json' };

type Observation = { type: string; value: string; note?: string };
const mechanisms: Array<[RegExp, string]> = [
  [/unexpected|surpris|reveal|contraste|surpresa|detalhe|detail|unfamiliar/i, 'Use a specific, unexpected detail to reframe a recognizable thing.'],
  [/everyday|cotidian|ritual|v[áa]rzea|habit/i, 'Look for cultural meaning in a lived habit or everyday object.'],
  [/close.up|close crop|detail cover|primeir[ao] (foto|imagem)|first (frame|slide)|reveal the frame/i, 'Let a concrete, legible detail carry the first image.'],
  [/short(er)? caption|concise|brev|curt[ao]|menos palavras|plain language/i, 'Favor a concise, natural opening and cut setup.'],
  [/local|regional|comunidade|community|cena/i, 'Find people and language specific to the local scene.'],
  [/instrument|sound|mood|ambience|ritmo|rhythm|tempo|trilha/i, 'Match the soundtrack to atmosphere and visual rhythm.'],
];

// Only distilled craft decisions cross the model boundary. A pass on the
// soundtrack or an empty board is weak evidence about the idea itself.
const corrections: Array<[RegExp, string]> = [
  [/no (?:usable |good )?(?:photos?|images?)|sem (?:fotos?|imagens?)|poor (?:photos?|images?)|weak (?:photos?|cover)|capa fraca/i,
    'Check the availability of a distinctive original and a complementary view before developing the pitch.'],
  [/too (?:long|wordy)|caption.{0,24}(?:long|generic)|legenda.{0,24}(?:longa|genérica)|muito texto/i,
    'Start with the specific detail and cut explanatory setup.'],
  [/(music|song|soundtrack|track|trilha|música).{0,26}(?:literal|obvious|predictable|óbvi|previsível)/i,
    'Test a less obvious recording against the rhythm of the selected images.'],
  [/stereotyp|estere[oó]tipo|tourist|gringo/i,
    'Test the premise against local language and the participants’ own account.'],
];

export class TasteStore {
  readonly db: DatabaseSync;
  constructor(db: DatabaseSync) { this.db = db; }

  private read<T>(key: string): T | undefined {
    const row = this.db.prepare('SELECT value FROM workspace_meta WHERE key=?').get(key);
    return row && JSON.parse(String(row.value)) as T;
  }

  private write(key: string, value: unknown) {
    this.db.prepare('INSERT INTO workspace_meta VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, JSON.stringify(value));
  }

  private profileKey(brand: string, scope: string) { return 'taste-profile/' + brand + '/' + scope; }

  profile(brand: string, scope: string): TasteRevision {
    return this.read(this.profileKey(brand, scope)) ??
      { revision: 0, active: false, directions: emptyDirections, references: [], savedAt: '' };
  }

  history(brand: string, scope: string) {
    const prefix = this.profileKey(brand, scope) + '/';
    return this.db.prepare(`SELECT value FROM workspace_meta WHERE key>=? AND key<? ORDER BY
      json_extract(value,'$.revision') DESC LIMIT 10`).all(prefix, prefix + '\uffff')
      .map(row => JSON.parse(String(row.value)) as TasteRevision);
  }

  reportLibrary(brand: string): ResearchLibraryEntry[] {
    const prefix = this.profileKey(brand, '');
    const versions = this.db.prepare(`SELECT key, value FROM workspace_meta WHERE key>=? AND key<?
      AND json_array_length(value,'$.reports') > 0 ORDER BY json_extract(value,'$.revision')`)
      .all(prefix, prefix + '\uffff');
    const entries = new Map<string, ResearchLibraryEntry>();
    const active = new Map<string, Set<string>>();
    for (const row of versions) {
      const scope = String(row.key).slice(prefix.length).match(/^(universal|brand|preset\/[^/]+)(?:\/\d+)?$/)?.[1];
      if (!scope) continue;
      const profile = JSON.parse(String(row.value)) as TasteRevision;
      if (row.key === prefix + scope && profile.active) active.set(scope, new Set(profile.reports?.map(report => report.fingerprint)));
      for (const report of profile.reports || []) {
        const key = scope + '/' + report.fingerprint;
        if (!entries.has(key)) entries.set(key, { ...report, scope, applied: false, importedAt: report.importedAt || profile.savedAt });
      }
    }
    return [...entries.values()].map(report => ({ ...report, applied: active.get(report.scope)?.has(report.fingerprint) || false }))
      .sort((a, b) => (b.importedAt || '').localeCompare(a.importedAt || ''));
  }

  save(brand: string, scope: string, revision: number, edit: Pick<TasteRevision, 'active' | 'directions' | 'references' | 'reports'>) {
    const current = this.profile(brand, scope);
    if (revision !== current.revision) throw new AppError(409, 'taste_conflict', 'The profile changed. Reload it before saving.');
    const next: TasteRevision = { reports: current.reports, ...edit, revision: revision + 1, savedAt: new Date().toISOString() };
    const key = this.profileKey(brand, scope);
    this.write(key + '/' + next.revision, next);
    this.write(key, next);
    return next;
  }

  react(story: Story, feedback: Reaction) {
    this.write('taste-reaction/' + story.brandId + '/' + story.id, feedback);
  }

  observe(before: Story, after: Story, cover: string | undefined, explicitMusic: boolean) {
    const prefix = 'taste-observation/' + before.brandId + '/' + before.id + '/';
    const length = (text: string) => [...text.trim()].length;
    for (const field of ['headline', 'caption'] as const) {
      const from = field === 'headline' ? before.idea.title : before.caption;
      const to = field === 'headline' ? after.idea.title : after.caption;
      if (from && to && length(from) !== length(to) && (field !== 'caption' || after.creative.captionBasis === 'manual')) {
        const value = length(to) < length(from) ? 'shorter ' + field : 'longer ' + field;
        this.write(prefix + field, { type: field, value } satisfies Observation);
      }
    }
    if (cover) this.write(prefix + 'photo', { type: 'photo', value: 'cover viewpoint: ' + cover.slice(0, 64) } satisfies Observation);
    if (explicitMusic && after.creative.music.kind === 'track') {
      const { mood, year, source } = after.creative.music.track;
      const decade = source !== 'apple' && /^\d{4}$/.test(year) ? year.slice(0, 3) + '0s' : '';
      if (mood || decade) this.write(prefix + 'music', { type: 'music', value: 'selected soundtrack: ' + [mood.slice(0, 64), decade].filter(Boolean).join(', ') } satisfies Observation);
    }
  }

  signals(brand: string, presetId: string | null, references: ReferenceEntry[]): TasteSignals {
    const history = this.db.prepare(`SELECT json_extract(value,'$.reaction') AS reaction, json_extract(value,'$.note') AS note,
      json_extract(idea,'$.commission.format') AS format, json_extract(idea,'$.commission.sketch.grain') AS grain
      FROM stories JOIN workspace_meta ON key='taste-reaction/' || brand_id || '/' || id
      WHERE brand_id=? AND trashed_at IS NULL AND (? IS NULL OR preset_id=?)
      UNION ALL SELECT 'pass', '', json_extract(feedback,'$.format'), json_extract(feedback,'$.grain') FROM purged_stories
      WHERE brand_id=? AND feedback IS NOT NULL AND (? IS NULL OR preset_id=?)`).all(brand, presetId, presetId, brand, presetId, presetId);
    const formats = new Map<string, number>();
    const advisory = new Map<string, number>();
    const adjustments = new Map<string, number>();
    const add = (map: Map<string, number>, key: string, amount: number) => map.set(key, (map.get(key) || 0) + amount);
    let likes = 0;
    let passes = 0;
    for (const row of history) {
      const specific = corrections.filter(([pattern]) => pattern.test(String(row.note)));
      for (const [, action] of specific) add(adjustments, action, 1);
      if (row.reaction !== 'like' && row.reaction !== 'pass') continue;
      const sign = row.reaction === 'like' ? 1 : -1;
      if (sign > 0) likes++; else passes++;
      if (specific.length && sign < 0) continue;
      for (const key of [row.format, row.grain]) if (typeof key === 'string') add(formats, key, sign);
      for (const [pattern, mechanism] of mechanisms) if (pattern.test(String(row.note))) add(advisory, mechanism, sign);
    }
    for (const reference of references) {
      for (const [pattern, mechanism] of mechanisms) {
        if (pattern.test(reference.observation + ' ' + reference.hypothesis + ' ' + reference.experiment)) add(advisory, mechanism, 1);
      }
    }
    const observations = this.db.prepare(`SELECT value FROM stories JOIN workspace_meta ON
      key>='taste-observation/' || brand_id || '/' || id || '/' AND
      key<'taste-observation/' || brand_id || '/' || id || '/\uffff'
      WHERE brand_id=? AND trashed_at IS NULL AND (? IS NULL OR preset_id=?)`).all(brand, presetId, presetId);
    const patterns = new Map<string, number>();
    for (const row of observations) add(patterns, (JSON.parse(String(row.value)) as Observation).value, 1);
    const top = (map: Map<string, number>, sign = 1, count = 5) => [...map.entries()]
      .filter(([, score]) => score * sign > 0).sort((a, b) => sign * (b[1] - a[1]) || a[0].localeCompare(b[0]))
      .slice(0, count).map(([key]) => key);
    return { likes, passes, references: references.length, prefer: top(formats), avoid: top(formats, -1),
      mechanisms: top(advisory), adjustments: top(adjustments), craft: top(patterns) };
  }

  context(brand: string, presetId: string, refs: ReferenceEntry[]): TasteContext {
    const directions = ([
      ['universal', 'universal'], ['brand', 'brand'], ['preset', 'preset/' + presetId],
    ] as const).flatMap(([scope, key]) => {
      const version = this.profile(brand, key);
      return version.active ? [{ scope, guidance: version.directions }] : [];
    });
    return { foundation, directions, observed: this.signals(brand, presetId, refs) };
  }

  notes(brand: string, presetId: string | null) {
    return this.db.prepare(`SELECT json_extract(value,'$.reaction') AS choice, json_extract(value,'$.note') AS note
      FROM stories JOIN workspace_meta ON key='taste-reaction/' || brand_id || '/' || id
      WHERE brand_id=? AND trashed_at IS NULL AND (? IS NULL OR preset_id=?) AND json_extract(value,'$.note')!=''
      ORDER BY updated_at DESC LIMIT 12`).all(brand, presetId, presetId);
  }
}
