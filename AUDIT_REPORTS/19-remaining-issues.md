# Phase 4 — Remaining Issues Sweep (Phase 1 Medium/Low disposition)

Quick safe fixes applied and tested in Phase 4; the rest deferred with reasons.
Phase 1 totals: 53 issues (Critical 1, High 5, Medium 23, Low 24).
Critical + all High were fixed in Phase 2 (plus 1 extra High found by running:
cashier purchasePrice leak). Phase 3 features also closed several items
(rebrand, .bat, low-end limits, NFS tests, update-check opt-in).

## Fixed in Phase 4 (each tested)
| Issue (Phase 1) | Fix | Proof |
|---|---|---|
| No root `.gitignore` (Medium, 01/03) — root `.env`/data could be committed | Added root `.gitignore` (node_modules, .next, .env*, backend/data/*, *.db) | `git status` no longer lists data/db; manifest clean |
| Dead imports in `codes.js` (`path`, `formatNfs`, `clean`) (Medium) | Removed | require ok; nfs+sidebar tests 6/6 |
| NFS string sort breaks past NFS-999 + wrong "newest first" comment (Medium) | Numeric sort in `GET /api/codes`, comment corrected | Smoke check PASS |
| `copies` param unchecked, negative/huge (Low) | Clamped 1–100 | Smoke ZPL check PASS |
| `escapeHtml` duplicated in nfsLabel.js (Low) | Reuse `esc` from `lib/format.js` (identical) | Label tests 6/6 |
| No `engines` field (Low) | backend `node >=20`, frontend `>=20.9.0` (Docker uses 24) | JSON valid; builds/tests pass |
| No NOTICE/attribution file for NFS changes, AGPL §5 (Medium) | Added `NOTICE.md`, linked from README | File present |
| First-boot register unauthenticated, no rate limit (Medium, 03) | `registerLimiter` 5/15min on `POST /api/auth/register` | api+sessions tests 31/31 |

## Already fixed in Phase 2/3 (for the record)
Label-page await (Critical), EAN-13 (High), counter transaction (High),
updater token (High), version skew + update phone-home (High), cashier
purchasePrice (High, found Phase 2), build duplicate import, lint crash,
root `.env.example`, branding, `.bat` launcher, compose resource limits
(low-end profile), NFS-layer tests, locale parity (1393 keys en/es/ne).

## Deferred — documented, with reason
| Issue | Why deferred |
|---|---|
| No CSP (Medium) | Adding CSP to Next.js risks breaking inline scripts/label page; needs browser testing on owner device first |
| CSRF SameSite=Lax only (Medium) | Token defence is an auth-architecture change; password re-confirmation already guards sensitive actions; LAN-only deployment |
| Webhook/store SSRF blocklist (Medium) | Admin-only surface; needs careful allowlist design + staging tests with real stores |
| Money/stock as Float (Medium) | Schema-wide migration to integer paisa; high regression risk; `round2` mitigates today. Recommended future project |
| God-files pos/settings/checkout (Medium) | Refactor-only; Phase 3 features landed safely with tests; split when next feature touches them |
| VERI*FACTU dead subsystem (Medium) | Removal touches migrations/settings/tests; harmless while disabled; remove in a dedicated cleanup |
| Pricing logic duplicated FE/BE (Medium) | Server is authoritative for charged totals; unifying is a large refactor |
| Store integrations untested live (Medium) | Needs WooCommerce/Shopify staging stores — owner decision |
| Containers run as root; updater docker.sock (Medium) | Upstream design; token now per-install + internal-only. Non-root needs volume/USB permission testing on real hardware |
| 25 MB in-memory uploads (Medium) | Lowering could break legit bulk imports; low-end profile caps container memory instead |
| No CI/Dependabot (Medium) | Repo has no `.github/`; owner can enable Dependabot in GitHub settings in one click (recommended) |
| `npm audit` never run | VM proxy blocks endpoint — run on owner machine/CI before deployment |
| CasaOS compose duplication / upstream images (Low) | Marked upstream-only in docs; sync when NFS-POS publishes own images |
| Remaining Lows (naming eras, log rotation, request-id, session length, password policy, health version disclosure, mutable image tags, offline install bundle, build-time fonts, eSewa/Khalti absence, etc.) | Individually minor for a LAN shop till; listed in reports 01–04 for future work |

## Final Assessment
Every Critical/High issue is fixed and regression-tested. Of 23 Medium,
the shop-relevant quick ones are fixed; the rest are documented deferrals
with concrete reasons, none blocking shop deployment behind the checklist
in FINAL_AUDIT_REPORT.md.
