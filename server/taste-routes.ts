import type { Express, Request } from 'express';
import { z } from 'zod';
import { identifier } from '../shared/domain.ts';
import { tasteDirections, tasteScope, type TasteRevision } from '../shared/taste.ts';
import type { Store } from './db.ts';
import type { OpenAIEditorial } from './providers/openai.ts';
import type { StudioProduction } from './production.ts';

const selector = z.object({ scope: tasteScope, presetId: identifier });
const saveProfile = z.object({
  revision: z.number().int().nonnegative(), active: z.boolean(), directions: tasteDirections,
  references: z.array(z.string().max(90)).max(250).default([]),
}).strict();

export function registerTaste(app: Express, route: string, brandOf: (req: Request) => string, store: Store,
  model: OpenAIEditorial, production: StudioProduction) {
  const path = route + '/taste';
  const selection = (req: Request) => {
    const brand = brandOf(req);
    const { scope, presetId } = selector.parse(req.query);
    store.preset(brand, presetId);
    return { brand, scope, key: scope === 'preset' ? 'preset/' + presetId : scope, lens: scope === 'preset' ? presetId : null };
  };
  app.get(path, (req, res) => {
    const { brand, key, lens } = selection(req);
    const references = store.tasteReferences(brand, lens);
    res.json({ profile: store.taste.profile(brand, key), history: store.taste.history(brand, key),
      signals: store.taste.signals(brand, lens, references) });
  });
  app.post(path + '/draft', async (req, res) => {
    const { brand, scope, key, lens } = selection(req);
    await production.once(brand + '/taste', async () => {
      const current = store.taste.profile(brand, key);
      const all = store.tasteReferences(brand, lens);
      const available = new Set(all.map(entry => entry.id + ':' + entry.revision));
      const retained = current.references.filter(entry => available.has(entry));
      const retainedSet = new Set(retained);
      const newEntries = all.filter(entry => !retainedSet.has(entry.id + ':' + entry.revision)).sort((a, b) => a.savedAt.localeCompare(b.savedAt)).slice(0, 12);
      const references = [...retained, ...newEntries.map(entry => entry.id + ':' + entry.revision)].slice(-250);
      const signals = store.taste.signals(brand, lens, all);
      const input = {
        scope, presentProfile: current.directions,
        retiredReferences: current.references.length - retained.length,
        activeReferenceThemes: signals.mechanisms, observations: signals.craft, preferredFormats: signals.prefer,
        avoidedFormats: signals.avoid, notes: store.taste.notes(brand, lens),
        references: newEntries.map(({ observation, hypothesis, experiment, confidence }) => ({ observation, hypothesis, experiment, confidence })),
      };
      const directions = store.fixture ? {
        commissioning: [...new Set([...Object.values(current.directions).filter(Boolean),
          ...newEntries.map(entry => entry.hypothesis), ...signals.mechanisms])].join(' ').slice(0, 420),
        writing: 'Make the opening concrete.', photography: 'Show the evidence in the frame.', music: 'Match the mood of the sequence.',
      } : await model.synthesizeTaste(input);
      res.json({ revision: current.revision, directions, references, active: current.active } satisfies Omit<TasteRevision, 'savedAt'>);
    });
  });
  app.put(path, (req, res) => {
    const { brand, key, lens } = selection(req);
    const { revision, ...update } = saveProfile.parse(req.body);
    const active = new Set(store.tasteReferences(brand, lens).map(entry => entry.id + ':' + entry.revision));
    const references = [...new Set(update.references.filter(entry => active.has(entry)))];
    res.json(store.transaction(() => store.taste.save(brand, key, revision, { ...update, references })));
  });
}
