import { createHash } from 'node:crypto';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { AppError } from './errors.ts';

export const museBytes = 6 * 1024 * 1024;
const maxPages = 120;
type Material = { fingerprint: string; pages: number; material: Array<{ page: number; text: string }> };
type PdfResult = { report: Material } | { error: 'pages' | 'unreadable' };

async function extract(bytes: Uint8Array): Promise<PdfResult> {
  const { getDocumentProxy } = await import('unpdf');
  const pdf = await getDocumentProxy(bytes, { useSystemFonts: false, disableFontFace: true, useWorkerFetch: false });
  try {
    const pages = pdf.numPages;
    if (pages > maxPages) return { error: 'pages' };
    const hash = createHash('sha256');
    const cap = Math.min(1_850, Math.floor(26_000 / pages));
    const material: Material['material'] = [];
    let readable = 0;
    for (let number = 1; number <= pages; number++) {
      const page = await pdf.getPage(number);
      const content = await page.getTextContent();
      const text = content.items.flatMap(item => 'str' in item ? [item.str] : []).join(' ').replace(/\s+/g, ' ').trim();
      hash.update(text + '\n');
      readable += text.length;
      if (text) material.push({ page: number, text: text.length <= cap ? text :
        text.slice(0, Math.ceil(cap * 0.65)).trimEnd() + ' […] ' + text.slice(-Math.floor(cap * 0.35)).trimStart() });
      page.cleanup();
    }
    if (readable < 100) return { error: 'unreadable' };
    return { report: { fingerprint: hash.digest('hex'), pages, material } };
  } finally { await pdf.loadingTask.destroy(); }
}

if (!isMainThread && parentPort) {
  void extract(workerData as Uint8Array).then(result => parentPort?.postMessage(result), () => parentPort?.postMessage({ error: 'unreadable' }));
}

let active = false;
export async function readMusePdf(file: Buffer): Promise<Material> {
  if (!Buffer.isBuffer(file) || file.length > museBytes || !file.subarray(0, 5).equals(Buffer.from('%PDF-'))) {
    throw new AppError(415, 'research_pdf', 'Choose a text PDF under 6 MB.');
  }
  if (active) throw new AppError(409, 'research_busy', 'Another research report is being read. Try again shortly.');
  active = true;
  try {
    const worker = new Worker(new URL('./muse-pdf.ts', import.meta.url), {
      execArgv: [], workerData: new Uint8Array(file), resourceLimits: { maxOldGenerationSizeMb: 48, maxYoungGenerationSizeMb: 12 },
    });
    const timer = setTimeout(() => void worker.terminate(), 15_000);
    try {
      const result = await new Promise<PdfResult>((resolve, reject) => {
        worker.once('message', resolve);
        worker.once('error', reject);
        worker.once('exit', () => reject(new Error('PDF worker ended')));
      }).catch((): PdfResult => ({ error: 'unreadable' }));
      if ('report' in result) return result.report;
      if (result.error === 'pages') throw new AppError(413, 'research_pages', 'Upload up to 120 pages at a time.');
      throw new AppError(422, 'research_text', 'The PDF has no readable text. Paste an excerpt or use a searchable PDF.');
    } finally {
      clearTimeout(timer);
      await worker.terminate();
    }
  } finally { active = false; }
}
