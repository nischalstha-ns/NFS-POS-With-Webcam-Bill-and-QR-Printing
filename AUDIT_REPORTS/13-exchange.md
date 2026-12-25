# Phase 3 · Point 13: Exchange highlighted in POS checkout sidebar

### Point 13: Exchange feature focused in checkout sidebar

- **Review:** Checkout returns engine (`lib/checkout.js` collectReturns/netOfSale/allocateTender, password step-up, refund modes), POS sidebar ReturnPanel card, settle preview (`lib/settle.ts`).
- **Current Status:** Done. The exchange engine already existed upstream (returns netted on the same bill); it was buried as a plain "Return / Exchange" card with no live difference readout. It is now a highlighted, first-class checkout flow.
- **Issues Found:**
  1. (Medium, fixed) Exchange was visually indistinguishable from other sidebar cards and gave no live "pay extra / refund / even" difference while building the bill — cashier had to mental-math the settlement.
  2. (Low, verified) Settlement paths (even, pay-more, cash refund, store credit, due) had no dedicated exchange test coverage.
- **Root Cause:** Upstream treated returns as an add-on; fancy-store exchange (size/color swap) is a daily flow for this shop.
- **Corrections Applied:**
  - POS sidebar: exchange card now accent-bordered with icon + plain-language hint ("Add the returned item here and the new item to the cart — the difference is settled on this bill"); live summary when returns + cart coexist: new-items total, then **Customer pays extra** / **Refund to customer** / **Even exchange — nothing to pay**, computed from the same quote/return totals the server settles.
  - Existing safety kept: returns require the `returns` permission + password re-confirm; refund capped at originally charged; store credit requires a customer; short payment becomes due only with a customer.
  - Locale keys `pos.exchange*` in en/es/ne.
- **Files Modified:** `frontend/app/(app)/pos/page.tsx`, locales (3), `backend/test/exchange.test.js` (new).
- **Testing:** New backend HTTP test covering the full chain on real bills: even exchange (0 paid/refund/due), pay-more (500), cash refund (900), store credit (600 balance), due (500 outstanding), and stock returning to shelf.
- **Test Results:** Pass — `node --test test/exchange.test.js` 1/1; frontend typecheck clean. Visual prominence on device NOT TESTED — owner: open POS, confirm exchange card stands out and difference line updates live.
- **Remaining Issues:** Exchange still needs the original invoice lookup (by design — prevents refund fraud); no-receipt exchange with manager override is not implemented.
- **Final Assessment:** Complete. Exchange is focused in the checkout sidebar with live difference math, backed by tested settlement paths.
