import express, { type Express, type Request, type RequestHandler } from 'express';
import { z } from 'zod';
import { identifier } from '../shared/domain.ts';
import { reportSummary, tasteDirections, tasteScope, type ReportDraft, type TasteRevision } from '../shared/taste.ts';
import { AppError } from './errors.ts';
import { imageWork, readImageUpload } from './images.ts';
import { museBytes, readMusePdf, reportSections } from './muse-pdf.ts';
import type { Store } from './db.ts';
import type { OpenAIEditorial } from './providers/openai.ts';
import type { StudioProduction } from './production.ts';
import { usageHeader, type UsageLedger } from './usage-ledger.ts';

const selector = z.object({ scope: tasteScope, presetId: identifier });
let uploadingPdf = false;
const admitPdf: RequestHandler = (req, res, next) => {
  if (!req.is(['application/pdf', 'multipart/form-data'])) return next();
  if (uploadingPdf) return next(new AppError(409, 'research_busy', 'Another research report is being read. Try again shortly.'));
  uploadingPdf = true;
  res.once('close', () => { uploadingPdf = false; });
  next();
};
const saveProfile = z.object({
  revision: z.number().int().nonnegative(), active: z.boolean(), directions: tasteDirections,
  references: z.array(z.string().max(90)).max(250).default([]),
  reports: z.array(reportSummary).max(250).optional(),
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
      signals: store.taste.signals(brand, lens, references), library: store.taste.reportLibrary(brand) });
  });
  app.post(path + '/draft', admitPdf, express.raw({ type: ['application/pdf', 'multipart/form-data'], limit: 2 * museBytes + 12 * 1024 }), async (req, res) => {
    const { brand, scope, presetId, key, lens } = selection(req);
    const operation = req.is(['application/pdf', 'multipart/form-data']) ? 'pdf-import' : 'profile-draft';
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
      if (operation === 'pdf-import') {
        const batch = Boolean(req.is('multipart/form-data'));
        const read = async () => {
          const files: Array<{ name: string; data: File | Buffer }> = [];
          if (batch) {
            const form = await readImageUpload(req).catch(() => {
              throw new AppError(400, 'research_pdf', 'Choose up to three text PDFs.');
            });
            for (const file of form.getAll('reports')) {
              if (!(file instanceof File) || file.size > museBytes) throw new AppError(415, 'research_pdf', 'Choose text PDFs under 6 MB each.');
              files.push({ name: file.name, data: file });
            }
          } else {
            let name = '';
            try { name = decodeURIComponent(req.get('x-mi-report-name') || ''); } catch {}
            files.push({ name, data: req.body });
          }
          req.body = undefined;
          if (!files.length || files.length > 3) throw new AppError(413, 'research_count', 'Choose up to three PDFs at a time.');
          const unique: Array<Awaited<ReturnType<typeof readMusePdf>> & { name: string }> = [];
          const duplicates: string[] = [];
          const skipped: string[] = [];
          const seen = new Set(store.taste.reportLibrary(brand).filter(report => report.scope === key).map(report => report.fingerprint));
          for (const { data, name: original } of files) {
            const name = original.replace(/[\u0000-\u001f\u007f/\\]/g, '').trim().slice(0, 140) || 'Research report';
            try {
              const report = await readMusePdf(data instanceof File ? Buffer.from(await data.arrayBuffer()) : data);
              if (seen.has(report.fingerprint)) { duplicates.push(name); continue; }
              seen.add(report.fingerprint);
              unique.push({ ...report, name });
            } catch (error) {
              if (!batch || !(error instanceof AppError)) throw error;
              skipped.push(name + ' · ' + error.message);
            }
          }
          return { unique, duplicates, skipped };
        };
        const { unique, duplicates, skipped } = await imageWork.run('pdf', read);
        if (!batch && duplicates.length) throw new AppError(409, 'research_duplicate', 'This report is already in this scope’s research library.');
        if (!unique.length) return { revision: current.revision, directions: current.directions, references: current.references,
          reports: current.reports, active: current.active, duplicates, skipped } satisfies ReportDraft;
        const before = current.reports || [];
        if (before.length + unique.length > 250) throw new AppError(409, 'research_limit', 'This profile’s report library has reached its import limit.');
        const sections = new Map<number, NonNullable<z.infer<typeof reportSummary>['sections']>>();
        for (const [index, report] of unique.entries()) {
          if (report.pages <= 120) continue;
          const parts = reportSections(report.material);
          if (parts.length > 39) throw new AppError(413, 'research_sections', 'This report has too many text sections. Split it at an editorial chapter.');
          const notes = [];
          for (const { first, last, pages } of parts) {
            const summary = store.fixture ? { observations: pages[0].text.slice(0, 300),
              experiment: 'Review a specific editorial choice.', limitations: 'Qualitative evidence from this page range.' }
              : await model.synthesizeReport({ scope, coverage: { first, last, total: report.pages }, material: pages });
            notes.push({ first, last, note: [summary.observations, summary.experiment, summary.limitations].join(' ') });
          }
          sections.set(index, notes);
        }
        const documents = unique.map(({ name, material }, index) => ({ document: index + 1, name,
          material: sections.get(index) || material.map(page => ({ ...page, text: page.text.slice(0, Math.max(250, Math.floor(48_000 / unique.length / material.length))) })) }));
        const reviewed = store.fixture ? {
          directions: { ...current.directions, commissioning: [current.directions.commissioning,
            ...unique.map(item => item.material[0].text.slice(0, 180))].filter(Boolean).join(' ').slice(0, 420) },
          findings: unique.map((item, index) => ({ document: index + 1, observations: item.material[0].text.slice(0, 300),
            experiment: 'Test one documented editorial choice across two stories.', limitations: 'The supplied report is qualitative evidence.' })),
        } : unique.length === 1 ? await model.synthesizeReport({ ...input, material: documents[0].material })
          .then(({ directions, ...findings }) => ({ directions, findings: [{ ...findings, document: 1 }] }))
          : await model.synthesizeReports({ ...input, documents });
        const findings = new Map(reviewed.findings.map(({ document, ...finding }) => [document, finding]));
        if (findings.size !== unique.length || unique.some((_, index) => !findings.has(index + 1))) {
          throw new AppError(502, 'research_summary', 'AI did not return a finding for every report. Try a smaller batch.');
        }
        const importedAt = new Date().toISOString();
        const reports = [...before, ...unique.map(({ name, pages, fingerprint }, index) => ({
          name, pages, fingerprint, importedAt, ...findings.get(index + 1)!, ...(sections.has(index) && { sections: sections.get(index) }),
        }))];
        return { revision: current.revision, directions: reviewed.directions, references, reports, active: current.active,
          ...(batch ? { duplicates, skipped } : {}) } satisfies ReportDraft;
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
