// Nepal PAN / VAT billing helpers (frontend mirror of
// backend/src/lib/nepalBilling.js — keep the BS table identical).
//
// Honest scope: the bill format follows the IRD-prescribed fields for a
// Nepal tax invoice / PAN bill. This software is NOT IRD-approved or
// IRD-listed and CBMS is not connected; the owner must obtain IRD
// listing / tax-office permission for computerized billing.
//
// BS rows 2078-2083 verified against published calendars
// (2083-01-01 = 2026-04-14 AD, 2026-12-29 AD = 2083-09-14 BS);
// 2084+ are projections; pre-2078 follows the standard pattern.

const P_A = [31, 31, 32, 31, 31, 31, 30, 29, 30, 29, 30, 30];
const P_B = [31, 32, 31, 32, 31, 30, 30, 30, 29, 29, 30, 30];
const P_LEAP = [31, 32, 31, 32, 31, 30, 30, 30, 29, 30, 29, 31];
const BS_OVERRIDES: Record<number, number[]> = {
  2078: [31, 31, 31, 32, 31, 31, 30, 29, 30, 29, 30, 30],
  2079: P_A,
  2080: P_B,
  2081: P_LEAP,
  2082: P_A,
  2083: P_A,
  2084: [31, 31, 32, 31, 31, 30, 30, 30, 29, 30, 30, 30],
  2085: [31, 32, 31, 32, 30, 31, 30, 30, 29, 30, 30, 30],
  2086: [30, 32, 31, 32, 31, 30, 30, 30, 29, 30, 30, 30],
  2088: P_LEAP,
};

export const BS_MONTHS_EN = [
  "Baisakh", "Jestha", "Ashadh", "Shrawan", "Bhadra", "Ashwin",
  "Kartik", "Mangsir", "Poush", "Magh", "Falgun", "Chaitra",
];

const BS_FIRST_YEAR = 2000;
const BS_LAST_YEAR = 2100;
const ANCHOR_UTC = Date.UTC(1943, 3, 14); // 1 Baisakh 2000 = 14 Apr 1943

export function bsMonthLengths(year: number): number[] {
  if (BS_OVERRIDES[year]) return BS_OVERRIDES[year];
  const r = ((year % 4) + 4) % 4;
  if (r === 1) return P_LEAP;
  if (r === 0) return P_B;
  return P_A;
}

const CUM: number[] = [0];
for (let y = BS_FIRST_YEAR; y <= BS_LAST_YEAR; y++) {
  CUM.push(CUM[CUM.length - 1] + bsMonthLengths(y).reduce((a, b) => a + b, 0));
}

export interface BsDate {
  year: number;
  month: number;
  day: number;
}

export function adToBs(date: Date): BsDate | null {
  if (Number.isNaN(date.getTime())) return null;
  const utc = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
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

const pad2 = (n: number) => String(n).padStart(2, "0");
export const formatBs = (bs: BsDate | null) => (bs ? `${bs.year}-${pad2(bs.month)}-${pad2(bs.day)}` : "");

/** Nepal fiscal year: 1 Shrawan (month 4) to end of Ashadh. */
export function fiscalYearOf(date: Date): { startYear: number; label: string; bs: BsDate } | null {
  const bs = adToBs(date);
  if (!bs) return null;
  const startYear = bs.month >= 4 ? bs.year : bs.year - 1;
  return { startYear, label: `${startYear}/${pad2((startYear + 1) % 100)}`, bs };
}

/** Nepal PAN is exactly 9 digits; the VAT number is the same PAN. */
export const isValidNepalPan = (v: string | null | undefined) => /^[0-9]{9}$/.test(String(v ?? "").trim());

export const VAT_RATE = 13;
export const VAT_FULL_INVOICE_THRESHOLD = 10000;

/**
 * Buyer-details rule for VAT sales (mirrors the server):
 * >= Rs 10,000 needs buyer name + address + PAN (full tax invoice);
 * below that, a buyer PAN once entered needs name + address with it.
 * Returns an error key suffix or null when the sale may proceed.
 */
export function buyerDetailsError(opts: {
  vatRegistered: boolean;
  total: number;
  buyerName: string;
  buyerAddress: string;
  buyerPan: string;
}): "fullInvoice" | "panNeedsDetails" | "panInvalid" | null {
  const pan = opts.buyerPan.trim();
  if (pan && !isValidNepalPan(pan)) return "panInvalid";
  if (!opts.vatRegistered) return null;
  if (opts.total >= VAT_FULL_INVOICE_THRESHOLD) {
    if (!opts.buyerName.trim() || !opts.buyerAddress.trim() || !isValidNepalPan(pan)) return "fullInvoice";
  } else if (pan && (!opts.buyerName.trim() || !opts.buyerAddress.trim())) {
    return "panNeedsDetails";
  }
  return null;
}
