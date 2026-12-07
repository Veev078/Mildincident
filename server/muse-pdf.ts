import { createHash } from 'node:crypto';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { AppError } from './errors.ts';

export const museBytes = 6 * 1024 * 1024;
export const maxMusePages = 160;
const maxLongCharacters = 520_000;
type Page = { page: number; text: string };
type Material = { fingerprint: string; pages: number; material: Page[] };
export function reportSections(pages: Page[]) {
  const sections: Array<{ first: number; last: number; pages: Page[] }> = [];
  let section: Page[] = [];
  let length = 0;
  const flush = () => {
    if (section.length) sections.push({ first: section[0].page, last: section.at(-1)!.page, pages: section });
    section = [];
    length = 0;
  };
  for (const page of pages) {
    for (let offset = 0; offset < page.text.length; offset += 22_000) {
      const part = page.text.slice(offset, offset + 22_000);
      if (section.length >= 18 || length + part.length > 32_000) flush();
      section.push({ page: page.page, text: part });
      length += part.length;
    }
  }
  flush();
  return sections;
}

type PdfResult = { report: Material } | { error: 'pages' | 'unreadable' | 'long_text' };

async function extract(bytes: Uint8Array): Promise<PdfResult> {
  const { getDocumentProxy } = await import('unpdf');
  const pdf = await getDocumentProxy(bytes, { useSystemFonts: false, disableFontFace: true, useWorkerFetch: false });
  try {
    const pages = pdf.numPages;
    if (pages > maxMusePages) return { error: 'pages' };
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
      if (pages > 120 && readable > maxLongCharacters) return { error: 'long_text' };
      if (text) material.push({ page: number, text: pages > 120 || text.length <= cap ? text :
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
    const timer = setTimeout(() => void worker.terminate(), 40_000);
    try {
      const result = await new Promise<PdfResult>((resolve, reject) => {
        worker.once('message', resolve);
        worker.once('error', reject);
        worker.once('exit', () => reject(new Error('PDF worker ended')));
      }).catch((): PdfResult => ({ error: 'unreadable' }));
      if ('report' in result) return result.report;
      if (result.error === 'pages') throw new AppError(413, 'research_pages', 'Upload up to 160 pages at a time.');
      if (result.error === 'long_text') throw new AppError(413, 'research_text_limit', 'This report exceeds 520,000 extracted characters. Split it at a section boundary.');
      throw new AppError(422, 'research_text', 'The PDF has no readable text. Paste an excerpt or use a searchable PDF.');
    } finally {
      clearTimeout(timer);
      await worker.terminate();
    }
  } finally { active = false; }
}
