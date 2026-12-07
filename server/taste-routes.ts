import express, { type Express, type Request, type RequestHandler } from 'express';
import { z } from 'zod';
import { identifier } from '../shared/domain.ts';
import { reportSummary, tasteDirections, tasteScope, type TasteRevision } from '../shared/taste.ts';
import { AppError } from './errors.ts';
import { imageWork } from './images.ts';
import { museBytes, readMusePdf } from './muse-pdf.ts';
import type { Store } from './db.ts';
import type { OpenAIEditorial } from './providers/openai.ts';
import type { StudioProduction } from './production.ts';
import { usageHeader, type UsageLedger } from './usage-ledger.ts';

const selector = z.object({ scope: tasteScope, presetId: identifier });
let uploadingPdf = false;
const admitPdf: RequestHandler = (req, res, next) => {
  if (!req.is('application/pdf')) return next();
  if (uploadingPdf) return next(new AppError(409, 'research_busy', 'Another research report is being read. Try again shortly.'));
  uploadingPdf = true;
  res.once('close', () => { uploadingPdf = false; });
  next();
};
const saveProfile = z.object({
  revision: z.number().int().nonnegative(), active: z.boolean(), directions: tasteDirections,
  references: z.array(z.string().max(90)).max(250).default([]),
  reports: z.array(reportSummary).max(12).optional(),
}).strict();

export function registerTaste(app: Express, route: string, brandOf: (req: Request) => string, store: Store,
  model: OpenAIEditorial, production: StudioProduction, usage: UsageLedger) {
  const path = route + '/taste';
  const selection = (req: Request) => {
    const brand = brandOf(req);
    const { scope, presetId } = selector.parse(req.query);
    store.preset(brand, presetId);
    return { brand, scope, presetId, key: scope === 'preset' ? 'preset/' + presetId : scope, lens: scope === 'preset' ? presetId : null };
  };
  app.get(path, (req, res) => {
    const { brand, key, lens } = selection(req);
    const references = store.tasteReferences(brand, lens);
    res.json({ profile: store.taste.profile(brand, key), history: store.taste.history(brand, key),
      signals: store.taste.signals(brand, lens, references) });
  });
  app.post(path + '/draft', admitPdf, express.raw({ type: 'application/pdf', limit: museBytes }), async (req, res) => {
    const { brand, scope, presetId, key, lens } = selection(req);
    const operation = req.is('application/pdf') ? 'pdf-import' : 'profile-draft';
    const draft = await production.once(brand + '/taste', () => usage.run({ operation, brandId: brand, presetId }, async () => {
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
        recentReportFindings: current.reports?.slice(-3).map(({ observations, experiment, limitations }) => ({ observations, experiment, limitations })),
        references: newEntries.map(({ observation, hypothesis, experiment, confidence }) => ({ observation, hypothesis, experiment, confidence })),
      };
      if (req.is('application/pdf')) {
        const file = req.body;
        req.body = undefined;
        const { fingerprint, pages, material } = await imageWork.run('pdf', () => readMusePdf(file));
        if (current.reports?.some(report => report.fingerprint === fingerprint)) {
          throw new AppError(409, 'research_duplicate', 'This report is already in the current profile revision.');
        }
        const label = req.get('x-mi-report-name');
        let name = 'Research report';
        if (label) {
          try { name = decodeURIComponent(label).replace(/[\u0000-\u001f\u007f/\\]/g, '').trim().slice(0, 140) || name; } catch {}
        }
        const { directions, ...findings } = store.fixture ? {
          observations: material[0].text.slice(0, 300), experiment: 'Test one documented editorial choice across two stories.',
          limitations: 'The supplied report is qualitative evidence.',
          directions: { ...current.directions, commissioning: [current.directions.commissioning, material[0].text.slice(0, 180)].filter(Boolean).join(' ').slice(0, 420) },
        } : await model.synthesizeReport({ ...input, material });
        const reports = [...(current.reports || []), { fingerprint, name, pages, ...findings }].slice(-12);
        return { revision: current.revision, directions, references, reports, active: current.active } satisfies Omit<TasteRevision, 'savedAt'>;
      }
      const directions = store.fixture ? {
        commissioning: [...new Set([...Object.values(current.directions).filter(Boolean),
          ...newEntries.map(entry => entry.hypothesis), ...signals.mechanisms])].join(' ').slice(0, 420),
        writing: 'Make the opening concrete.', photography: 'Show the evidence in the frame.', music: 'Match the mood of the sequence.',
      } : await model.synthesizeTaste(input);
      return { revision: current.revision, directions, references, reports: current.reports, active: current.active } satisfies Omit<TasteRevision, 'savedAt'>;
    }, { onComplete: usageHeader(res) }));
    res.json(draft);
  });
  app.put(path, (req, res) => {
    const { brand, key, lens } = selection(req);
    const { revision, ...update } = saveProfile.parse(req.body);
    const active = new Set(store.tasteReferences(brand, lens).map(entry => entry.id + ':' + entry.revision));
    const references = [...new Set(update.references.filter(entry => active.has(entry)))];
    res.json(store.transaction(() => store.taste.save(brand, key, revision, { ...update, references })));
  });
}
