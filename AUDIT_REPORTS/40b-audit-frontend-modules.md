# 40b — Audit cluster B: frontend modules / UI

Date: 2026-12-26. Scope: Dashboard, Inventory/Products/Variants UI,
Purchasing/Suppliers, Customers, Sales/Invoices/Returns UI, Orders,
Reports/Analytics/Shifts UI, Settings UI (incl. Nepal payments display),
Team, Branches, Warranty, Login/Onboarding, customer portal `/me`, global
search, sidebar/navigation, i18n parity en/es/ne.
Excluded (cluster C, read-only here): `pos/**`, `codes/**`,
`components/pos/**`, `components/codes/**`, `checkoutMachine.ts`,
`posKeyboard.ts`, `nepalPayments.ts`. Nothing pushed.

Method: full read of every in-scope page; scripted cross-check of every
frontend `api.*` call against backend route mounts; dead-export/import
scan; i18n key/placeholder parity script; a11y spot script (icon buttons,
img alt, div-onClick); responsive review by code (overflow wrappers,
grid breakpoints, bottom nav); frontend tests + `tsc --noEmit` + ESLint +
production build before and after fixes.

**BLOCKED / NOT TESTED (honest):** no browser in this VM — visual layout,
real click-through, focus order in a live DOM, camera scanner, printing
and PWA install are **NOT TESTED**. "Working" below means: code-reviewed,
wired to a real backend endpoint that exists, and covered by
typecheck/build/tests where applicable — not browser-verified.

## Headline results

| Check | Before | After |
|---|---|---|
| Frontend tests (`npm test`) | 151/151 pass | **155/155 pass** (+4 new) |
| `tsc --noEmit` | clean | clean |
| Production build (`next build`) | pass, 24 routes | pass, 24 routes |
| ESLint | 12 problems (7 errors, 5 warnings) | 9 problems (7 errors, 2 warnings; both warnings + 1 error are cluster-C POS) |
| Frontend API calls with no backend route | 0 (143 distinct method+path; hub/sync/integrations are sub-routers) | 0 |
| i18n keys en/es/ne | 1792 / 1792 / 1792, placeholders match | 1797 / 1797 / 1797 (+5 keys ×3), placeholders match |
| Dead UI code | 1 stub (`SidebarNfsQr`, intentional, documented in-file) | same (deletion needs GitHub UI per its own comment) |

Remaining 7 lint errors are all `react-hooks` compiler-style findings
(set-state-in-effect / purity / preserve-manual-memoization) in
branches/orders/settings/IntegrationsTab/UpdateBanner + POS + display —
no verified runtime bug among them; left untouched rather than churned.

## Bugs found and fixed (verified in code)

1. **AuthGate bounced public pages to staff login.** Only `/me/` was
   public, so the landing page `/` (SEO page with Sign in / Get started +
   `HomeAuthRedirect`) and the key-authenticated customer display
   `/display?key=…` on a second device were redirected to `/login` for
   anyone not signed in. Fixed via new `lib/publicPaths.ts` (`/`,
   `/display`, `/me/*`) + tests.
2. **Inventory perm leak (UI):** header buttons were gated by
   `can(me,"inventory")` but every row action (edit, delete, stock
   adjust, labels), the product-name edit button, the stock pill and the
   barcode scanner were not — read-only staff got a full edit UI that
   only failed at the backend 403. All gated now; name/stock render as
   plain text when read-only.
3. **Customers perm leak (UI):** only the NFC-card button was gated;
   Add-customer form, settle-due and clear-due were shown to staff
   without the `customers` perm (backend requires it). Gated now.
4. **Global search offered sections the user cannot open** (Settings /
   Team / Codes / Branches / perm sections for a cashier) and reported
   a failed search as "no match". Shortcuts now filter through the same
   `visibleNavItems()` as the sidebar (extracted to `lib/nav.ts`, single
   source of truth); search error shows a real error. Tested.
5. **Logout left the React Query cache intact** (next user on the device
   could see the previous user's cached shop/customer/sales data) and an
   API failure left the UI signed-in with an unhandled rejection. Now:
   cache cleared, always routes to `/login`.
6. **Missing error states masquerading as empty/zero:** Inventory,
   Customers, Sales list, Sales invoice drawer (spun "Loading…" forever
   on error), Orders board, Purchasing (all 3 tabs + receive dialog),
   Team, Dashboard KPIs, Reports compare. All now show
   `common.loadFailed` + Retry (new i18n keys ×3 languages); Dashboard
   KPIs show "…" while loading instead of fake 0.
7. **Sales returns could not refund to Nepal methods:** refund select
   only had Cash/Card/Due-adjust although the backend accepts all tender
   methods. Added eSewa / FonePay / QR options.
8. **Orders cancel had no confirmation** (one misclick cancels a customer
   order). Added confirm dialog (new i18n key ×3).
9. **Branches flashed "not a hub"** for hub shops while settings were
   still loading; transfer-cancel had no confirm and swallowed errors
   (unhandled rejection, no toast); copy-secret claimed success even
   when clipboard was unavailable/denied; transfer dialog allowed
   qty ≤ 0 / missing destination. All fixed.
10. **Reports tax exports broke when the month input was cleared**
    (links to `gstr1.csv?month=` and a `NaN` tax-summary range). Links
    now disable unless month matches `YYYY-MM`.
11. **Purchasing receive dialog** allowed receiving more than the
    outstanding quantity and submitting all-zero lines; reorder table
    had no horizontal-scroll wrapper (mobile overflow). Fixed
    (`max`, submit disabled when nothing to receive, overflow wrapper).
12. **Onboarding traps:** default currency was INR for a Nepal shop
    (now NPR; backend currency list contains NPR), and the Back button
    on step 2 returned to account creation where re-registering could
    only fail (account already exists). Back removed.
13. **Customer portal `/me`:** balance label used `totalDue > 0`, so a
    customer with more store credit than due saw a positive amount
    labelled "you owe the shop"; network errors showed raw English
    `e.message`. Label now follows the net balance sign; error is
    translated.
14. **Dashboard date locale:** Nepali UI still formatted dates as
    `en-US`. Now `ne-NP`.
15. **Lint warnings:** removed 3 unused imports
    (`settings/page.tsx` ×2, `UpdatesTab.tsx` ×1).

## Per-module tables

Completion % = counted verified features working / counted features
reviewed (code-verified, not browser-verified — see BLOCKED note).

### Dashboard
| Field | Detail |
|---|---|
| Features Reviewed | 9: KPI tiles ×4, 14-day revenue chart + sr table, ring, low-stock list, orders/recent-invoices list, top-due list, SalesCharts, sales CSV export, franchisor redirect |
| Working | 9 (all wired: `/invoices/summary`, `/invoices/analytics`, `/products/low-stock`, `/customers/due-summary`, `/customers/top-due`, `/orders`, `/invoices/export.csv`) |
| Failed | 0 after fix (was: fake 0/empty on load/error, en-US dates in Nepali UI) |
| Missing | — |
| Bugs / Root Cause | No loading/error state destructured from hooks; locale ternary only handled es |
| Files Modified | `app/(app)/dashboard/page.tsx` |
| Fixes | Error banner, "…" KPI while loading, `ne-NP` locale |
| Tests / Results | build+tsc pass; visual NOT TESTED |
| Remaining | Lists still show empty-state while their own query loads |
| Completion | 9/9 = 100% code-verified |

### Inventory / Products / Variants UI
| Field | Detail |
|---|---|
| Features Reviewed | 12: search, add/edit ProductModal, variants editor, bulk import preview/commit, online lookup, scan-to-edit/add, stock adjust, barcode label, ZPL label, delete, low-stock highlight, perm gating |
| Working | 12 (wired: `/products` CRUD, `/products/import`, `/products/barcode/:code`, `/products/lookup`, `/print/label/:id`) |
| Failed | 0 after fix (was: perm leak on row actions/scanner, error shown as empty) |
| Missing | — (variant duplicate rows rely on backend validation) |
| Bugs / Root Cause | `canEdit` applied only to header buttons |
| Files Modified | `app/(app)/inventory/page.tsx` |
| Fixes | Gate row actions/name/stock/scanner; error+retry state |
| Tests / Results | build+tsc pass; scanner/camera NOT TESTED |
| Remaining | Empty state doesn't distinguish "no products" vs "no search results" |
| Completion | 12/12 = 100% code-verified |

### Purchasing / Suppliers
| Field | Detail |
|---|---|
| Features Reviewed | 10: reorder groups, create PO from reorder, manual PO dialog, PO list, mark sent, cancel PO, receive stock, PO PDF, supplier CRUD, tabs keyboard nav |
| Working | 10 (wired: `/purchasing/reorder`, `/purchasing/orders` + status/receive/pdf, `/purchasing/suppliers` CRUD) |
| Failed | 0 after fix (was: no loading/error anywhere, receive over-qty/all-zero, reorder table mobile overflow) |
| Missing | — |
| Bugs / Root Cause | Queries destructured data only |
| Files Modified | `app/(app)/purchasing/page.tsx` |
| Fixes | Loading/error+retry per tab and receive dialog; `max` on receive qty; submit guard; overflow wrapper |
| Tests / Results | build+tsc pass |
| Remaining | Supplier form validation is name-only (email type attr only) |
| Completion | 10/10 = 100% code-verified |

### Customers
| Field | Detail |
|---|---|
| Features Reviewed | 8: search/list, add customer, settle due, clear due, NFC card link/unlink, WhatsApp portal link, loyalty/credit/due columns, perm gating |
| Working | 8 (wired: `/customers` GET/POST, `/:id/settle-due`, `/:id/card`, `/:id/portal-link`) |
| Failed | 0 after fix (was: perm leak on add/settle/clear, error shown as empty) |
| Missing | **Edit customer** — backend `PUT /customers/:id` exists, no UI. **Due-payment history** — `GET /customers/:id/due-payments` exists, no UI. **Top-loyalty** — `GET /customers/top-loyalty` unused |
| Bugs / Root Cause | `canEdit` applied only to card button |
| Files Modified | `app/(app)/customers/page.tsx` |
| Fixes | Gate add form + settle/clear; error+retry |
| Tests / Results | build+tsc pass |
| Remaining | Missing features above; email field has no format validation client-side |
| Completion | 8/11 = 73% |

### Sales / Invoices / Returns UI
| Field | Detail |
|---|---|
| Features Reviewed | 8: invoice search/list, invoice drawer, totals breakdown, receipt print/PDF/USB, share actions, return items + refund method, past returns, password-confirmed return |
| Working | 8 (wired: `/invoices`, `/invoices/:id`, `/returns`, `/returns/by-invoice/:id`, `/print/:id/pdf|usb`) |
| Failed | 0 after fix (was: drawer loading-forever on error, list error as empty, no Nepal refund methods) |
| Missing | — |
| Bugs / Root Cause | Drawer treated `!invoice` as loading; refund select hardcoded Cash/Card |
| Files Modified | `app/(app)/sales/page.tsx` |
| Fixes | Error+retry list & drawer; eSewa/FonePay/QR refund options |
| Tests / Results | build+tsc pass; printing NOT TESTED |
| Remaining | Return qty accepts fractions (fine for weighed goods; backend is the guard) |
| Completion | 8/8 = 100% code-verified |

### Orders
| Field | Detail |
|---|---|
| Features Reviewed | 7: 4-column board, drag-and-drop, move button, cancel, collect dialog (bill/no-bill, cash/card, serials), pickup-code lookup, live refetch |
| Working | 7 (wired: `/orders`, `/:id/status`, `/:id/collect`, `/by-code/:code`) |
| Failed | 0 after fix (was: error shown as empty board, cancel without confirm) |
| Missing | Collect dialog payment methods are Cash/Card only — backend accepts eSewa/FonePay/QR, but showing the static merchant QR there needs a product decision (cluster C owns Nepal QR display) |
| Bugs / Root Cause | No `isError` handling; cancel wired straight to mutation |
| Files Modified | `app/(app)/orders/page.tsx` |
| Fixes | Error+retry; cancel confirmation |
| Tests / Results | build+tsc pass; drag-and-drop NOT TESTED in browser |
| Remaining | Nepal methods in collect dialog (above) |
| Completion | 7/8 = 88% |

### Reports / Analytics / Shifts UI
| Field | Detail |
|---|---|
| Features Reviewed | 8: range switcher, KPI/deltas, revenue chart, category donut, hour heatmap, compare periods, top products, GSTR-1 + tax-summary exports |
| Working | 8 (wired: `/reports/overview`, `/reports/compare`, `/reports/gstr1.csv`, `/reports/tax-summary.csv`) |
| Failed | 0 after fix (was: broken export links on cleared month, compare error silent) |
| Missing | **Shifts UI does not exist** — backend has full `/shifts` API (open/close/movement/current/list) and README advertises "shifts", but there is no page, nav item, hook or i18n string for it in the frontend. Biggest single gap in cluster B |
| Bugs / Root Cause | Month state used unguarded in hrefs |
| Files Modified | `app/(app)/reports/page.tsx` |
| Fixes | Month-format guard disabling export links; compare error state |
| Tests / Results | build+tsc pass; charts NOT TESTED visually |
| Remaining | Build Shifts UI (new page + nav + i18n ×3) or remove README claim — owner decision |
| Completion | 8/9 = 89% (shifts counted as 1 missing feature) |

### Settings UI (incl. Nepal payments display)
| Field | Detail |
|---|---|
| Features Reviewed | 15 tabs: Company, Tax & Loyalty, Receipt/printer, Features (serial), Invoice & signature, Payments (Nepal eSewa/FonePay/QR upload+display, cash drawer, terminal, FX), Online stores, E-mail reports, Branches/sync, Reference Data, Integrations/API keys, VERI*FACTU (region-gated), Password, Staff, Updates |
| Working | 15 (every tab wired to real endpoints; Nepal QR upload/remove via `/settings/payment-qr/:method` with password confirm; loading/error/retry on the page shell is exemplary) |
| Failed | 0 (3 unused-import lint warnings fixed) |
| Missing | — |
| Bugs / Root Cause | VERI*FACTU tab body is hardcoded English (~15 strings; only 2 `t()` calls) — visible only in Spain region config, so es users get English there |
| Files Modified | `app/(app)/settings/page.tsx`, `app/(app)/settings/UpdatesTab.tsx` (unused imports only) |
| Fixes | Lint cleanup |
| Tests / Results | build+tsc pass; QR upload NOT TESTED in browser |
| Remaining | VERI*FACTU i18n; Staff tab duplicates Team page user management (two UIs, both wired — consolidation is a product call) |
| Completion | 15/15 = 100% code-verified (i18n gap noted) |

### Team
| Field | Detail |
|---|---|
| Features Reviewed | 6: member grid, add member, edit member, role select, granular perms + discount cap, disable account, password-confirm on save |
| Working | 6 (wired: `/auth/users` GET/POST/PUT) |
| Failed | 0 after fix (was: error shown as empty team) |
| Missing | Email cannot be changed after creation (no field; backend partial update would accept it) |
| Bugs / Root Cause | No `isError` handling |
| Files Modified | `app/(app)/team/page.tsx` |
| Fixes | Error+retry; empty state suppressed on error |
| Tests / Results | build+tsc pass |
| Remaining | Duplication with Settings → Staff (see Settings) |
| Completion | 6/7 = 86% |

### Branches
| Field | Detail |
|---|---|
| Features Reviewed | 7: hub overview stats, branch cards/sync staleness, stock-across-branches search, add branch + one-time secret, create transfer, cancel transfer, franchisor read-only |
| Working | 7 (wired: `/hub/overview`, `/hub/inventory`, `/hub/branches`, `/hub/transfers` + cancel) |
| Failed | 0 after fix (was: false "not a hub" flash, silent transfer-cancel failure, false copy success, invalid transfer submit) |
| Missing | **Delete branch** — backend `DELETE /hub/branches/:id` exists, no UI |
| Bugs / Root Cause | `enabled` derived from possibly-unloaded settings; fire-and-forget promise |
| Files Modified | `app/(app)/branches/page.tsx` |
| Fixes | Loading gate, cancel confirm+toast, clipboard try/catch, transfer submit guard |
| Tests / Results | build+tsc pass; multi-branch sync NOT TESTED (needs hub+branch setup) |
| Remaining | Delete-branch UI; overview/inventory/transfers still zero/empty while loading |
| Completion | 7/8 = 88% |

### Warranty
| Field | Detail |
|---|---|
| Features Reviewed | 4: serial/IMEI lookup (typed + scanner), status badge, sale/customer detail, log claim + history |
| Working | 4 (wired: `/warranty/:serial`, `/:serial/claim`; 404 vs other errors distinguished) |
| Failed | 0 |
| Missing | Warranty list — backend `GET /warranty` exists, no UI (lookup-only page) |
| Bugs / Root Cause | — |
| Files Modified | none |
| Fixes | — |
| Tests / Results | build+tsc pass; scanner NOT TESTED |
| Remaining | Optional list view |
| Completion | 4/5 = 80% |

### Login / Onboarding
| Field | Detail |
|---|---|
| Features Reviewed | 6: login form+validation, onboarding account step, company step, currency select, GST/loyalty toggles, done step; AuthGate routing |
| Working | 6 (wired: `/auth/login`, `/auth/register`, `/settings` POST, `/settings/currencies`, `/auth/status`, `/auth/me`) |
| Failed | 0 after fix (was: AuthGate bouncing `/` and `/display`, INR default, Back-button re-register trap) |
| Missing | Forgot-password flow (onboarding copy itself says there is none — admin reset via Team) |
| Bugs / Root Cause | Public-path list incomplete; defaults from upstream (India-first) |
| Files Modified | `components/AuthGate.tsx`, `lib/publicPaths.ts` (new), `app/onboarding/page.tsx` |
| Fixes | Public `/` + `/display`; NPR default; Back removed |
| Tests / Results | +1 unit test (public paths); build+tsc pass |
| Remaining | Currency select is empty while currencies load/fail (value still NPR) |
| Completion | 6/6 = 100% code-verified |

### Customer portal `/me`
| Field | Detail |
|---|---|
| Features Reviewed | 5: loyalty points, balance, announcements, receipts list + links, invalid-link state |
| Working | 5 (wired: `/api/public/customer/:token`) |
| Failed | 0 after fix (was: wrong balance label when credit > due, raw English network error) |
| Missing | No language toggle on portal (uses stored/cookie language); shop phone + visits returned by API but not displayed |
| Bugs / Root Cause | Label keyed on `totalDue` instead of net balance |
| Files Modified | `app/me/[token]/page.tsx` |
| Fixes | Net-balance label; translated error |
| Tests / Results | build+tsc pass |
| Remaining | Language toggle for customers |
| Completion | 5/5 = 100% code-verified |

### Global search
| Field | Detail |
|---|---|
| Features Reviewed | 5: Ctrl/Cmd+K open, section shortcuts, grouped entity results (products/customers/invoices/suppliers), keyboard navigation (arrows/PageUp-Down/Enter/Esc, combobox ARIA), debounce |
| Working | 5 (wired: `/search?q=`) |
| Failed | 0 after fix (was: shortcuts to forbidden sections, error shown as no-match) |
| Missing | Selecting an entity lands on the section list, not the entity (product → `/inventory` unfiltered, invoice → `/sales` unopened) — needs query-param support in those pages |
| Bugs / Root Cause | Shortcut list hardcoded without perm filter |
| Files Modified | `components/GlobalSearch.tsx`, `lib/nav.ts` (new) |
| Fixes | Perm-filtered shortcuts via shared `visibleNavItems`; error state |
| Tests / Results | +2 unit tests (nav visibility); build+tsc pass |
| Remaining | Deep-link to entity |
| Completion | 5/6 = 83% |

### Sidebar / navigation
| Field | Detail |
|---|---|
| Features Reviewed | 8: perm/role/hub/serial-filtered nav, mobile drawer (focus in, Esc, visibility-hidden when closed), bottom nav, skip link, Alt+1-9 jumps, `?` shortcut help, user menu, logout, sync/low-stock indicators |
| Working | 8 |
| Failed | 0 after fix (was: logout cache leak + failure handling) |
| Missing | — |
| Bugs / Root Cause | Logout never cleared query cache |
| Files Modified | `components/AppShell.tsx`, `lib/nav.ts` (new, nav defs moved verbatim) |
| Fixes | Cache clear + always redirect; nav logic extracted for reuse |
| Tests / Results | nav unit tests; build+tsc pass; drawer animation/focus NOT TESTED in browser |
| Remaining | Franchisor bottom nav is just "More" (by design: primary items are staff-only) |
| Completion | 8/8 = 100% code-verified |

### i18n parity en/es/ne
| Field | Detail |
|---|---|
| Features Reviewed | 5: key parity, placeholder parity, empty values, used-but-missing keys, identical-to-English strings |
| Working | 5 — 1797/1797/1797 keys, 0 placeholder mismatches, 0 empty, 0 used-but-missing (1540 literal `t()` keys checked) |
| Failed | 0 |
| Missing | VERI*FACTU tab body hardcoded English (Settings, above); landing page `app/page.tsx` hardcoded English (marketing page); a few VariantEditor placeholders ("Red", "Fabric", "Cotton") |
| Bugs / Root Cause | — |
| Files Modified | `lib/locales/en.ts`, `es.ts`, `ne.ts` (+5 keys each) |
| Fixes | New keys translated in all three |
| Tests / Results | +1 unit test locking parity/placeholders |
| Remaining | Identical-to-en strings are cognates/proper nouns (Total, Stock, eSewa, WhatsApp…); es `purchasing.stockCount` "stock {count}" could be "existencias" |
| Completion | 5/5 = 100% for parity; coverage gaps noted |

## Dead / duplicated / disconnected UI code

- `components/SidebarNfsQr.tsx` — dead stub returning `null`, self-documented
  ("delete via GitHub web UI"); not imported anywhere. Left as-is.
- No other dead components: every other component/hook/lib in scope is
  imported (scripted scan; `SalesCharts` is a dynamic import).
- Duplicated: Team page vs Settings → Staff (`UsersPanel`) — two user
  management UIs, both wired. Product decision to consolidate.
- Disconnected backend features (no UI): **Shifts** (whole module),
  customer edit, customer due-payment history, top-loyalty, branch
  delete, warranty list, `GET /settings/currencies` is used,
  `GET /masters/tax-codes/search` unused by frontend.
- No placeholder buttons: zero `onClick={() => {}}`, zero `href="#"`
  (except the intentional non-admin shop-name link in AppShell), zero
  TODO/FIXME in scope.

## Keyboard / focus / responsive (code review)

- Strong: roving navigation on tables/tabs/board, focus traps with
  restore in Modal/drawers/GlobalSearch, skip link, aria-current,
  aria-pressed toggles, combobox pattern in GlobalSearch, sr-only data
  table for the dashboard chart, heatmap cell titles + sr text.
- A11y script: 0 icon-only buttons without aria-label/title, 0 `<img>`
  without alt, 1 div-onClick (mobile drawer backdrop, aria-hidden —
  acceptable).
- Responsive: all data tables now sit in `overflow-x-auto` wrappers
  (purchasing reorder fixed); orders board snap-scrolls on mobile and
  grids at xl; bottom nav ≥56px targets with safe-area padding; sidebar
  drawer `visibility:hidden` when closed so it leaves the tab order.
- NOT TESTED: actual rendering at any viewport (no browser in VM).

## Files changed by cluster B (this audit)

Modified: `app/(app)/branches/page.tsx`, `customers/page.tsx`,
`dashboard/page.tsx`, `inventory/page.tsx`, `orders/page.tsx`,
`purchasing/page.tsx`, `reports/page.tsx`, `sales/page.tsx`,
`settings/page.tsx`, `settings/UpdatesTab.tsx`, `team/page.tsx`,
`app/me/[token]/page.tsx`, `app/onboarding/page.tsx`,
`components/AppShell.tsx`, `components/AuthGate.tsx`,
`components/GlobalSearch.tsx`, `lib/locales/{en,es,ne}.ts`.
New: `lib/nav.ts`, `lib/publicPaths.ts`,
`test/frontend-modules.test.ts`, this report.
No cluster-C files touched. Nothing pushed.

## Unresolved / owner decisions

1. **Shifts UI** — build it (page+nav+i18n) or drop the README claim.
2. Customer edit + due-history UI; branch delete UI; warranty list.
3. Orders collect dialog: add eSewa/FonePay/QR (needs QR display decision).
4. Global search deep-linking to the selected entity.
5. Team vs Settings→Staff consolidation; VERI*FACTU + landing i18n.
6. 7 remaining `react-hooks` lint errors (compiler style, no verified bug).
7. Browser/visual/hardware verification of everything above — BLOCKED in VM.
