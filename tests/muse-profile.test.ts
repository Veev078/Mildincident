import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { emptyDirections } from '../shared/taste.ts';
import { readMusePdf } from '../server/muse-pdf.ts';
import { TasteStore } from '../server/taste.ts';

const excerpt = 'The first frame isolates a visible object. A later frame provides enough original source context for the reader to identify it.';

function reportPdf(words: string, comment = '') {
  const stream = 'BT /F1 12 Tf 10 180 Td (' + words + ') Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 700 210] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  let body = '%PDF-1.7\n%' + comment + '\n';
  const entries = ['0000000000 65535 f '];
  for (const [index, object] of objects.entries()) {
    entries.push(String(body.length).padStart(10, '0') + ' 00000 n ');
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  return Buffer.from(body + `xref\n0 ${entries.length}\n${entries.join('\n')}\ntrailer\n<< /Size ${entries.length} /Root 1 0 R >>\nstartxref\n${body.length}\n%%EOF\n`);
}

test('research PDFs are bounded, text-deduplicated and rejected when they have no readable report', async () => {
  const read = await readMusePdf(reportPdf(excerpt));
  assert.equal(read.pages, 1);
  assert.match(read.material[0].text, /first frame isolates/);
  assert.equal(read.fingerprint, (await readMusePdf(reportPdf(excerpt, 'different file bytes'))).fingerprint);
  await assert.rejects(readMusePdf(reportPdf('Very short.')), { code: 'research_text' });
  await assert.rejects(readMusePdf(Buffer.from('not a PDF')), { code: 'research_pdf' });
});

test('distilled report provenance survives an ordinary profile edit and can be restored from history', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('CREATE TABLE workspace_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
    const store = new TasteStore(db);
    const report = { name: 'Visual research', pages: 39, fingerprint: 'a'.repeat(64),
      observations: 'The study recorded the order of visible framing decisions.',
      experiment: 'Try separating the cover from its wider context.', limitations: 'Reach and saves were unavailable.' };
    const first = store.save('magazine', 'universal', 0, { active: true, directions: { ...emptyDirections, photography: 'Open on a legible detail.' }, references: [], reports: [report] });
    const second = store.save('magazine', 'universal', first.revision, { active: false, directions: first.directions, references: [] });
    assert.deepEqual(second.reports, [report]);
    assert.deepEqual(store.history('magazine', 'universal').map(version => version.active), [false, true]);
    assert.equal(store.profile('other-brand', 'universal').reports, undefined);
    assert.equal(store.profile('magazine', 'preset/brazil').reports, undefined);
  } finally { db.close(); }
});
