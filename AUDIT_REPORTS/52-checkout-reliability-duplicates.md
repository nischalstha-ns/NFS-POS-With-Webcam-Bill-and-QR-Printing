# 52 — Checkout reliability + duplicate extracted text (BUG-001..020)

Area 1 of the 2026-12-29 parallel audit. NOT pushed. Locale files untouched
(one new key listed below for the integrator). `00-CHECKLIST.md` untouched.

BUG numbering follows the task order: 001 last-scanned repeated, 002 product
info repeated, 003 summary repeated, 004 branding repeated, 005 keyboard
instructions repeated, 006 "Cash" twice, 007 duplicate sales, 008 overselling
variant stock concurrently, 009 payment calc/change, 010 split mismatch,
011 sale+stock atomicity, 012 offline duplicate, 013 cart refresh restore +
revalidate, 014 invalid qty, 015 invalid/excessive discounts + permission,
016 variant stock deduction, 017 duplicate invoice numbers, 018 return
calc/duplicate refund, 019 gateway status honesty, 020 empty-cart checkout.

## Duplicate text (001–006)

Root causes were of three kinds: genuinely duplicated visible copy,
toast + banner announcing the same event (two aria-live regions), and
responsive/off-canvas copies that are translated off-screen but still in
the accessibility/extraction tree.

| BUG | Status | Evidence / fix |
|---|---|---|
| 001 last scanned repeated | FIXED NOW | Only one visible banner existed, but scan errors also fired a toast (`show(msg,"error")` in `handleScan` + mobile-scanner unknown-code) on top of the aria-live banner. Toasts removed; banner is the single aria-live copy. Same for empty-cart hint toast and review-error toast (overlay `role="alert"` already shows it). |
| 002 product info repeated | ALREADY DONE (by design) + 001 fix | Product name/price legitimately appears in last-scanned banner, cart row and search suggestions — different regions, not duplicates. No second banner/toast copy remains. |
| 003 summary repeated | FIXED NOW | Mobile checkout bar total is a responsive copy (`lg:hidden`, kept — it is the only total on phones), but the closed checkout drawer was merely `translate-x-full`: still focusable/extractable below lg. `CheckoutSidebar` now `invisible … lg:visible` when the drawer is closed. Footer method repeat removed (see 006). Collapsed-rail total only renders when collapsed. PaymentStep/PaymentReview totals are modal overlays (`aria-modal`), not simultaneous copies. |
| 004 branding repeated | FIXED NOW | Shop name rendered 3× in AppShell DOM; on desktop sidebar + topbar were both visible. Topbar now shows a Settings icon link (`aria-label` = existing `nav.settings`), name remains in mobile header + sidebar. Closed mobile sidebar also `invisible … lg:visible` (was extractable off-canvas, duplicating nav + branding). Overlay shop-name headers (PaymentStep/Review) kept: modal, customer-facing. |
| 005 keyboard instructions repeated | FIXED NOW | `pos.keyboardHint` rendered under search AND in the empty-cart state — both visible on an empty cart. Empty-state copy removed; exactly one render (regression-tested). |
| 006 Cash twice | FIXED NOW | Selected method appeared 3×: payment-section badge, selected method button, footer "items · Cash" line. Badge and footer repeat removed; the selected button (aria-pressed) is the single copy. Split rows still label each tender field (form labels, not duplicates). |

## Checkout reliability (007–020)

New tests: `backend/test/checkout-reliability.test.js` (real server, SQLite)
and `frontend/test/checkout-reliability.test.ts`.

| BUG | Status | Evidence |
|---|---|---|
| 007 duplicate sales (Enter/click) | ALREADY DONE + hardened | checkoutMachine CONFIRM submits once (no key-repeat), review button disabled while processing, server checkoutKey dedupe with same-bill assertion (409 on key reuse for a different bill). Added a synchronous in-flight ref guard in `finalizeSale` (React state alone is async). Test: 5 parallel submits, one key → 1 invoice, stock deducted once, same id returned. |
| 008 oversell variant stock concurrently | ALREADY DONE, now proven | Stock check + decrement inside the checkout `$transaction`; duplicate lines aggregated per product/variant before checking. Test: 2 parallel sales of the last variant unit → one 201, one 409; 3+3 lines against stock 5 → 409. |
| 009 payment calc / change | ALREADY DONE, now proven | Server `allocateTender` + frontend `settleBill` mirror. Tests: cash 1500 on 1000 → change 500, amountPaid capped 1000; settle mirror cases. |
| 010 split mismatch | ALREADY DONE, now proven | Non-cash overpay → 400; short split without customer → 400 (cannot silently become due); split-on-refund → 400 (existing); frontend `splitValid` blocks Step 3→4 and never surfaces non-cash excess as change. Short split WITH customer becomes due by design (existing test). |
| 011 sale+stock atomicity | ALREADY DONE, now proven | Whole checkout (invoice, payments, returns, stock, balances, bill number) in one `$transaction`. Test: sale + over-quantity return line → 409, no invoice, stock unchanged. |
| 012 offline duplicate | FIXED NOW | Honest local-first: no offline sale queue exists (backend is local; a dead backend cannot bill). Gap found: the checkoutKey was memory-only — refresh/lost response after a successful-but-unseen submit minted a fresh key and could double-bill. Key + fingerprint now persist in the cart draft (saved even during PAYMENT_PROCESSING) and restore on load, so the retry dedupes server-side. Editing the bill still mints a fresh key (fingerprint mismatch). |
| 013 cart refresh restore + revalidate | FIXED NOW | Draft restore existed (24h TTL) but snapshots were never revalidated, and `buyerPan`/`buyerAddress` were dropped by `parseCartDraft`. Now: parse carries buyer fields; on restore each product is re-fetched (`pos-search?q=<id>`) and `revalidateCart` (pure, tested) refreshes price/name/stock, clamps qty to stock (unless negative stock allowed), drops deleted product/variant and lines whose product gained variants; lookup failure keeps the snapshot (server remains authoritative). Applied only if the cashier has not already edited the restored cart; toast when changed. |
| 014 invalid qty | ALREADY DONE, now proven | `qtySchema`: positive, ≤1,000,000, ≤3 decimals. Tests: 0, −1, 1.2345, "2", null, 1000001 → 400; fractional 0.5 sells. Frontend qty caps at stock with a message. |
| 015 invalid/excessive discounts + permission | FIXED NOW (excessive %) + ALREADY DONE (permission) | Percent >100 was silently capped server-side. Now checkout schema rejects cart/item percent >100 (400); frontend cart-discount input clamps 0–100 / ≥0. Amount discounts cap at subtotal (total never negative, tested). Permission: `discount` right + per-cashier `maxDiscountPercent` cap including item discounts (existing tests, re-run green). |
| 016 variant stock deduction | ALREADY DONE, now proven | Test: variant sale decrements that variant + product stock once, sibling variant untouched; returns restock the variant (existing variants suite). |
| 017 duplicate invoice numbers | ALREADY DONE, now proven | PAN/FY sequence allocated atomically from BillCounter in-tx; legacy INV- count+1 with unique constraint + P2002 retry. Test: 8 parallel distinct sales → 8 unique numbers. |
| 018 return calc / duplicate refund | ALREADY DONE, now proven | Refund prorates the discounted line total (2×1000 −10% → 900/unit, tested); returnable = sold − already-returned inside the tx. Tests: third return of a 2-unit line → 409; 2 parallel returns of one unit → one 201, one 409, restocked once. |
| 019 gateway status honesty | ALREADY DONE, now proven | Static merchant QR, cashier confirms manually (NepalQrPanel copy + comment; no "verified" claim anywhere). Disabled Nepal method recorded via API → 400; enabled eSewa records tender with no fabricated gateway fields (tested). |
| 020 empty-cart checkout | FIXED NOW | Footer Continue was enabled on an empty bill (only showed a hint on click). Now disabled when nothing is billable (no cart, no returns, no due) with the reason beside it (`pos.cartEmpty`, existing key). Enter on empty cart still shows the single aria-live hint, never payment. Server already rejected empty bills (400, tested). |

ROADMAP (not done, by design): true offline sale queueing with later sync
(would need conflict rules for stock/bill numbers — current local-backend
model makes the persisted checkoutKey the honest guard); dynamic
eSewa/FonePay gateway confirmation (needs merchant API credentials);
real-device visual/scanner check of the deduped POS (owner hardware).

## Files changed

- `frontend/app/(app)/pos/page.tsx` — duplicate toasts/hint/badge/footer
  removed; empty-bill finalize disabled + reason; discount clamp;
  synchronous in-flight guard; checkoutKey persisted/restored via draft;
  restored-cart revalidation.
- `frontend/lib/cartDraft.ts` — `checkoutKey`/`checkoutFingerprint` fields,
  buyer PAN/address parse fix, pure `revalidateCart`.
- `frontend/components/pos/CheckoutSidebar.tsx` — closed drawer
  `invisible` below lg.
- `frontend/components/AppShell.tsx` — closed mobile sidebar `invisible`
  below lg; desktop topbar shop-name duplicate removed (Settings icon).
- `backend/src/lib/checkout.js` — percent discount >100 rejected (cart + item).
- `backend/test/checkout-reliability.test.js` — new.
- `frontend/test/checkout-reliability.test.ts` — new.
- `AUDIT_REPORTS/52-checkout-reliability-duplicates.md` — this report.
- `backend/node_modules/@prisma/client` regenerated (`prisma generate`) —
  the tree's schema/migration for `lowStockThreshold` (concurrent area)
  had landed without regenerating the client, so every product create
  500'd with "Unknown argument `lowStockThreshold`". Build artifact only,
  no source change; integrator may regenerate again after all areas land.

## Needed i18n keys (integrator adds en/es/ne)

- `pos.draftRevalidated` — en: "Cart updated to current price and stock"
  (code uses `tx()` fallback, so the tree compiles and shows English
  until the key lands in all three locales).

## Test results

- Backend new: `checkout-reliability.test.js` PASS (concurrent duplicate
  submits, variant oversell race, change, split mismatch, atomic rollback,
  invalid qty, excessive discount, 8-way invoice-number uniqueness,
  return proration + duplicate/concurrent refund, disabled/enabled eSewa,
  empty bill).
- Backend relevant suites: pos-checkout + nepal-payments + variants +
  exchange + settlement — 13/13 PASS.
- Frontend: full suite 264/264 PASS (incl. 10 new checkout-reliability
  tests); `tsc --noEmit` clean.
- NOT TESTED: real browser/scanner/printer visual check (owner device);
  full backend suite (concurrent areas mid-edit — relevant suites above
  are green; integrator should run the full suite once all areas land).
