export type Role = "admin" | "manager" | "cashier" | "franchisor";

export type Permission = "discount" | "returns" | "reports" | "inventory" | "customers" | "orders" | "purchasing";

export interface AuthUser {
  id: number;
  name: string;
  email: string;
  role: Role;
  active: boolean;
  permissions: Permission[];
  maxDiscountPercent: number | null;
}

export interface ShopSettings {
  id: number;
  shopName: string;
  legalName: string | null;
  address1: string;
  address2: string | null;
  city: string | null;
  state: string | null;
  phone: string | null;
  email: string | null;
  currencyCode: string;
  currencySymbol: string;
  gstEnabled: boolean;
  gstNumber: string | null;
  panNumber: string | null;
  defaultTaxRate: number;
  loyaltyEnabled: boolean;
  pointsPerUnit: number;
  pointValue: number;
  receiptHeader: string | null;
  receiptFooter: string;
  showGst: boolean;
  autoPrintReceipt: boolean;
  usbPrinterWidth: number;
  autoPrintMethod: "browser" | "usb";
  lowStockAlert: number;
  allowNegativeStock: boolean;
  pincode: string | null;
  signatureFile: string | null;
  signatoryName: string | null;
  invoiceLayout: "receipt" | "a4" | "a5";
  // Nepal payments (admin-configured in Settings > Payments): eSewa,
  // FonePay, generic bank QR. QR image file name only; see lib/nepalPayments.
  esewaEnabled: boolean;
  esewaLabel: string | null;
  esewaAccountId: string | null;
  esewaMerchantName: string | null;
  esewaQrFile: string | null;
  esewaInstructions: string | null;
  fonepayEnabled: boolean;
  fonepayLabel: string | null;
  fonepayAccountId: string | null;
  fonepayMerchantName: string | null;
  fonepayQrFile: string | null;
  fonepayInstructions: string | null;
  qrEnabled: boolean;
  qrLabel: string | null;
  qrAccountId: string | null;
  qrMerchantName: string | null;
  qrQrFile: string | null;
  qrInstructions: string | null;
  termsText: string | null;
  cashDrawer: boolean;
  // Nepal billing (Settings > Nepal Billing / PAN). panNumber is the
  // 9-digit Nepal PAN; vatRegistered bills are TAX INVOICE with 13% VAT.
  vatRegistered?: boolean;
  vfEnabled?: boolean; // Spain VERI*FACTU — no Nepal PAN warning/format
  billPrefix?: string | null;
  billStartNumber?: number | null;
  billStartFiscalYear?: string | null;
  showBsDate?: boolean;
  advancedFeaturesEnabled?: boolean;
  exchangeValidityDays?: number;
  serialTracking: boolean;
  terminalProvider: "none" | "stripe" | "square";
  fxRates: string | null;
  reportEmail: string | null;
  reportFrequency: "off" | "daily" | "weekly";
  syncRole: "none" | "branch" | "hub";
}

// Optional size/color/custom variant of a product (fancy-store clothing).
export interface ProductVariant {
  id: number;
  productId: number;
  size: string | null;
  color: string | null;
  customName: string | null;
  customValue: string | null;
  barcode: string | null;
  sellingPrice: number | null; // null = product sellingPrice
  stock: number;
  damagedStock?: number;
  lowStockThreshold?: number | null;
}

export interface Product {
  id: number;
  barcode: string;
  // Admin-only permanent NFS identifier ("NFS-001"). Never reused; absent for
  // non-admins. Always assigned server-side on create.
  nfsCode: string | null;
  // Links this product to an external system (e.g. an e-commerce
  // storefront) over the External Stock API — see Settings > Integrations.
  sku: string | null;
  name: string;
  category: string | null;
  hsn: string | null;
  unit: string | null;
  purchasePrice: number;
  sellingPrice: number;
  taxRate: number;
  discountType: "percent" | "amount" | null;
  discountValue: number;
  stock: number;
  trackSerial: boolean;
  // Photo file name — shown via /api/products/image/<name>.
  imageFile: string | null;
  warrantyMonths: number;
  reorderPoint: number;
  lowStockThreshold?: number | null; // null = shop default
  damagedStock?: number;
  supplierId: number | null;
  createdAt: string;
  updatedAt: string;
  // Present when the API included them (product list/detail/scan).
  variants?: ProductVariant[];
}

// A credential for an external system to call the External Stock API.
// Never carries the plaintext key or webhook secret except right after
// creation/rotation — see Settings > Integrations.
export interface ApiKey {
  id: number;
  name: string;
  keyPrefix: string;
  canWrite: boolean;
  scopes: string[];
  webhookUrl: string | null;
  webhookSecretSet: boolean;
  lastUsedAt: string | null;
  revoked: boolean;
  createdAt: string;
}

// Only present in the response right after POST/PATCH — the one moment the
// admin can see (and must copy down) the real secrets.
export interface ApiKeyWithSecrets extends ApiKey {
  apiKey?: string;
  webhookSecret?: string;
}

export interface Customer {
  id: number;
  name: string;
  phone: string;
  email: string | null;
  loyaltyPoints: number;
  totalSpent: number;
  totalDue: number;
  creditBalance: number;
  visits: number;
  gstin: string | null;
  panNumber?: string | null;
  address?: string | null;
  creditLimit?: number | null; // null = unlimited, 0 = no credit
  creditDueDays?: number | null;
  cardUid: string | null;
  imageFile?: string | null;
  faceEnrolled?: boolean;
  createdAt: string;
}

export interface InvoiceItem {
  id: number;
  productId: number;
  variantId?: number | null;
  variantLabel?: string | null;
  name: string;
  unit: string | null;
  quantity: number;
  price: number;
  taxRate: number;
  taxAmount: number;
  total: number;
  discountType?: "percent" | "amount" | null;
  discountValue?: number;
  discountAmount?: number;
  warrantyMonths?: number;
  hsCode?: string | null;
  serials?: { serial: string; warrantyEndsAt: string | null }[];
}

export interface Invoice {
  id: number;
  invoiceNumber: string;
  customerId: number | null;
  customerName: string;
  customerPhone: string | null;
  subtotal: number;
  discountType: "percent" | "amount" | null;
  discountValue: number;
  discountAmount: number;
  taxAmount: number;
  loyaltyDiscount: number;
  totalAmount: number;
  paymentMethod: LegacyPaymentMethod;
  // Split-tender allocations (one row per method). Present on invoices the
  // API returns after the split-payment migration; a single-method sale
  // records one row, a SPLIT sale records each allocation.
  payments?: InvoicePayment[];
  amountPaid: number;
  changeDue: number;
  dueAmount: number;
  dueDate?: string | null;
  previousDuePaid: number;
  returnValue: number;
  creditApplied: number;
  refundValue: number;
  refundMode: "CASH" | "CREDIT" | null;
  pointsRedeemed: number;
  pointsEarned: number;
  source?: string;
  cashierName?: string | null;
  note?: string | null;
  // Nepal billing snapshot + cancellation state.
  customerAddress?: string | null;
  customerPan?: string | null;
  sellerPan?: string | null;
  isVatInvoice?: boolean;
  fiscalYear?: string | null;
  billSeq?: number | null;
  status?: "COMPLETED" | "CANCELLED";
  cancelledAt?: string | null;
  cancelledBy?: string | null;
  cancelReason?: string | null;
  payCurrency?: string | null;
  payRate?: number | null;
  payAmount?: number | null;
  createdAt: string;
  items: InvoiceItem[];
}

export interface CartItem {
  product: Product;
  // Chosen size/color variant; required when the product has variants.
  variant?: ProductVariant;
  quantity: number;
  // IMEI / serial numbers for serial-tracked products (quantity === serials.length).
  serials?: string[];
  // Unique per-piece QR codes reserved in this cart line (audit 64).
  unitCodes?: string[];
  // Manual per-line discount (cashier-applied, on top of the product's
  // standing discount). "percent" = % of the line total; "amount" = money
  // off the line total (not per unit). Absent/null = no manual discount.
  discountType?: "percent" | "amount" | null;
  discountValue?: number;
}

export type NepalMethod = "ESEWA" | "FONEPAY" | "QR";
/** Tender methods selectable for a NEW sale or refund. */
export type TenderMethod = "CASH" | "CARD" | NepalMethod;
/**
 * UDHARO (उधारो): explicit credit sale — customer required, amountPaid is
 * the optional part paid now (its tender is sent as udharoPaidMethod), the
 * rest stays as the customer's due. SPLIT allocates across tenders.
 */
export type PaymentMethod = TenderMethod | "SPLIT" | "UDHARO";
/**
 * Historical invoices/returns may still carry "UPI". It is display-only
 * (label + chart colour) and must never be offered for a new sale/refund.
 */
export type LegacyTenderMethod = TenderMethod | "UPI";
export type LegacyPaymentMethod = PaymentMethod | "UPI";

// One tender allocation of a (possibly split) payment. SPLIT itself is never
// an allocation method. Legacy rows may carry "UPI" for display.
export interface InvoicePayment {
  method: LegacyTenderMethod;
  amount: number;
}

export type RefundMethod = TenderMethod | "DUE_ADJUST";
export type LegacyRefundMethod = RefundMethod | "UPI";

export interface ReturnItem {
  id: number;
  invoiceItemId: number;
  productId: number;
  name: string;
  quantity: number;
  refundAmount: number;
}

export interface ReturnRecord {
  id: number;
  invoiceId: number;
  customerId: number | null;
  totalRefund: number;
  refundMethod: LegacyRefundMethod;
  note: string | null;
  createdAt: string;
  items: ReturnItem[];
}

export interface Order {
  id: number;
  channel: string;
  externalId: string | null;
  status: "NEW" | "PACKING" | "READY" | "COLLECTED" | "CANCELLED";
  fulfilment: "PICKUP" | "DELIVERY";
  pickupCode: string;
  customerName: string;
  customerPhone: string | null;
  total: number;
  paid: boolean;
  invoiceId: number | null;
  createdAt: string;
  items: { productId: number; name: string; quantity: number; price: number }[];
}

export interface WarrantyResult {
  serial: string;
  status: "SOLD" | "RETURNED";
  warranty: "ACTIVE" | "EXPIRED" | "RETURNED" | "NO_WARRANTY";
  warrantyMonths: number;
  soldAt: string | null;
  warrantyEndsAt: string | null;
  daysLeft: number | null;
  product: { id: number; name: string; sku: string | null; barcode: string };
  invoice: { id: number; invoiceNumber: string; date: string; customerName?: string; customerPhone?: string } | null;
  history: { type: string; note: string | null; at: string }[];
}

export interface Shift {
  id: number;
  userName: string;
  openedAt: string;
  closedAt: string | null;
  openingFloat: number;
  expectedCash: number;
  cashSales: number;
  cashRefunds: number;
  cashIn: number;
  cashOut: number;
  bills: number;
  salesByMethod: Record<string, number>;
}

export interface Supplier {
  id: number;
  name: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  gstin: string | null;
  notes: string | null;
  imageFile?: string | null;
}

// A suggestion from the online product lookup (never saved until reviewed).
export interface ProductLookupResult {
  barcode: string;
  name: string;
  brand: string | null;
  category: string | null;
  quantity: string | null;
  imageUrl: string | null;
  source: string;
  inCatalog: boolean;
  // Data-quality checks done on the server.
  validBarcode: boolean;
  warnings: string[];
}
export interface ProductLookupResponse {
  mode: "barcode" | "name";
  results: ProductLookupResult[];
  warnings: string[];
}
