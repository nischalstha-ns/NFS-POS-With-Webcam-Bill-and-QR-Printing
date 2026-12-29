// Checkout reliability + duplicate-text regressions (BUG-001..020, frontend
// half): single visible copy of keyboard hint / payment method / branding,
// off-canvas drawers out of the accessibility tree, empty-cart finalize
// disabled with reason, checkoutKey persisted in the cart draft (offline /
// lost-response duplicate guard), restored-cart revalidation.
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseCartDraft, revalidateCart, serializeCartDraft } from "../lib/cartDraft.ts";
import { settleBill } from "../lib/settle.ts";
import type { CartItem, Product } from "../lib/types.ts";

const here = dirname(fileURLToPath(import.meta.url));
const read = (rel: string) => readFileSync(join(here, "..", rel), "utf8");
const posPage = read("app/(app)/pos/page.tsx");
const count = (hay: string, needle: string) => hay.split(needle).length - 1;

test("BUG-005 keyboard hint renders once on the POS page", () => {
  assert.equal(count(posPage, 't("pos.keyboardHint")'), 1);
});

test("BUG-001/002 last-scanned banner is the single aria-live copy", () => {
  assert.equal(count(posPage, 't("pos.lastScanned")'), 1);
  // Scan errors announce via that banner only — no duplicate toast.
  assert.ok(!posPage.includes('show(msg, "error")'), "scan/review errors must not toast on top of the banner");
  assert.ok(!posPage.includes('show(t("pos.cartEmpty"), "info")'), "empty hint must not toast on top of the banner");
});

test("BUG-006 selected payment method is not repeated in badge + footer", () => {
  assert.ok(!posPage.includes("badge={<span className=\"rounded-full bg-brand-soft px-2 py-0.5 text-[11px] font-medium text-brand\">{paymentMethod"));
  assert.ok(!posPage.includes('itemsCount", { count: cart.reduce((n, i) => n + i.quantity, 0) })} · {paymentMethod'));
});

test("BUG-003/004 off-canvas drawers are visibility-hidden below lg", () => {
  const sidebar = read("components/pos/CheckoutSidebar.tsx");
  assert.ok(sidebar.includes('"invisible translate-x-full lg:visible"'));
  const shell = read("components/AppShell.tsx");
  assert.ok(shell.includes('"invisible -translate-x-full lg:visible"'));
  // Branding: shop name in mobile header + sidebar only (desktop topbar
  // no longer repeats it next to the sidebar copy).
  assert.equal(count(shell, 'shop?.shopName || "NFS-POS"'), 2);
});

test("BUG-020 empty bill disables finalize with a visible reason", () => {
  assert.ok(posPage.includes("disabled={isCheckingOut || !canFinalize}"));
  assert.ok(posPage.includes('{!canFinalize && ('));
});

test("BUG-007 finalize has a synchronous in-flight guard", () => {
  assert.ok(posPage.includes("checkoutInFlightRef.current = true"));
  assert.ok(posPage.includes("checkoutInFlightRef.current = false"));
});

test("BUG-012 checkoutKey + fingerprint survive a draft round-trip", () => {
  const raw = serializeCartDraft({
    cart: [{ product: { id: 1, name: "Kurta", sellingPrice: 1000, stock: 5 } as Product, quantity: 1 }],
    checkoutKey: "pos-abc123456",
    checkoutFingerprint: "fp-1",
    buyerPan: "123456789",
    buyerAddress: "Tokha",
  });
  const draft = parseCartDraft(raw);
  assert.equal(draft?.checkoutKey, "pos-abc123456");
  assert.equal(draft?.checkoutFingerprint, "fp-1");
  assert.equal(draft?.buyerPan, "123456789");
  assert.equal(draft?.buyerAddress, "Tokha");
  // Older drafts without the fields still parse (null key).
  const legacy = parseCartDraft(
    JSON.stringify({ version: 1, savedAt: Date.now(), cart: [] })
  );
  assert.equal(legacy?.checkoutKey, null);
});

const prod = (over: Partial<Product>): Product =>
  ({ id: 1, name: "Kurta", sellingPrice: 1000, stock: 5, variants: [], ...over }) as Product;

test("BUG-013 restored cart revalidates price, stock, variant, deletion", () => {
  const cart: CartItem[] = [
    { product: prod({}), quantity: 3 },
    { product: prod({ id: 2, name: "Gone", sellingPrice: 500, stock: 2 }), quantity: 1 },
    { product: prod({ id: 3, name: "Unknown lookup", sellingPrice: 700, stock: 2 }), quantity: 1 },
  ];
  const fresh = new Map<number, Product | null>([
    [1, prod({ sellingPrice: 1200, stock: 2 })],
    [2, null],
    // id 3 absent = lookup failed, keep snapshot
  ]);
  const r = revalidateCart(cart, fresh);
  assert.equal(r.changed, true);
  assert.equal(r.removed, 1);
  assert.equal(r.clamped, 1);
  assert.equal(r.cart.length, 2);
  assert.equal(r.cart[0].quantity, 2, "clamped to fresh stock");
  assert.equal(r.cart[0].product.sellingPrice, 1200, "fresh price");
  assert.equal(r.cart[1].product.id, 3, "lookup failure keeps the line");

  // Negative-stock shops are not clamped.
  const neg = revalidateCart(cart, fresh, { allowNegativeStock: true });
  assert.equal(neg.cart[0].quantity, 3);

  // Variant deleted / product gained variants -> line dropped, not billed stale.
  const variantCart: CartItem[] = [
    {
      product: prod({ variants: [{ id: 9, stock: 4 } as never] }),
      variant: { id: 9, stock: 4 } as never,
      quantity: 1,
    },
    { product: prod({ id: 4, name: "Now variant" }), quantity: 1 },
  ];
  const vr = revalidateCart(
    variantCart,
    new Map<number, Product | null>([
      [1, prod({ variants: [] })],
      [4, prod({ id: 4, variants: [{ id: 10, stock: 3 } as never] })],
    ])
  );
  assert.equal(vr.cart.length, 0);
  assert.equal(vr.removed, 2);
});

test("BUG-009/010 settle mirror: change only from cash, split mismatch flagged", () => {
  const base = {
    saleTotal: 1000, returnTotal: 0, creditAvail: 0, useCredit: false,
    dueToClear: 0, paymentMethod: "SPLIT", amountPaid: "",
  };
  const exact = settleBill({ ...base, payments: [{ method: "ESEWA", amount: 600 }, { method: "CASH", amount: 400 }] });
  assert.deepEqual([exact.splitValid, exact.changeDue, exact.shortNow], [true, 0, 0]);
  const over = settleBill({ ...base, payments: [{ method: "ESEWA", amount: 600 }, { method: "CASH", amount: 500 }] });
  assert.deepEqual([over.splitValid, over.changeDue], [true, 100]);
  const nonCashOver = settleBill({ ...base, payments: [{ method: "ESEWA", amount: 1001 }] });
  assert.equal(nonCashOver.splitValid, false);
  assert.equal(nonCashOver.changeDue, 0, "non-cash excess never surfaces as change");
  const short = settleBill({ ...base, payments: [{ method: "CASH", amount: 400 }] });
  assert.equal(short.shortNow, 600);
});

test("BUG-019 Nepal QR panel states manual confirmation, no gateway claim", () => {
  const panel = read("components/pos/NepalQrPanel.tsx");
  assert.ok(panel.includes("confirms receipt manually"));
  assert.ok(!/gateway (verified|confirmed)|payment verified/i.test(panel));
});
