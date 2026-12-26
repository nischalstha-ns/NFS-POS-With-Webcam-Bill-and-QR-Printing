# 35 — Remove UPI, Nepal payments only (2026-12-26)
Owner: "Remove the upi in all the section only make the nepal payment system in the nfs-pos"
Status: PASSED (local, not pushed)
- New-sale tenders: CASH, CARD, ESEWA, FONEPAY, QR (+SPLIT). Server rejects UPI 400: POS single+split, external bills, MCP create_bill, orders create/collect, returns refundMethod. Defaults UPI->CASH. External/MCP/orders now accept full tender set (Nepal gated by Settings enable).
- GET /api/payments/upi -> 410 Gone UPI_REMOVED. pdfInvoice UPI balance QR removed; lib/upi.js stubbed (snapshot push cannot delete); UpiQr.tsx stubbed.
- Settings: upiId field removed UI+API writes stripped (column kept). POS/orders/sales-refund/integrations/display UPI options removed; display strips upiUri.
- Shortcuts: F2 Cash, F3 eSewa, F4 FonePay, F5 QR, F6 Card.
- Legacy: historical UPI invoices/payments/refunds keep label (payment.upi, SalesCharts color, LegacyTenderMethod), analytics/shift byMethod report them, not drawer cash. No destructive migration.
- Docs/README/TUTORIAL/API/CUSTOM_STORE/ROADMAP/casaos updated (historical SECURITY-AUDIT mention kept).
- Tests: backend 135/136 (1 pre-existing VM fake-IP), new upi-removed.test.js 7; frontend in final suite 151/151; i18n parity final 1792.
