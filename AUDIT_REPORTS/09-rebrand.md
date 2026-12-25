# Phase 3 · Point 9: Rebrand NodeDR POS → NFS-POS

### Point 9: Rebrand (name, logo, install channels)

- **Review:** Every user-visible NodeDR reference: frontend UI (layout metadata, sidebar, login, onboarding, landing page, BrandFooter, locales), receipts/labels (print.js, pdfInvoice.js), README/TUTORIAL/docs, package names, docker-compose container/image names, packaging (deb/tray/windows-store), scripts, updater, update-check defaults, logo assets.
- **Current Status:** Done. 76 files changed by scripted replacement + manual fixes. New NFS-POS logo (green rounded square, "NFS" + barcode bars + "POS") as `frontend/public/logo.svg`, `docs/logo.svg`, and regenerated PNGs (`frontend/public/logo.png`, `docs/logo.png`, `frontend/app/icon.png`, `apple-icon.png`).
- **Issues Found:**
  1. (High, fixed) README/install channels presented upstream downloads (Microsoft Store app, pos.nodedr.com one-line installers, CasaOS listing, quickstart scripts from upstream repo) as the product — they deliver upstream NodeDR POS without the NFS layer.
  2. (High, fixed) Scripted rename initially broke `global.__nodedrShutdownHook` → `__nfs-posShutdownHook` (invalid JS identifier) and renamed crypto key-derivation strings (`nodedr-secretbox-v1`, `nodedr-receipt-link-v1`, `nodedr-sync-v1`) which would have broken decryption of existing secrets/receipt links/sync. All reverted/renamed safely (`__nfsPosShutdownHook`).
  3. (Medium, fixed) BrandFooter became "NFS-POS Infotech Private Limited" linking to a non-existent domain — false attribution.
  4. (Medium, fixed) docker-compose pulled/tagged upstream GHCR images; update checker defaulted to upstream repo/branch.
- **Root Cause:** Repo was upstream code uploaded whole; branding, channels and identifiers were all upstream.
- **Corrections Applied:**
  - UI/docs/receipts: NodeDR POS → NFS-POS everywhere user-visible; sidebar fallback name, page titles/metadata, landing page (GitHub URL now owner's repo).
  - README: header rewritten with upstream credit block ("built on NodeDR POS by Raktim Ranjit, AGPL-3.0"); install table now NFS-POS.bat / start.sh / Compose; explicit warning that Microsoft Store, pos.nodedr.com installers and CasaOS listing are upstream channels without the NFS layer; quickstart commands replaced with repo-local launchers.
  - BrandFooter: "NFS-POS · Developed by NodeDR POS (Raktim Ranjit)" linking to upstream repo — attribution preserved.
  - docker-compose: containers `nfs-pos-*`, images local tags `nfs-pos-backend/frontend/updater:latest` (built from source), `TARGET_CONTAINERS` updated. Data volume name `nodedr-pos_data` intentionally KEPT so existing installs don't orphan their database.
  - Update checker defaults: repo `nischalstha-ns/NFS-POS-With-Webcam-Bill-and-QR-Printing`, branch `main`, image `ghcr.io/nischalstha-ns/nfs-pos-backend` (still opt-in, off by default).
  - Package names: `nfs-pos-backend`, `nfs-pos-frontend` (+ lockfile root names). Author fields unchanged (attribution).
  - CasaOS README: warning banner that the manifest installs upstream NodeDR POS, not NFS-POS; manifest/images left untouched so the warning stays truthful.
  - TUTORIAL/CONTRIBUTING: upstream quickstart/clone links replaced.
  - Intentionally NOT renamed (documented): `NODEDR_*` env vars, `nodedr_session` cookie, `nodedr-pos-language` storage key, `X-Nodedr-Signature` webhook header, crypto derivation strings, Shopify `nodedr-*` order tags, VERI*FACTU producer legal name, LICENSE/CITATION/MAINTAINERS/COMMERCIAL-LICENSE attribution files, historical Prisma migration comment. Renaming any of these breaks existing installs, integrations or legal attribution.
- **Files Modified:** 76 scripted + README.md, TUTORIAL.md, CONTRIBUTING.md, casaos/README.md, docker-compose.yml, backend/src/lib/update.js, frontend/components/BrandFooter.tsx, frontend/app/page.tsx, package.json/lock names, logo assets (4 PNG + 2 SVG new).
- **Testing:** `node --check` on all changed backend/packaging JS; frontend `tsc --noEmit`; full backend test suite.
- **Test Results:** Partially Verified — typecheck pass; backend tests 108/109 (only the known VM loopback-environment failure, pre-existing). Frontend build re-verified in Phase 3 regression (point 17). Docker Compose runtime NOT TESTED (no Docker in VM) — owner: `docker compose up --build` and confirm containers come up as `nfs-pos-*` with existing data intact.
- **Remaining Issues:** CasaOS/deb/windows-store packaging still deliver upstream builds until NFS-POS publishes its own images/installers (marked as upstream in docs). Screenshots/thumbnail still show upstream UI. `docs/assets/*-animated.svg` text renamed but artwork is upstream.
- **Final Assessment:** Complete for source/UI/docs. Product presents as NFS-POS with honest upstream attribution; no functional identifier broken.
