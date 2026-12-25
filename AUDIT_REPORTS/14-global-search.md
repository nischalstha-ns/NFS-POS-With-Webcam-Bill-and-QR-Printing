# Phase 3 · Point 14: Global search (every word, every section)

### Point 14: Global search across all data and sections

- **Review:** Existing GlobalSearch (product name/barcode only via `/api/products?q=`, 6 sidebar shortcuts, Ctrl/Cmd+K already wired in AppShell), products search fields, serializers for cost/NFS hiding.
- **Current Status:** Done. New `GET /api/search?q=` + rewritten search palette.
- **Issues Found:**
  1. (High, fixed) Search only matched product name/barcode/category as one substring — "red shirt", a size, a customer, a bill number or a supplier found nothing.
  2. (Medium, fixed) Only 6 of 13 app sections were jumpable from search.
  3. (Security, handled) NFS codes and purchase price must not leak through search — admin-only NFS matching, cashier results stripped via the same serializers as product lists.
- **Root Cause:** Upstream search was a product picker, not a global search.
- **Corrections Applied:**
  - Backend `routes/search.js`: multi-word AND-across-words / OR-across-fields matching over products (name, barcode, SKU, category, variant size/color/custom/barcode, NFS code for admins), customers (name/phone), invoices (number, customer, item name, variant label), suppliers (name/phone/email). Capped results (20/10/10/10), min 2 chars, matched-variant labels returned for display.
  - Frontend: grouped results (Products/Customers/Invoices/Suppliers) with navigation to Inventory/Customers/Sales/Purchasing; all 13 sections searchable by name; matched variant chips + NFS code (admin) shown; Ctrl/Cmd+K unchanged. Locale keys `globalSearch.*` additions in en/es/ne.
- **Files Modified:** `backend/src/routes/search.js` (new), `backend/src/server.js`, `backend/test/search.test.js` (new); frontend `components/GlobalSearch.tsx`, locales (3).
- **Testing:** Backend HTTP test: "red shirt" cross-field match with matched variant, size/color/category words, NFS code admin-found/cashier-not-found + field hiding, purchasePrice hiding, customer/invoice-by-number/invoice-by-variant-word/supplier finds, too-short query empty. Frontend typecheck.
- **Test Results:** Pass — `node --test test/search.test.js` 1/1, typecheck clean. Keyboard/visual check on device NOT TESTED — owner: Ctrl+K, type "red shirt", confirm grouped results.
- **Remaining Issues:** Search is substring-based (SQLite LIKE via Prisma contains) — no fuzzy/typo tolerance or ranking beyond name order; deep-linking to a specific product/customer record (vs section) not implemented.
- **Final Assessment:** Complete. Search covers every word and section, with role-safe results.
