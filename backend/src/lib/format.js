// Text formatting shared by receipts, invoices, PDFs and e-mailed reports.

// Amount with the shop's currency symbol in front, always two decimals.
const formatMoney = (symbol, amount) => `${symbol} ${Number(amount).toFixed(2)}`;

// Escapes text for HTML (receipts, e-mail bodies).
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// One CSV cell. Quotes values containing commas, quotes or newlines, and
// defuses spreadsheet formulas: a text cell starting with = + - @ (or a tab or
// carriage return) gets a leading ' so Excel/Sheets show it instead of running
// it. Real numbers, and strings that are plainly numeric, are left alone.
function csvCell(value) {
  let s = String(value ?? '');
  // Leading whitespace/control chars do not stop Excel/Sheets from
  // evaluating the cell, so look past them before deciding. The defusing
  // quote goes first so the spreadsheet treats the whole cell as text.
  const probe = s.replace(/^[\s\u0000-\u001f]+/, '');
  if (typeof value === 'string' && /^[=+\-@]/.test(probe) && !/^[+-]?[\d\s().,-]+$/.test(probe)) s = `'${s}`;
  else if (typeof value === 'string' && /^[\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

module.exports = { formatMoney, esc, csvCell };
