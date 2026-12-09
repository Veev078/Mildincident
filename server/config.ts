import { brazilPublication, globalPublication } from '../shared/publications.ts';
import { z } from 'zod';
import { identifier, presetInput, text, type Brand, type Preset } from '../shared/domain.ts';
import presetsJson from '../config/presets.json' with { type: 'json' };
import previousPresetsJson from '../config/presets-v1.json' with { type: 'json' };
import type { ImageSearchConfig } from './providers/image-search.ts';

export const bufferTarget = z.object({
  organizationId: text(100), channelId: text(100), handle: text(100),
}).strict();
export type Target = z.infer<typeof bufferTarget>;
export type Configuration = {
  databasePath: string; fixture: boolean; host: string; port: number;
  password: string; sessionKey: string; secureCookies: boolean;
  brands: Brand[]; targets: Map<string, Target>;
  openaiKey: string | undefined; reasoningModel: string; visionModel: string;
  bufferToken: string | undefined; allowBuffer: boolean;
  sourceHosts: string[]; contact: string;
  imageSearch?: ImageSearchConfig;
};

const readPresets = (entries: Array<{ id: string }>) =>
  entries.map(({ id, ...profile }): Preset => ({ id: identifier.parse(id), revision: 1, ...presetInput.parse(profile) }));
export const presets = readPresets(presetsJson);
export function startingPresets(publication: string) {
  if (publication !== brazilPublication) return presets;
  const brazil = presets.find(preset => preset.id === 'brazil')!;
  return [{ ...brazil, name: 'Cultura brasileira', language: 'pt-BR' as const, researchLanguages: ['pt-BR', 'en'] as Preset['researchLanguages'],
    niche: 'Cultura brasileira vista por quem a vive. Música, memória afetiva, modos de vestir, futebol, hábitos, internet e invenções locais.',
    audience: 'Leitores brasileiros e lusófonos que reconhecem as cenas, os sons e os hábitos do país.',
    geography: 'Brasil, em todas as regiões',
    tone: 'Curioso, preciso e natural. Humor discreto quando o fato já faz a graça.',
    storytelling: 'Comece por uma cena ou objeto familiar e conte um detalhe comprovado que muda o modo de olhar para ele.',
    visual: 'Procure o fotógrafo, o acervo ou o arquivo original. A capa deve funcionar em tela pequena e o crédito precisa identificar a imagem.',
    music: 'Comece pela cena e pelos sons do lugar. Considere gravações menos óbvias e o ritmo do carrossel.' }];

}
export const previousPresets = readPresets(previousPresetsJson);
const brandsSchema = z.array(z.object({
  id: identifier, name: text(70),
  target: bufferTarget.strip().optional(),
})).min(1).max(20);

export function configuration(env: NodeJS.ProcessEnv = process.env): Configuration {
  const fixture = env.MI_FIXTURE_MODE === '1';
  const provider = z.enum(['brave', 'serpapi']).optional().parse(env.MI_IMAGE_SEARCH_PROVIDER || undefined);
  // Brave's public terms restrict evaluating and improving AI services with its results.
  const imageSearchKey = provider === 'serpapi' ? env.SERPAPI_API_KEY
    : provider === 'brave' && env.MI_BRAVE_AI_CONTRACT === '1' ? env.BRAVE_SEARCH_API_KEY : undefined;
  const brands = brandsSchema.parse(env.MI_BRANDS_JSON ? JSON.parse(env.MI_BRANDS_JSON) : [
    { id: globalPublication, name: 'MILDINCIDENT' },
  ]);
  if (brands.some(brand => brand.id === globalPublication) && !brands.some(brand => brand.id === brazilPublication)) {
    brands.push({ id: brazilPublication, name: 'Brasil' });
  }
  const targets = new Map<string, Target>();
  for (const { id, target } of brands) {
    if (target && !fixture) targets.set(id, target);
  }
  if (new Set(brands.map(b => b.id)).size !== brands.length) throw new Error('Brand IDs must be unique.');
  if (new Set([...targets.values()].map(t => t.channelId)).size !== targets.size) {
    throw new Error('Each brand must have its own Buffer channel.');
  }
  if (fixture && brands.some(b => b.id === 'mildincident')) {
    targets.set('mildincident', { organizationId: 'fixture-org', channelId: 'fixture-instagram', handle: 'fixture-instagram' });
  }
  return {
    databasePath: env.MI_DB_PATH || (fixture ? '.local/fixtures.sqlite' : 'data/mildincident-v2.sqlite'),
    fixture, host: env.HOST || '127.0.0.1',
    port: z.coerce.number().int().min(1).max(65535).parse(env.PORT || 3000),
    password: env.MI_STUDIO_PASSWORD || '',
    sessionKey: env.MI_SESSION_KEY || '',
    secureCookies: env.MI_SECURE_COOKIES !== '0',
    brands: brands.map(({ id, name }) => ({ id, name })), targets,
    openaiKey: fixture ? undefined : env.OPENAI_API_KEY,
    reasoningModel: env.MI_REASONING_MODEL || 'gpt-5.4-mini',
    visionModel: env.MI_VISION_MODEL || 'gpt-5.4-mini',
    bufferToken: fixture ? undefined : env.BUFFER_ACCESS_TOKEN,
    allowBuffer: fixture || env.MI_ENABLE_BUFFER_DRAFTS === '1',
    sourceHosts: (env.MI_SOURCE_HOSTS || '').split(',').map(h => h.trim().toLowerCase()).filter(Boolean),
    contact: env.MI_SOURCE_CONTACT || 'https://github.com/Veev078/Mildincident',
    imageSearch: !fixture && provider && imageSearchKey?.trim() ? { provider, key: imageSearchKey.trim(),
      daily: z.coerce.number().int().min(1).max(20).parse(env.MI_IMAGE_SEARCH_DAILY_LIMIT || 8),
      monthly: z.coerce.number().int().min(1).max(200).parse(env.MI_IMAGE_SEARCH_MONTHLY_LIMIT || 160) } : undefined,
  };
}
