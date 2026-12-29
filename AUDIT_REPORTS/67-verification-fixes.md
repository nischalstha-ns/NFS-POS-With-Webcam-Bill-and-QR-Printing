# 67 — Verification fixes: High + Medium (2026-12-29)

Owner approved fixing High+Medium problems from report 66. Recheck before
push per standing instruction; parent pushes.

## HIGH — silent truncation (66 #1) FIXED
- Pagination contract `backend/src/lib/pagination.js`: `?page=N` →
  `{items,total,page,limit,hasMore,totalPages}`; legacy bare-array callers
  get `X-Total-Count`/`X-Truncated` headers, cap never silent.
- Products: server `q` (name/barcode/category/NFS/SKU/variant size/color),
  category/inStock/lowStock (filtered before paging), `ids` order-preserved,
  sort; `/products/categories` for page-independent chips.
- Customers + Udharo + Dena Baki: server search/sort/pagination; udharo/dena
  totals are SQL aggregates over all debtors, not page sums; overdue/credit
  report 1000-cap removed (chunked).
- Frontend: POS grid debounced server search + "Showing X of Y" + Load more,
  scanner exact lookup/keyboard preserved; Inventory/Customers/Udharo/
  purchasing server search + Showing/Load more; POS customer search paged;
  held-cart resume by ids. i18n pagination keys en/es/ne.
- Test: seed 2105 products/505 customers/250 debtors/255 dena — last item
  reachable, totals correct. `backend/test/pagination.test.js` 2/2.
- Residual caps outside item: face-descriptors take:2000, low-stock/damaged/
  reorder/stock-count lists; legacy non-page udharo returns all rows.

## MEDIUM
- #2 Unshifted cash: day-end `cashLedger` counts every drawer movement once
  from source rows (sales, udharo collected, refunds/returns, dena payouts,
  drawer expenses, supplier cash, manual), no double-count of auto
  movements; expectedCash always numeric, unshifted included with plain
  day-end UI note en/ne/es; shift close variance matches drawer.
- #3 Lint: vendored `public/models/face-api.min.js` excluded; real
  13 errors + 8 warnings fixed behavior-preserving. **Lint PASS 0/0.**
- #4 Audit gaps: NFC card link/unlink (no UID), terminal charge/cancel,
  update apply, invoice share-link mint, failed password step-ups
  (wrong-password/throttled; missing password not audited).
- #5 Session: plain-HTTP non-localhost 12h JWT+cookie; HTTPS/localhost 30d
  (shop till uninterrupted); login plain-HTTP warning en/ne/es; scanner
  token sessionStorage with legacy migration.
- #6 export.csv streams 500-row cursor batches, drain/disconnect handling,
  invalid dates 400, audit final count.
- #7 Dashboard DB aggregates; trend 14 bounded day aggregates; top-items/
  payment-mix bounded 90 days.
- #8 Bundle lazy-load: ne/es locale chunks only when selected (en initial
  default/fallback), zxing only when camera opens, face engine on open.
  Measured: total emitted JS 3,305,907→3,341,959 B (gzip 936,874→950,487,
  lazy chunks still emitted + concurrent code); **initial POS load
  ≈205 KiB gzip less** (locales ~84 + zxing ~121), other pages ~84 KiB
  gzip less; Nepali chunk 44.5 KiB gzip fetched once when selected.
  Short of 240 KB target because en stays initial to avoid flash/block.

## LOWS done
- Dena payout over-cap plain message + paid/requested/capped fields + UI toast.
- Supplier cash payment drawer movement (shift OUT / ledger unshifted),
  day-end cash-out.

## Recheck evidence (full, sequential)
- Backend **236/237** — only pre-existing VM fake-IP `desktop.process`
  (198.19.0.2) failure.
- Frontend **316/316**, lint PASS, `tsc --noEmit` clean, production build
  PASS 29 routes, i18n parity tests pass.
- New tests: pagination backend 2/2, medium-backend-66 1/1 (exact drawer
  story variance 0, audit actions, session TTLs, export 605 rows),
  frontend pagination guards.
- NOT TESTED: shop-device visual, real camera/face/language-switch flash,
  Docker/Caddy HTTPS cookie, printer/scanner hardware.
