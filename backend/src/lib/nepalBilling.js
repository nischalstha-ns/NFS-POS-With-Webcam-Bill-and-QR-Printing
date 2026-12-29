// Nepal PAN / VAT billing helpers: Bikram Sambat (BS) dates, fiscal year,
// PAN validation, amount-in-words and the sequential bill-number allocator.
//
// Honest scope note (also shown in Settings): the printed format follows
// the fields prescribed for a Nepal tax invoice / PAN bill (VAT Rules
// 2053, Rule 17 / Schedule 5). This software is NOT IRD-approved or
// IRD-listed, and CBMS is not connected. The shop owner must obtain IRD
// listing / tax-office permission for computerized billing before relying
// on these bills for tax purposes.
//
// BS month lengths are a published table, not a formula. Rows for
// 2078-2083 BS are verified against published calendars (anchors:
// 2081-01-01 = 2024-04-13 AD, 2082-01-01 = 2025-04-14,
// 2083-01-01 = 2026-04-14, 1 Poush 2083 = 2026-12-16, so
// 2026-12-29 AD = 2083-09-14 BS). 2084+ rows are projections from
// published converter tables and can be revised when the official patro
// for those years appears. Pre-2078 rows follow the standard repeating
// pattern of the published tables (366-day years at year % 4 == 1) and
// reproduce the known anchors 2000-01-01 = 1943-04-14 AD,
// 2072-06-03 = 2015-09-20 AD and 2077-01-01 = 2020-04-13 AD; individual
// historical months may differ by a day from an old printed patro.

const BS_MONTHS_EN = [
  'Baisakh', 'Jestha', 'Ashadh', 'Shrawan', 'Bhadra', 'Ashwin',
  'Kartik', 'Mangsir', 'Poush', 'Magh', 'Falgun', 'Chaitra',
];
const BS_MONTHS_NE = [
  'बैशाख', 'जेठ', 'असार', 'श्रावण', 'भदौ', 'आश्विन',
  'कार्तिक', 'मंसिर', 'पौष', 'माघ', 'फाल्गुन', 'चैत',
];

// Month-length patterns (365 unless noted).
const P_A = [31, 31, 32, 31, 31, 31, 30, 29, 30, 29, 30, 30]; // 2079, 2082, 2083
const P_B = [31, 32, 31, 32, 31, 30, 30, 30, 29, 29, 30, 30]; // 2080
const P_LEAP = [31, 32, 31, 32, 31, 30, 30, 30, 29, 30, 29, 31]; // 366: 2081
const BS_OVERRIDES = {
  2078: [31, 31, 31, 32, 31, 31, 30, 29, 30, 29, 30, 30],
  2079: P_A,
  2080: P_B,
  2081: P_LEAP,
  2082: P_A,
  2083: P_A,
  // Projections (published converter tables; not yet official patro).
  2084: [31, 31, 32, 31, 31, 30, 30, 30, 29, 30, 30, 30],
  2085: [31, 32, 31, 32, 30, 31, 30, 30, 29, 30, 30, 30], // 366
  2086: [30, 32, 31, 32, 31, 30, 30, 30, 29, 30, 30, 30],
  2088: P_LEAP, // 366
};

const BS_FIRST_YEAR = 2000;
const BS_LAST_YEAR = 2100;
// Anchor: 1 Baisakh 2000 BS = 14 April 1943 AD (UTC day count).
const ANCHOR_UTC = Date.UTC(1943, 3, 14);

function bsMonthLengths(year) {
  if (BS_OVERRIDES[year]) return BS_OVERRIDES[year];
  const r = ((year % 4) + 4) % 4;
  if (r === 1) return P_LEAP;
  if (r === 0) return P_B;
  return P_A;
}

const yearDays = (year) => bsMonthLengths(year).reduce((a, b) => a + b, 0);

// Cumulative days from 1 Baisakh 2000 to 1 Baisakh of `year`.
const CUM = [0];
for (let y = BS_FIRST_YEAR; y <= BS_LAST_YEAR; y++) CUM.push(CUM[CUM.length - 1] + yearDays(y));

function adToBs(date) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return null;
  // Use the local calendar day of the timestamp (shop timezone), matching
  // how the AD date is printed next to it.
  const utc = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  let offset = Math.round((utc - ANCHOR_UTC) / 86400000);
  if (offset < 0 || offset >= CUM[CUM.length - 1]) return null;
  let yi = 0;
  while (yi < CUM.length - 2 && CUM[yi + 1] <= offset) yi++;
  const year = BS_FIRST_YEAR + yi;
  offset -= CUM[yi];
  const months = bsMonthLengths(year);
  let month = 0;
  while (offset >= months[month]) {
    offset -= months[month];
    month++;
  }
  return { year, month: month + 1, day: offset + 1 };
}

function bsToAd(year, month, day) {
  if (year < BS_FIRST_YEAR || year > BS_LAST_YEAR || month < 1 || month > 12) return null;
  const months = bsMonthLengths(year);
  if (day < 1 || day > months[month - 1]) return null;
  let offset = CUM[year - BS_FIRST_YEAR] + day - 1;
  for (let m = 0; m < month - 1; m++) offset += months[m];
  return new Date(ANCHOR_UTC + offset * 86400000);
}

const pad2 = (n) => String(n).padStart(2, '0');
const formatBs = (bs) => (bs ? `${bs.year}-${pad2(bs.month)}-${pad2(bs.day)}` : '');
const formatBsLong = (bs) => (bs ? `${bs.day} ${BS_MONTHS_EN[bs.month - 1]} ${bs.year}` : '');

// Nepal fiscal year: 1 Shrawan (month 4) to end of Ashadh (month 3).
function fiscalYearOf(date) {
  const bs = adToBs(date);
  if (!bs) return null;
  const startYear = bs.month >= 4 ? bs.year : bs.year - 1;
  return { startYear, label: `${startYear}/${pad2((startYear + 1) % 100)}`, bs };
}

// --- PAN -------------------------------------------------------------------
// Nepal PAN is exactly 9 digits. For a VAT-registered business the VAT
// number is the same 9-digit PAN.
const NEPAL_PAN_RE = /^[0-9]{9}$/;
const isValidNepalPan = (v) => NEPAL_PAN_RE.test(String(v ?? '').trim());
const normalizePan = (v) => String(v ?? '').trim();

// Billing mode from shop settings (or an invoice snapshot when present).
// 'vat'  -> TAX INVOICE / कर बीजक with 13% VAT breakup
// 'pan'  -> INVOICE / बीजक, PAN only, no VAT charged
// 'legacy' -> pre-existing GST/Spain/plain receipt behaviour, untouched
function billingMode(shop, invoice) {
  // Spanish VERI*FACTU shops keep their own invoice format untouched,
  // even if a 9-digit value sits in panNumber or an old sellerPan
  // snapshot exists — usesSpanishInvoices() governs those bills.
  if (shop?.vfEnabled) return 'legacy';
  if (invoice && (invoice.sellerPan || invoice.isVatInvoice)) {
    return invoice.isVatInvoice ? 'vat' : 'pan';
  }
  if (!shop) return 'legacy';
  if (shop.vatRegistered) return 'vat';
  // A valid 9-digit Nepal PAN means Nepal PAN billing, full stop.
  // gstEnabled left on (e.g. PAN set via Company/Nepal tab while the
  // old GST toggle stayed on) must NOT drop the shop back to legacy
  // and silently hide the PAN from every bill — that was the bug.
  // An Indian PAN (AAAAA9999A) never matches the 9-digit test, so
  // Indian GST shops stay legacy exactly as before.
  if (isValidNepalPan(shop.panNumber)) return 'pan';
  return 'legacy';
}

const VAT_RATE = 13;

// --- Amount in words (lakh / crore system) ---------------------------------
const ONES_EN = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS_EN = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const below100En = (n) => (n < 20 ? ONES_EN[n] : `${TENS_EN[Math.floor(n / 10)]}${n % 10 ? ' ' + ONES_EN[n % 10] : ''}`);
const below1000En = (n) => (n >= 100 ? `${ONES_EN[Math.floor(n / 100)]} Hundred${n % 100 ? ' ' + below100En(n % 100) : ''}` : below100En(n));

function splitAmount(amount) {
  const totalPaisa = Math.round(Math.abs(Number(amount) || 0) * 100);
  return { rupees: Math.floor(totalPaisa / 100), paisa: totalPaisa % 100 };
}

function amountInWordsEn(amount) {
  const { rupees, paisa } = splitAmount(amount);
  if (rupees === 0 && paisa === 0) return 'Zero Only';
  const parts = [];
  const crore = Math.floor(rupees / 10000000);
  const lakh = Math.floor((rupees % 10000000) / 100000);
  const thousand = Math.floor((rupees % 100000) / 1000);
  const rest = rupees % 1000;
  if (crore) parts.push(`${below1000En(crore)} Crore`);
  if (lakh) parts.push(`${below100En(lakh)} Lakh`);
  if (thousand) parts.push(`${below100En(thousand)} Thousand`);
  if (rest) parts.push(below1000En(rest));
  let out = parts.join(' ');
  if (paisa) out += `${out ? ' and ' : ''}${below100En(paisa)} Paisa`;
  return `${out} Only`;
}

// Nepali number words 0-99 (Devanagari + roman transliteration).
const NE_99 = [
  'शून्य', 'एक', 'दुई', 'तीन', 'चार', 'पाँच', 'छ', 'सात', 'आठ', 'नौ',
  'दश', 'एघार', 'बाह्र', 'तेह्र', 'चौध', 'पन्ध्र', 'सोह्र', 'सत्र', 'अठार', 'उन्नाइस',
  'बीस', 'एक्काइस', 'बाइस', 'तेइस', 'चौबीस', 'पच्चीस', 'छब्बीस', 'सत्ताइस', 'अठ्ठाइस', 'उनन्तीस',
  'तीस', 'एकतीस', 'बत्तीस', 'तेत्तीस', 'चौंतीस', 'पैँतीस', 'छत्तीस', 'सैँतीस', 'अठतीस', 'उनन्चालीस',
  'चालीस', 'एकचालीस', 'बयालीस', 'त्रिचालीस', 'चवालीस', 'पैँतालीस', 'छयालीस', 'सच्चालीस', 'अठचालीस', 'उनन्चास',
  'पचास', 'एकाउन्न', 'बाउन्न', 'त्रिपन्न', 'चउन्न', 'पचपन्न', 'छपन्न', 'सन्ताउन्न', 'अन्ठाउन्न', 'उनन्साठी',
  'साठी', 'एकसठ्ठी', 'बयसठ्ठी', 'त्रिसठ्ठी', 'चौंसठ्ठी', 'पैँसठ्ठी', 'छयसठ्ठी', 'सतसठ्ठी', 'अठसठ्ठी', 'उनन्सत्तरी',
  'सत्तरी', 'एकहत्तर', 'बहत्तर', 'त्रिहत्तर', 'चौहत्तर', 'पचहत्तर', 'छयहत्तर', 'सतहत्तर', 'अठहत्तर', 'उनासी',
  'असी', 'एकासी', 'बयासी', 'त्रियासी', 'चौरासी', 'पचासी', 'छयासी', 'सतासी', 'अठासी', 'उनान्नब्बे',
  'नब्बे', 'एकान्नब्बे', 'बयान्नब्बे', 'त्रियान्नब्बे', 'चौरान्नब्बे', 'पन्चान्नब्बे', 'छयान्नब्बे', 'सन्तान्नब्बे', 'अन्ठान्नब्बे', 'उनान्सय',
];
const ROMAN_99 = [
  'Shunya', 'Ek', 'Dui', 'Teen', 'Char', 'Paanch', 'Chha', 'Saat', 'Aath', 'Nau',
  'Dash', 'Eghara', 'Bahra', 'Tehra', 'Chaudha', 'Pandhra', 'Sohra', 'Satra', 'Athara', 'Unnais',
  'Bees', 'Ekkais', 'Bais', 'Teis', 'Chaubees', 'Pachchees', 'Chhabbees', 'Sattais', 'Atthais', 'Unantees',
  'Tees', 'Ektees', 'Battees', 'Tettees', 'Chauntees', 'Paintis', 'Chhattis', 'Saintis', 'Athtees', 'Unanchaalees',
  'Chaalees', 'Ekchaalees', 'Bayaalees', 'Trichaalees', 'Chawaalees', 'Paintaalees', 'Chhayaalees', 'Sachchaalees', 'Athchaalees', 'Unanchaas',
  'Pachaas', 'Ekaunna', 'Baunna', 'Tripanna', 'Chaunna', 'Pachpanna', 'Chhapanna', 'Santaunna', 'Anthaunna', 'Unansaathi',
  'Saathi', 'Eksaththi', 'Bayasaththi', 'Trisaththi', 'Chaunsaththi', 'Painsaththi', 'Chhayasaththi', 'Satsaththi', 'Athsaththi', 'Unansattari',
  'Sattari', 'Ekahattar', 'Bahattar', 'Trihattar', 'Chauhattar', 'Pachahattar', 'Chhayahattar', 'Satahattar', 'Athahattar', 'Unaasi',
  'Asi', 'Ekaasi', 'Bayaasi', 'Triyaasi', 'Chauraasi', 'Pachaasi', 'Chhayaasi', 'Sataasi', 'Athaasi', 'Unaannabbe',
  'Nabbe', 'Ekaannabbe', 'Bayaannabbe', 'Triyaannabbe', 'Chauraannabbe', 'Panchaannabbe', 'Chhayaannabbe', 'Santaanabbe', 'Anthaanabbe', 'Unaansaya',
];

function wordsWith(table, units, amount) {
  const { rupees, paisa } = splitAmount(amount);
  if (rupees === 0 && paisa === 0) return `${table[0]} ${units.only}`;
  const below1000 = (n) =>
    n >= 100 ? `${table[Math.floor(n / 100)]} ${units.hundred}${n % 100 ? ' ' + table[n % 100] : ''}` : table[n];
  const parts = [];
  const crore = Math.floor(rupees / 10000000);
  const lakh = Math.floor((rupees % 10000000) / 100000);
  const thousand = Math.floor((rupees % 100000) / 1000);
  const rest = rupees % 1000;
  if (crore) parts.push(`${below1000(crore)} ${units.crore}`);
  if (lakh) parts.push(`${table[lakh]} ${units.lakh}`);
  if (thousand) parts.push(`${table[thousand]} ${units.thousand}`);
  if (rest) parts.push(below1000(rest));
  let out = parts.join(' ');
  if (paisa) out += `${out ? ' ' : ''}${table[paisa]} ${units.paisa}`;
  return `${out} ${units.only}`;
}

const amountInWordsNe = (amount) =>
  wordsWith(NE_99, { hundred: 'सय', thousand: 'हजार', lakh: 'लाख', crore: 'करोड', paisa: 'पैसा', only: 'मात्र' }, amount);
const amountInWordsNeRoman = (amount) =>
  wordsWith(ROMAN_99, { hundred: 'Saya', thousand: 'Hajar', lakh: 'Lakh', crore: 'Karod', paisa: 'Paisa', only: 'Matra' }, amount);

// --- Sequential bill numbers ------------------------------------------------
// One unbroken sequence per fiscal year, allocated from a BillCounter row
// inside the checkout transaction (same atomic-UPDATE pattern as
// lib/nfs.js). A number is never reused: cancelled bills keep theirs.
// Format: [PREFIX-]2083/84-0001
function formatBillNumber(prefix, fyLabel, seq) {
  const p = String(prefix || '').trim().toUpperCase();
  return `${p ? `${p}-` : ''}${fyLabel}-${String(seq).padStart(4, '0')}`;
}

async function allocateBillNumber(tx, settings, date = new Date()) {
  const fy = fiscalYearOf(date);
  if (!fy) throw new Error('Date outside supported BS range for bill numbering');
  // Starting number is a floor for the fiscal year it was set in only, and
  // only ever moves the sequence forward.
  const floor =
    settings.billStartNumber && settings.billStartFiscalYear === fy.label
      ? Math.max(1, Math.floor(settings.billStartNumber))
      : 1;
  await tx.$executeRaw`INSERT INTO "BillCounter" ("fiscalYear", "nextSeq") VALUES (${fy.label}, ${floor}) ON CONFLICT("fiscalYear") DO NOTHING`;
  const rows = await tx.$queryRaw`
    UPDATE "BillCounter"
    SET "nextSeq" = MAX("nextSeq", ${floor}) + 1
    WHERE "fiscalYear" = ${fy.label}
    RETURNING MAX("nextSeq", ${floor}) - 1 AS seq
  `;
  const seq = Number(rows[0]?.seq);
  if (!Number.isFinite(seq) || seq < 1) throw new Error('Bill counter unavailable');
  return { invoiceNumber: formatBillNumber(settings.billPrefix, fy.label, seq), fiscalYear: fy.label, billSeq: seq };
}

// Shared view data for every bill renderer (HTML, thermal PDF, A4/A5 PDF,
// ESC/POS) so the Nepal format cannot drift between them.
function billView(shop, invoice, { copy = false } = {}) {
  const mode = billingMode(shop, invoice);
  const date = new Date(invoice.createdAt || Date.now());
  const bs = adToBs(date);
  const showBs = shop?.showBsDate !== false && bs;
  const sellerPan = invoice.sellerPan || shop?.panNumber || '';
  const taxAmount = Math.round((invoice.taxAmount || 0) * 100) / 100;
  const total = Math.round((invoice.totalAmount || 0) * 100) / 100;
  return {
    mode,
    isNepal: mode !== 'legacy',
    isVat: mode === 'vat',
    copy: Boolean(copy),
    cancelled: invoice.status === 'CANCELLED',
    titleEn: mode === 'vat' ? 'TAX INVOICE' : 'INVOICE',
    titleNe: mode === 'vat' ? 'कर बीजक' : 'बीजक',
    titleRoman: mode === 'vat' ? 'Kar Bijak' : 'Bijak',
    sellerPan,
    sellerPanLabel: mode === 'vat' ? 'VAT No.' : 'PAN No.',
    bs,
    bsDate: showBs ? formatBs(bs) : '',
    bsDateLong: showBs ? formatBsLong(bs) : '',
    adDate: date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }),
    time: date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }),
    buyerName: invoice.customerName || 'Walk-in Customer',
    buyerAddress: invoice.customerAddress || '',
    buyerPan: invoice.customerPan || '',
    // Prices are tax-inclusive: taxable value is the total with the VAT
    // portion (already inside it) taken out, never added on top.
    taxableAmount: Math.round((total - taxAmount) * 100) / 100,
    vatAmount: taxAmount,
    vatRate: VAT_RATE,
    wordsEn: amountInWordsEn(total),
    wordsNe: amountInWordsNe(total),
    wordsNeRoman: amountInWordsNeRoman(total),
  };
}

module.exports = {
  BS_MONTHS_EN,
  BS_MONTHS_NE,
  bsMonthLengths,
  adToBs,
  bsToAd,
  formatBs,
  formatBsLong,
  fiscalYearOf,
  isValidNepalPan,
  normalizePan,
  billingMode,
  VAT_RATE,
  amountInWordsEn,
  amountInWordsNe,
  amountInWordsNeRoman,
  formatBillNumber,
  allocateBillNumber,
  billView,
};
