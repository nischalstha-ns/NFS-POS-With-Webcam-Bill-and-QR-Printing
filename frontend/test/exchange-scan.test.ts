// Easy exchange by QR scan (audit 69) frontend: scan helpers, ReturnPanel
// wiring (camera/phone/condition/validity), POS payload + phone routing.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { exchangeDifference, unitAlreadyQueued, clampReturnQty } from "../lib/exchangeScan.ts";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

test("exchange difference: pay extra / refund / even", () => {
  assert.deepEqual(exchangeDifference(1500, 1000), { diff: 500, customerPays: 500, refundToCustomer: 0, even: false });
  assert.deepEqual(exchangeDifference(800, 1000), { diff: -200, customerPays: 0, refundToCustomer: 200, even: false });
  assert.equal(exchangeDifference(1000, 1000).even, true);
});

test("duplicate unit queue guard + qty clamp", () => {
  assert.ok(unitAlreadyQueued([{ unitCodes: ["NFS-001-0007"] }], "nfs-001-0007"));
  assert.ok(!unitAlreadyQueued([{ unitCodes: ["NFS-001-0007"] }], "NFS-001-0008"));
  assert.ok(!unitAlreadyQueued([], null));
  assert.equal(clampReturnQty(5, 2), 2);
  assert.equal(clampReturnQty(0, 2), 0);
  assert.equal(clampReturnQty(-1, 2), 0);
});

test("ReturnPanel is scan-first: bill/unit/barcode, camera, phone, condition", () => {
  const panel = read("../components/ReturnPanel.tsx");
  assert.ok(panel.includes('"/returns/scan"'));
  assert.ok(panel.includes("CameraScannerModal"));
  assert.ok(panel.includes("phoneScanCode"));
  assert.ok(panel.includes("return.conditionGood"));
  assert.ok(panel.includes("return.validityExpired"));
  assert.ok(panel.includes("return.pickBill"));
  assert.ok(panel.includes("unitAlreadyQueued"));
  // Enter in qty/refund adds the return (step-wise keyboard flow).
  assert.ok(panel.includes('e.key === "Enter"'));
});

test("POS routes phone scans to exchange and sends unitCodes/condition", () => {
  const pos = read("../app/(app)/pos/page.tsx");
  assert.ok(pos.includes("exchangePhoneScan"));
  assert.ok(pos.includes("phoneScanCode={exchangePhoneCode}"));
  assert.ok(pos.includes("unitCodes: l.unitCodes"));
  assert.ok(pos.includes("condition: l.condition"));
});

test("exchange scan i18n keys exist in en/ne/es", () => {
  for (const lang of ["en", "ne", "es"]) {
    const s = read(`../lib/locales/${lang}.ts`);
    for (const k of ["return.scanLabel", "return.cameraScan", "return.phoneScanOn", "return.validityExpired", "return.conditionDamaged"]) {
      assert.ok(s.includes(`"${k}"`), `${lang} ${k}`);
    }
  }
});
