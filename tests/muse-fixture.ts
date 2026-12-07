export const excerpt = 'The first frame isolates a visible object. A later frame provides enough original source context for the reader to identify it.';

export function reportPdf(words: string, comment = '') {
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
