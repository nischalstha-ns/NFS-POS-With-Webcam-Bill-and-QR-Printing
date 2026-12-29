# 48 — Full feature analysis: missing vs unnecessary (2026-12-29)

Owner ask (Nepali): "Kai kai feature ma xaina hola, sab analysis gara ta,
nachahine kura ke ke xa hera ta" — some features may be missing; analyze
everything; see what unnecessary things exist. Analysis only — nothing
removed in this pass. Based on code inspection of the current tree
(post reports 42–47) + audit 40/41 module verdicts.

Shop profile judged against: **Nischal Fancy Store** — single fancy/clothes
shop, Nepal, offline-first, operator may be low-literacy, items often have
no manufacturer barcode, size/color variants, exchange-heavy, udharo trust
credit, festival-season sales.

## 1. Complete feature inventory by section

Legend: ✅ works (code+tests) · 🟡 half-built · ❌ broken/dead · 🔒 hidden
until enabled.

| Section | What exists | State |
|---|---|---|
| Dashboard (`app/(app)/dashboard`) | Sales summary, charts, low-stock, quick links | ✅ |
| POS (`app/(app)/pos`, 1881 lines) | Scan/search/camera, variants, step-wise Enter, Nepal payments Cash/Card/eSewa/FonePay/QR/Split (F2–F6), exchange/return in checkout, customer due/credit on bill, cart draft 24h, customer display, signature pad, terminal charge widget, three-column resizable sidebar, Easy Mode | ✅ (terminal widget 🟡 — no live terminal verified) |
| Inventory | Products/variants, bulk add grid + size×color matrix + paste/CSV, bulk edit, low-stock filter, photo take/select, supplier MRU, auto-save drafts, Easy Mode cards | ✅ |
| Codes (admin) | NFS-001 permanent codes, QR/barcode engine, 7 tabs, Print Center, queue, history, templates, calibration | ✅ (printer hw NOT TESTED) |
| Sales | Invoice list/detail, returns, Nepal refund methods, PDF/print, share actions | ✅ |
| Customers | List, dues (udhaar) + due payments, store credit, loyalty page link + WhatsApp share link (`routes/customers.js:103`), settle-due modal | 🟡 no edit/history UI (audit 41: 73%) |
| Purchasing | Suppliers, purchase orders, receive stock | ✅ but no supplier payment-due tracking (see §2) |
| Orders | Online/order intake, collect payment | 🟡 collect Cash/Card only (no eSewa/FonePay/QR), 88% |
| Branches 🔒 | Hub/branch sync, transfers, franchisor read-only role (`syncRole`, `routes/hub.js`) | 🟡 hidden unless hub; irrelevant single shop |
| Reports | Sales/stock analytics, charts, exports, email reports | ✅ 89% |
| Team (admin) | Staff users/roles/permissions | 🟡 duplicates Settings→Staff/UsersPanel |
| Warranty 🔒 | Serial-unit warranty lookup (`serialOnly` nav) | 🟡 hidden unless serialTracking on; electronics feature |
| Settings (admin, 12 tabs) | Shop, Invoice, Payments (Nepal QR), Backend connection (Local/Supabase/Firebase/Custom + test), Integrations, Online, Sync, Email, Reference data (tax/PIN/IFSC masters), Features toggles, Updates, Verifactu | ✅ core; several tabs bloat (§3) |
| Shifts | Open/close shift, cash movements, expected-cash (`routes/shifts.js`) | 🟡 **API only, no UI** — biggest half-built item |
| Integrations | WooCommerce, Shopify sync (`routes/integrations.js`), external API + API keys/MCP-style access (`routes/external.js`, `apiKeys.js`), announcements | 🟡 never live-verified; unused by shop |
| Verifactu/AEAT | Spain tax-invoice compliance (`routes/verifactu.js`, VerifactuTab) | ❌ dead weight for Nepal — upstream NodeDR heritage |
| PWA | Installable, offline shell, `/api` network-only, status dot | ✅ |
| Print-bridge | Host bridge 127.0.0.1:1995, CUPS/Windows spooler | 🟡 standalone works; Docker wiring missing (audit 41) |
| Updater | In-app update check + updater container | 🟡 image mismatch — update fails at pull (audit 41) |
| Launchers | `start.sh`/`NFS-POS.bat`/quickstart auto-Docker, visible `data/`, volume migration | ✅ Linux; 🟡 Windows/macOS NOT TESTED; Win7 impossible |
| Packaging | CasaOS app, deb, tray, windows-store (`packaging/`, `casaos/`) | 🟡/❌ unmaintained for his use; deb/CasaOS point at upstream images |
| Locales | en / es / ne full parity (~1936 keys) | ✅ ne+en used; es = upstream heritage |
| Reference masters | TaxCode, PinCode, IfscCode models | ❌ Indian banking/postal data — useless in Nepal |
| Serial units | SerialUnit/SerialEvent tracking | 🔒 electronics; off by default, fine |

## 2. Missing for Nischal Fancy Store (verified absent in code)

Already exists, do NOT rebuild: customer udharo dues + part-payments +
store credit; exchange/return; low-stock; WhatsApp loyalty/receipt link;
MRP labels via Codes; supplier name/MRU; purchasing; Nepal payments.

### Must-have (daily shop pain)
1. **Day-end / daily cash closing UI** — shifts API exists, no screen.
   Owner needs: today's cash counted vs expected, eSewa/FonePay totals,
   difference note. Effort: M (API ready). Benefit: very high.
2. **Expense entry** (rent, tea, transport, packaging) — grep: zero.
   Without it profit report lies. Simple list + categories + daily total
   in day-end. Effort: S–M. Benefit: high.
3. **Supplier payment due (payable) book** — purchasing records orders,
   not "kati tirna baki". Mirror of customer udharo for suppliers.
   Effort: M. Benefit: high.
4. **Udharo book view** — dues exist per customer but no single book page:
   who owes how much, oldest first, photo, one-tap WhatsApp/Viber
   reminder with amount. Effort: S–M (data exists). Benefit: high.
5. **Customer edit + purchase history UI** — audit 41 gap; needed to fix
   wrong phone / see what a regular bought. Effort: S. Benefit: medium-high.
6. **Dead-stock report** — not sold 60/90 days → discount/clearance list.
   Clothes money rots on shelf. Effort: S (query + report page).
7. **Exchange validity setting** — "7 din bhitra matra exchange" rule +
   receipt print line; currently unlimited, operator decides manually.
   Effort: S.

### Nice-to-have
8. **Alteration/tailoring note + measurement card** per customer/order
   (blouse/suit stitching is fancy-store income). Effort: M.
9. **Layaway / advance booking** — advance paid, item held, pay rest,
   collect. Partially fakeable via due, needs held-stock state. Effort: M.
10. **Festival bundles/combo price** (Dashain set) + seasonal collection
    tag. Effort: M.
11. **Nepal VAT/PAN bill format check** — PAN field exists in receipt code;
    verify IRD-style tax invoice layout + VAT 13% inclusive/exclusive
    toggle matches his registration. Effort: S (verify + tweak).
12. **Staff attendance + sales commission** — only if staff paid that way.
    Effort: M.
13. **SMS/Viber receipt** — WhatsApp link exists; Viber is bigger in Nepal.
    Effort: S (share link) / M (gateway).
14. **Nepali voice entry + photo search** for low-literacy operator.
    Effort: L. Roadmap.
15. **Size sell-through reorder suggestion** (which sizes/colors move).
    Effort: M.

## 3. Unnecessary / bloat for one fancy shop

Principle: **hide behind Advanced/Features toggle first** (reversible, zero
data risk); delete only dead upstream heritage. Removal risk noted.

| # | Item | Verdict | Risk |
|---|---|---|---|
| 1 | Verifactu/AEAT (Spain tax) tab+route+model | Hide now, remove later | Low — no Nepal data; AGPL notices stay |
| 2 | Reference masters: IFSC/PIN/tax codes (India) | Hide/remove | Low |
| 3 | Branches/hub/franchisor sync | Keep hidden (already hubOnly); never enable | Removing = high (sync code woven in) |
| 4 | WooCommerce/Shopify integrations | Hide behind Advanced | Low; he has WordPress store — keep code, hide UI |
| 5 | External API keys / MCP access | Hide behind Advanced | Low; security surface if exposed |
| 6 | Warranty + serial tracking | Keep off (already feature-gated) | Low |
| 7 | Orders section | Keep but simplify, or hide if unused | Medium — may serve online orders later |
| 8 | Team page duplicating Settings→Staff | Merge into Settings, drop nav item | Low |
| 9 | CasaOS + deb + tray + windows-store packaging | Stop maintaining; mark unsupported | Low (docs only) |
| 10 | Spanish (es) locale | Keep files, hide from language picker | Removing breaks parity tests; hiding = zero risk |
| 11 | Terminal charge widget in POS | Hide until a real terminal exists | Low |
| 12 | Signature pad | Keep (due/credit acknowledgement) or hide in Easy Mode | Low |
| 13 | Announcements, email reports tabs | Hide behind Advanced | Low |
| 14 | Backend Supabase/Firebase/Custom tab | Keep (owner asked) but Advanced-only | Low |
| 15 | Updater in-app claim | Fix images or hide update button (broken promise worse than none) | Medium |

Nav today: 13 items. For cashier/Easy Mode the useful set is ~6:
Dashboard, POS, Inventory, Customers, Sales, Reports. Rest admin/Advanced.

## 4. Operator simplicity score (low-literacy, /10)

| Section | Score | Main clutter |
|---|---|---|
| POS | 8 | Many header buttons (display/sound/beep/camera); Easy Mode helps |
| Inventory | 8 | Bulk grid dense for beginners; Easy cards good |
| Dashboard | 7 | Charts English labels |
| Customers | 6 | Due/credit/loyalty concepts unexplained in plain Nepali |
| Sales | 6 | Filters/status words |
| Purchasing | 5 | PO workflow words (order/receive) |
| Codes | 4 | 7 tabs, calibration/templates — admin-only, acceptable |
| Reports | 5 | Chart literacy assumed |
| Orders | 5 | Status pipeline |
| Settings | 3 | 12 tabs — admin-only, but owner himself gets lost |
| Team/Warranty/Branches | 3 | Concepts shop doesn't have |

Top clutter fixes: (a) Easy Mode hides nav to 6 items; (b) Settings grouped
"Shop / Payments / Advanced" with Advanced collapsed; (c) plain-Nepali
helper line under due/credit/PO terms; (d) POS header buttons into one
"More" menu in Easy Mode.

## 5. Prioritized action plan

**Phase A — quick wins (days):** hide bloat behind Advanced (Verifactu,
masters, integrations, API keys, announcements, es picker, terminal);
merge Team into Settings; Easy-Mode 6-item nav; exchange-validity setting;
dead-stock report; customer edit/history UI.
**Phase B — important (1–2 weeks):** day-end closing UI on shifts API;
expense entry; supplier payable book; udharo book page + WhatsApp/Viber
reminder; Orders collect Nepal payments; updater fix-or-hide.
**Phase C — later:** alteration/measurement, layaway, festival bundles,
attendance/commission, voice entry, photo search, reorder suggestion,
print-bridge Docker wiring, remove dead heritage code (Verifactu/masters)
after one release hidden.

## Half-built list (explicit)
Shifts API no UI · Orders collect Cash/Card only · Customers no edit/history
· print-bridge Docker wiring · updater image mismatch · terminal widget
unverified · Woo/Shopify/AEAT never live · CasaOS/deb stale · Windows/macOS
launchers NOT TESTED · Backend cloud tab = connection test only, no sync
(by design, owner informed).
