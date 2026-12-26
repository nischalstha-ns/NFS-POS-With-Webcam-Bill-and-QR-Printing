// UPI is no longer a tender method (new sales use Cash/Card/eSewa/FonePay/
// QR). This stub is kept only because the snapshot push cannot delete files;
// nothing imports it. Legacy UPI invoices still display via payment.upi.
export function UpiQr(): null {
  return null;
}
