# 38 — Inventory add-product UX (2026-12-26)
Status: PASSED (local, not pushed)
- MRU (lib/productEntry.ts): recent category/supplier/unit/tax/product first in dropdowns, persisted localStorage per device, cap 8; brand supported in store (no brand field on product yet).
- Last-chosen defaults prefill next product; Enter advances fields, dropdown Enter selects, final Enter submits once; after save fast-entry reset keeps defaults, focus first field; typed fields never overwritten.
- Hover = keyboard highlight, arrows/type-filter/Esc, aria, visible focus. i18n parity.
- Tests: product-entry.test.ts (MRU, prefill, Enter nav); frontend 151/151, tsc+build pass.
