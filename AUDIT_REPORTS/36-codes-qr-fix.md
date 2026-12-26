# 36 — Codes top-right QR fix (2026-12-26)
Status: PASSED (local, not pushed)
- Root cause: top-right "Generate NFS code" POSTed /codes/generate and only toasted; no QR rendered, and code was not reserved so ProductModal picker could not assign it.
- Fix: POST /codes/reserve {}, dialog with BarcodeCanvas QR + large code, reserved-for-next-product hint, Generate another / Close, Esc/backdrop close, focus restore. i18n parity kept.
- Tests: codes-ui source test extended; reserve endpoint covered by sidebar-qr backend tests; frontend suite 151/151, tsc+build pass.
