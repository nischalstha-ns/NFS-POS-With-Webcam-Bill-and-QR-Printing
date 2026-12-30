# Changelog

Notable changes; detailed per-change reports live in `AUDIT_REPORTS/`.

## Unreleased
- Admin dashboard aggregate: `GET /api/reports/admin-dashboard` (daily/
  weekly/monthly revenue + net profit, inventory value, low stock, best
  sellers, staff transactions, recent transactions) + dashboard section.
- Hardware/low-resource check in `GET /api/offline/status` (`system`:
  CPU/RAM/disk, low-resource flag + recommendations, configured printer;
  camera/USB/mobile scanners honestly reported as not server-detectable)
  + Settings → Offline & backup display.
- Documentation set: ARCHITECTURE, INSTALLATION, DEVELOPMENT, DEPLOYMENT,
  SECURITY, API_DOCUMENTATION, DATABASE, TESTING, CHANGELOG.

## 1.7.0 and earlier
See README "What's new" sections and `AUDIT_REPORTS/01`–`70`, including:
139-feature verification (121 PASS / 0 FAIL / 18 NOT TESTED hardware),
Nepal payments + PAN billing (format only, not IRD/CBMS), unique unit QRs,
exchange by QR scan, settings 1-hour unlock, security hardening
(permission stripping, bcrypt/JWT fail-closed, SSRF/upload/webhook guards,
backup including photos), visible `data/` folder, step-wise Enter POS,
three-column checkout, bulk/Easy Mode, udharo/dena-baki, day-end,
expenses/payables, mobile LAN scanner, offline face recognition with
consent + cashier confirm.
