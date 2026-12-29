import { test } from "node:test";
import assert from "node:assert/strict";
import {
  PHASE_B_STRINGS,
  agingBucket,
  agingDaysFrom,
  breakdownTotal,
  cashDifference,
  daySummaryText,
  differenceTone,
  expenseCategoryLabel,
  internationalPhone,
  matchesSearch,
  normalizeBreakdown,
  normalizeExpenseSummary,
  normalizeExpenses,
  normalizeSupplierPayable,
  normalizeUdharoRow,
  parseCountedDraft,
  reminderMessage,
  serializeCountedDraft,
  sortPayable,
  sortUdharo,
  viberReminderLink,
  whatsappReminderLink,
} from "../lib/phaseB.ts";

test("cash difference: counted − expected, exact/short/over tones", () => {
  assert.equal(cashDifference(5000, 5000), 0);
  assert.equal(cashDifference(4800, 5000), -200);
  assert.equal(cashDifference(5150.5, 5000), 150.5);
  assert.equal(cashDifference(0.1 + 0.2, 0.3), 0);
  assert.equal(differenceTone(0), "exact");
  assert.equal(differenceTone(-0.01), "short");
  assert.equal(differenceTone(10), "over");
});

test("breakdown: contract shape totals including split-cash", () => {
  const { breakdown, splitIsSubset } = normalizeBreakdown({
    cash: 1000, esewa: 500, fonepay: 300, qr: 200, card: 400, splitCash: 150,
  });
  assert.equal(splitIsSubset, false);
  assert.equal(breakdownTotal(breakdown, splitIsSubset), 2550);
});

test("breakdown: existing shifts.js salesByMethod shape; SPLIT is a subset, not double-counted", () => {
  const { breakdown, splitIsSubset } = normalizeBreakdown({
    CASH: 1150, ESEWA: 500, FONEPAY: 300, QR: 200, CARD: 400, SPLIT: 300,
  });
  assert.deepEqual(
    [breakdown.cash, breakdown.esewa, breakdown.fonepay, breakdown.qr, breakdown.card, breakdown.splitCash],
    [1150, 500, 300, 200, 400, 300]
  );
  assert.equal(splitIsSubset, true);
  assert.equal(breakdownTotal(breakdown, splitIsSubset), 2550);
  assert.equal(breakdownTotal(normalizeBreakdown(null).breakdown), 0);
  assert.equal(breakdownTotal(normalizeBreakdown({}).breakdown), 0);
});

test("expense categories: labels in en/ne/es, unknown falls back to other", () => {
  assert.equal(expenseCategoryLabel("rent", "en"), "Rent (bhada)");
  assert.equal(expenseCategoryLabel("tea", "ne"), "चिया / खाजा");
  assert.equal(expenseCategoryLabel("electricity", "es"), "Electricidad");
  assert.equal(expenseCategoryLabel("bogus", "en"), "Other");
});

test("expenses normalize: wrapped list, description/date aliases, newest first", () => {
  const rows = normalizeExpenses({
    expenses: [
      { id: 1, category: "tea", amount: "150", description: "chiya", createdAt: "2026-12-28T10:00:00Z" },
      { id: 2, category: "rent", amount: 20000, note: null, date: "2026-12-29" },
      { id: 3, category: "weird", amount: 50, date: "2026-12-29" },
    ],
  });
  assert.deepEqual(rows.map((r) => r.id), [3, 2, 1]);
  assert.equal(rows[2].amount, 150);
  assert.equal(rows[2].note, "chiya");
  assert.equal(rows[2].date, "2026-12-28");
  assert.equal(rows[0].category, "other");
});

test("expense summary: server shapes and list fallback agree", () => {
  const list = normalizeExpenses([
    { id: 1, category: "tea", amount: 150, date: "2026-12-29" },
    { id: 2, category: "tea", amount: 100, date: "2026-12-29" },
    { id: 3, category: "transport", amount: 500, date: "2026-12-29" },
  ]);
  assert.deepEqual(normalizeExpenseSummary(null, list), {
    total: 750,
    byCategory: [
      { category: "tea", total: 250 },
      { category: "transport", total: 500 },
    ],
  });
  assert.equal(
    normalizeExpenseSummary({ total: 750, byCategory: [{ category: "tea", total: 250 }] }).total,
    750
  );
  assert.deepEqual(normalizeExpenseSummary({ byCategory: { tea: 250, transport: 500 } }).byCategory, [
    { category: "tea", total: 250 },
    { category: "transport", total: 500 },
  ]);
});

test("supplier payable: due derived when absent, sorted due-desc", () => {
  const a = normalizeSupplierPayable({ supplierId: 1, name: "A", phone: "98", totalPurchased: 10000, totalPaid: 4000 });
  const b = normalizeSupplierPayable({ id: 2, name: "B", due: 9000, totalPurchased: 9000, totalPaid: 0 });
  assert.equal(a.due, 6000);
  assert.deepEqual(sortPayable([a, b]).map((r) => r.supplierId), [2, 1]);
});

test("udharo normalize: contract row and existing customer row (totalDue)", () => {
  const now = new Date("2026-12-29T12:00:00Z");
  const contract = normalizeUdharoRow(
    { customerId: 5, name: "Sita", phone: "9812345678", due: 2500, oldestDueAt: "2026-11-29T12:00:00Z" },
    now
  );
  assert.equal(contract.agingDays, 30);
  const legacy = normalizeUdharoRow({ id: 6, name: "Ram", phone: "9800000000", totalDue: 800 }, now);
  assert.deepEqual([legacy.customerId, legacy.due, legacy.agingDays], [6, 800, null]);
});

test("aging buckets: fresh ≤7, watch ≤30, old >30, unknown", () => {
  assert.equal(agingBucket(0), "fresh");
  assert.equal(agingBucket(7), "fresh");
  assert.equal(agingBucket(8), "watch");
  assert.equal(agingBucket(30), "watch");
  assert.equal(agingBucket(31), "old");
  assert.equal(agingBucket(null), "unknown");
  assert.equal(agingDaysFrom("not-a-date"), null);
  assert.equal(agingDaysFrom(null), null);
});

test("udharo sort: oldest first (unknown last), largest first", () => {
  const rows = [
    { customerId: 1, name: "A", phone: null, due: 5000, oldestDueAt: null, agingDays: null },
    { customerId: 2, name: "B", phone: null, due: 1000, oldestDueAt: null, agingDays: 40 },
    { customerId: 3, name: "C", phone: null, due: 2000, oldestDueAt: null, agingDays: 40 },
  ];
  assert.deepEqual(sortUdharo(rows, "oldest").map((r) => r.customerId), [3, 2, 1]);
  assert.deepEqual(sortUdharo(rows, "largest").map((r) => r.customerId), [1, 3, 2]);
});

test("reminder message: polite Nepali with name, amount, shop; links open-only", () => {
  const msg = reminderMessage({ name: "Sita", amount: 2500, shopName: "Nischal Fancy Store" });
  assert.match(msg, /नमस्ते Sita ज्यू/);
  assert.match(msg, /Rs\. 2500\.00/);
  assert.match(msg, /Nischal Fancy Store/);
  assert.match(msg, /धन्यवाद/);
  assert.equal(internationalPhone("9812345678"), "9779812345678");
  assert.equal(internationalPhone("+977 981-2345678"), "9779812345678");
  assert.equal(internationalPhone("09812345678"), "9779812345678");
  const wa = whatsappReminderLink("9812345678", msg);
  assert.ok(wa.startsWith("https://wa.me/9779812345678?text="));
  assert.equal(decodeURIComponent(wa.split("?text=")[1]), msg);
  const viber = viberReminderLink(msg);
  assert.ok(viber.startsWith("viber://forward?text="));
  assert.equal(decodeURIComponent(viber.split("?text=")[1]), msg);
});

test("search matches name case-insensitively and phone digits", () => {
  assert.equal(matchesSearch("sita", "Sita Sharma", "9812345678"), true);
  assert.equal(matchesSearch("3456", "Sita Sharma", "9812345678"), true);
  assert.equal(matchesSearch("ram", "Sita Sharma", "9812345678"), false);
  assert.equal(matchesSearch("", "Sita"), true);
});

test("day summary text carries sales, breakdown, expenses, difference", () => {
  const text = daySummaryText({
    date: "2026-12-29",
    shopName: "Nischal Fancy Store",
    salesTotal: 2550,
    invoiceCount: 12,
    breakdown: { cash: 1000, esewa: 500, fonepay: 300, qr: 200, card: 400, splitCash: 150 },
    expensesTotal: 750,
    expectedCash: 6000,
    countedCash: 5800,
  });
  assert.match(text, /Nischal Fancy Store — day-end 2026-12-29/);
  assert.match(text, /Sales: Rs\. 2550\.00 \(12 bills\)/);
  assert.match(text, /Expenses: Rs\. 750\.00/);
  assert.match(text, /difference −Rs\. 200\.00/);
});

test("counted-cash draft: round-trips today only, corrupt data rejected", () => {
  const raw = serializeCountedDraft({ date: "2026-12-29", shiftId: 7, counted: "5800", note: "short" });
  assert.deepEqual(parseCountedDraft(raw, "2026-12-29")?.counted, "5800");
  assert.equal(parseCountedDraft(raw, "2026-12-30"), null);
  assert.equal(parseCountedDraft("{oops", "2026-12-29"), null);
  assert.equal(parseCountedDraft(null, "2026-12-29"), null);
});

test("phase B strings: en/ne/es key parity, no empty values", () => {
  const enKeys = Object.keys(PHASE_B_STRINGS.en).sort();
  assert.deepEqual(Object.keys(PHASE_B_STRINGS.ne).sort(), enKeys);
  assert.deepEqual(Object.keys(PHASE_B_STRINGS.es).sort(), enKeys);
  for (const lang of ["en", "ne", "es"] as const)
    for (const [k, v] of Object.entries(PHASE_B_STRINGS[lang])) assert.ok(v.trim().length > 0, `${lang}:${k}`);
});
