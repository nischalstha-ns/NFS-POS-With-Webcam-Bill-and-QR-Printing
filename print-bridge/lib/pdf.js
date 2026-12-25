'use strict';

/**
 * Minimal hand-written one-page PDF (no dependencies) used for test pages.
 * Text is escaped for PDF literal strings and stripped to printable ASCII so
 * a printer name can never break out of the content stream.
 */
function escapePdfText(text) {
  return String(text)
    .replace(/[^\x20-\x7e]/g, '?')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function makeTestPdf(lines) {
  const safeLines = (lines && lines.length ? lines : ['NFS-POS print bridge test'])
    .slice(0, 20)
    .map((line) => escapePdfText(String(line).slice(0, 90)));
  const textOps = safeLines
    .map((line, i) => (i === 0 ? `(${line}) Tj` : `0 -22 Td (${line}) Tj`))
    .join('\n');
  const content = `BT /F1 16 Tf 56 760 Td\n${textOps}\nET\n`;

  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] ' +
      '/Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}endstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];

  let pdf = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefAt = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) {
    pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}

module.exports = { makeTestPdf, escapePdfText };
