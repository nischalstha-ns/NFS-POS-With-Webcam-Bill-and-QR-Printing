// Pure logic + types for the Codes Center. No React imports here so the
// unit tests (frontend/test/codes-ui.test.ts) can import it directly.
//
// API shapes follow the frozen contracts in AUDIT_REPORTS/25-codes-audit.md.
// The contract freezes endpoints and the layout JSON, but not every response
// envelope, so the normalizers below accept the plausible envelopes
// ({items|products|jobs|...}, bare arrays, nested {job}) and field aliases
// instead of assuming one exact shape.

export type CodeStatus = "ACTIVE" | "DEACTIVATED" | "ARCHIVED";
export type CodeType = "NFS" | "CODE128" | "CODE39" | "EAN13" | "EAN8" | "UPCA" | "UPCE" | "QR";
export const CODE_TYPES: CodeType[] = ["NFS", "CODE128", "CODE39", "EAN13", "EAN8", "UPCA", "UPCE", "QR"];

export type PrintMode = "barcode" | "qr" | "both" | "info" | "full";
export const PRINT_MODES: PrintMode[] = ["barcode", "qr", "both", "info", "full"];

export type PaperKind = "A4" | "A5" | "A3" | "Letter" | "Legal" | "custom" | "roll";
export const PAPER_SIZES: Record<Exclude<PaperKind, "custom" | "roll">, { widthMm: number; heightMm: number }> = {
  A4: { widthMm: 210, heightMm: 297 },
  A5: { widthMm: 148, heightMm: 210 },
  A3: { widthMm: 297, heightMm: 420 },
  Letter: { widthMm: 215.9, heightMm: 279.4 },
  Legal: { widthMm: 215.9, heightMm: 355.6 },
};

export interface LayoutShow {
  name: boolean;
  sku: boolean;
  nfs: boolean;
  barcodeText: boolean;
  price: boolean;
  variant: boolean;
  logo: boolean;
}

// Layout JSON — exactly the frozen contract shape.
export interface PrintLayout {
  paper: PaperKind;
  paperWidthMm: number;
  paperHeightMm: number;
  orientation: "portrait" | "landscape";
  labelWidthMm: number;
  labelHeightMm: number;
  marginTopMm: number;
  marginBottomMm: number;
  marginLeftMm: number;
  marginRightMm: number;
  gapXMm: number;
  gapYMm: number;
  columns?: number;
  rows?: number;
  rotation: 0 | 90 | 180 | 270;
  border: boolean;
  paddingMm: number;
  show: LayoutShow;
  header: string;
  footer: string;
  scale100: boolean;
  // QR size (mirrors backend/src/lib/codes/layout.js): preset default
  // "large"; qrSizeMm > 0 is an explicit printed size in mm.
  qrSizePreset: QrSizePreset;
  qrSizeMm: number;
}

export type QrSizePreset = "small" | "medium" | "large" | "xlarge";
export const QR_SIZE_PRESETS: QrSizePreset[] = ["small", "medium", "large", "xlarge"];
export const QR_PRESETS: Record<QrSizePreset, { both: number; qr: number }> = {
  small: { both: 0.3, qr: 0.5 },
  medium: { both: 0.4, qr: 0.65 },
  large: { both: 0.5, qr: 0.82 },
  xlarge: { both: 0.6, qr: 0.95 },
};
export const QR_GAP_MM = 1.5;
export const QR_MIN_MODULE_MM = 0.33;

/** Printed QR size in mm for a label (same formula as the PDF engine). */
export function resolveQrSizeMm(opts: {
  layout: Pick<PrintLayout, "qrSizePreset" | "qrSizeMm">;
  mode: PrintMode;
  innerWmm: number;
  innerHmm: number;
  codeHmm?: number;
}): number {
  const preset = QR_PRESETS[opts.layout.qrSizePreset] ?? QR_PRESETS.large;
  const explicit = opts.layout.qrSizeMm > 0 ? opts.layout.qrSizeMm : 0;
  if (opts.mode === "both" || opts.mode === "full") {
    const minBarcodeMm = opts.layout.qrSizePreset === "xlarge" ? 20 : 24;
    const cap = Math.max(8, Math.min(opts.innerHmm, opts.innerWmm - minBarcodeMm - QR_GAP_MM));
    const target = explicit || opts.innerWmm * preset.both;
    return Math.max(6, Math.min(target, cap));
  }
  const cap = Math.max(6, Math.min(opts.codeHmm ?? opts.innerHmm, opts.innerWmm));
  const target = explicit || opts.innerWmm * preset.qr;
  return Math.max(6, Math.min(target, cap));
}

/** Estimated QR module size in mm (quiet zone 4 modules per side). */
export function qrModuleMm(sizeMm: number, payloadLength = 12): number {
  const table: [number, number][] = [[14, 21], [26, 25], [42, 29], [62, 33], [84, 37], [106, 41], [122, 45], [152, 49]];
  const modules = (table.find(([max]) => payloadLength <= max) ?? [0, 57])[1];
  return sizeMm / (modules + 8);
}

/** Estimated printed QR size for the current layout + mode. */
export function estimateQrMm(layout: PrintLayout, mode: PrintMode): number {
  const innerWmm = Math.max(1, layout.labelWidthMm - layout.paddingMm * 2);
  const innerHmm = Math.max(1, layout.labelHeightMm - layout.paddingMm * 2);
  // QR-only mode reserves compact text lines under the QR.
  const codeHmm = Math.max(6, innerHmm - 9);
  return resolveQrSizeMm({ layout, mode, innerWmm, innerHmm, codeHmm });
}

export const DEFAULT_LAYOUT: PrintLayout = {
  paper: "A4",
  paperWidthMm: 210,
  paperHeightMm: 297,
  orientation: "portrait",
  labelWidthMm: 50,
  labelHeightMm: 30,
  marginTopMm: 10,
  marginBottomMm: 10,
  marginLeftMm: 10,
  marginRightMm: 10,
  gapXMm: 3,
  gapYMm: 3,
  rotation: 0,
  border: true,
  paddingMm: 2,
  show: { name: true, sku: true, nfs: true, barcodeText: true, price: true, variant: false, logo: false },
  header: "",
  footer: "",
  scale100: true,
  qrSizePreset: "large",
  qrSizeMm: 0,
};

export function normalizeLayout(raw: unknown): PrintLayout {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const num = (v: unknown, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
  const showRaw = (r.show && typeof r.show === "object" ? r.show : {}) as Record<string, unknown>;
  const show = { ...DEFAULT_LAYOUT.show };
  (Object.keys(show) as (keyof LayoutShow)[]).forEach((k) => {
    if (typeof showRaw[k] === "boolean") show[k] = showRaw[k] as boolean;
  });
  const paper = (["A4", "A5", "A3", "Letter", "Legal", "custom", "roll"] as string[]).includes(String(r.paper))
    ? (r.paper as PaperKind)
    : DEFAULT_LAYOUT.paper;
  const rotation = [0, 90, 180, 270].includes(Number(r.rotation)) ? (Number(r.rotation) as PrintLayout["rotation"]) : 0;
  return {
    paper,
    paperWidthMm: num(r.paperWidthMm, DEFAULT_LAYOUT.paperWidthMm),
    paperHeightMm: num(r.paperHeightMm, DEFAULT_LAYOUT.paperHeightMm),
    orientation: r.orientation === "landscape" ? "landscape" : "portrait",
    labelWidthMm: num(r.labelWidthMm, DEFAULT_LAYOUT.labelWidthMm),
    labelHeightMm: num(r.labelHeightMm, DEFAULT_LAYOUT.labelHeightMm),
    marginTopMm: num(r.marginTopMm, DEFAULT_LAYOUT.marginTopMm),
    marginBottomMm: num(r.marginBottomMm, DEFAULT_LAYOUT.marginBottomMm),
    marginLeftMm: num(r.marginLeftMm, DEFAULT_LAYOUT.marginLeftMm),
    marginRightMm: num(r.marginRightMm, DEFAULT_LAYOUT.marginRightMm),
    gapXMm: num(r.gapXMm, DEFAULT_LAYOUT.gapXMm),
    gapYMm: num(r.gapYMm, DEFAULT_LAYOUT.gapYMm),
    columns: typeof r.columns === "number" && r.columns > 0 ? Math.floor(r.columns) : undefined,
    rows: typeof r.rows === "number" && r.rows > 0 ? Math.floor(r.rows) : undefined,
    rotation,
    border: typeof r.border === "boolean" ? r.border : DEFAULT_LAYOUT.border,
    paddingMm: num(r.paddingMm, DEFAULT_LAYOUT.paddingMm),
    show,
    header: typeof r.header === "string" ? r.header : "",
    footer: typeof r.footer === "string" ? r.footer : "",
    scale100: typeof r.scale100 === "boolean" ? r.scale100 : true,
    qrSizePreset: QR_SIZE_PRESETS.includes(r.qrSizePreset as QrSizePreset)
      ? (r.qrSizePreset as QrSizePreset)
      : "large",
    qrSizeMm: Math.min(200, Math.max(0, num(r.qrSizeMm, 0))),
  };
}

/** Effective page size in mm after orientation is applied. */
export function pageSizeMm(layout: PrintLayout): { widthMm: number; heightMm: number } {
  const { paperWidthMm: w, paperHeightMm: h } = layout;
  if (layout.orientation === "landscape" && w < h) return { widthMm: h, heightMm: w };
  if (layout.orientation === "portrait" && w > h) return { widthMm: h, heightMm: w };
  return { widthMm: w, heightMm: h };
}

export interface Grid {
  columns: number;
  rows: number;
  labelsPerPage: number;
  usableWidthMm: number;
  usableHeightMm: number;
}

/** How many labels physically fit, honouring explicit columns/rows caps. */
export function computeGrid(layout: PrintLayout): Grid {
  const page = pageSizeMm(layout);
  const usableWidthMm = page.widthMm - layout.marginLeftMm - layout.marginRightMm;
  const usableHeightMm = page.heightMm - layout.marginTopMm - layout.marginBottomMm;
  const fitCols =
    layout.labelWidthMm > 0 ? Math.floor((usableWidthMm + layout.gapXMm) / (layout.labelWidthMm + layout.gapXMm)) : 0;
  const fitRows =
    layout.labelHeightMm > 0 ? Math.floor((usableHeightMm + layout.gapYMm) / (layout.labelHeightMm + layout.gapYMm)) : 0;
  const columns = Math.max(0, layout.columns ? Math.min(layout.columns, fitCols) : fitCols);
  const rows = Math.max(0, layout.rows ? Math.min(layout.rows, fitRows) : fitRows);
  return { columns, rows, labelsPerPage: columns * rows, usableWidthMm, usableHeightMm };
}

export type LayoutWarning =
  | "noFit"
  | "labelTooWide"
  | "labelTooTall"
  | "columnsMismatch"
  | "rowsMismatch"
  | "marginsTooLarge"
  | "smallLabel"
  | "qrTooSmall"
  | "invalidSize";

export function validateLayout(layout: PrintLayout, mode?: PrintMode): LayoutWarning[] {
  const warnings: LayoutWarning[] = [];
  const page = pageSizeMm(layout);
  if (layout.labelWidthMm <= 0 || layout.labelHeightMm <= 0 || page.widthMm <= 0 || page.heightMm <= 0) {
    warnings.push("invalidSize");
    return warnings;
  }
  const grid = computeGrid(layout);
  if (grid.usableWidthMm <= 0 || grid.usableHeightMm <= 0) warnings.push("marginsTooLarge");
  if (layout.labelWidthMm > grid.usableWidthMm) warnings.push("labelTooWide");
  if (layout.labelHeightMm > grid.usableHeightMm && layout.paper !== "roll") warnings.push("labelTooTall");
  if (grid.labelsPerPage === 0 && !warnings.includes("labelTooWide") && !warnings.includes("labelTooTall")) {
    warnings.push("noFit");
  }
  if (layout.columns && layout.columns > grid.columns && grid.columns > 0) warnings.push("columnsMismatch");
  if (layout.rows && layout.rows > grid.rows && grid.rows > 0) warnings.push("rowsMismatch");
  // A QR + barcode side by side on a tiny label will not scan reliably.
  if ((mode === "both" || mode === "full") && (layout.labelWidthMm < 40 || layout.labelHeightMm < 20)) {
    warnings.push("smallLabel");
  } else if (mode === "qr" && (layout.labelWidthMm < 20 || layout.labelHeightMm < 20)) {
    warnings.push("smallLabel");
  }
  if (mode === "both" || mode === "full" || mode === "qr") {
    if (qrModuleMm(estimateQrMm(layout, mode)) < QR_MIN_MODULE_MM) warnings.push("qrTooSmall");
  }
  return warnings;
}

export const MM_PER_INCH = 25.4;
export const mmToInch = (mm: number) => mm / MM_PER_INCH;
export const inchToMm = (inch: number) => inch * MM_PER_INCH;
export const round2 = (n: number) => Math.round(n * 100) / 100;

// ---------------------------------------------------------------- selection

export interface SelectedProduct {
  productId: number;
  nfsCode: string | null;
  name: string;
  sku: string | null;
  barcode: string | null;
  imageFile: string | null;
  price: number | null;
  variant: string | null;
  copies: number;
  barcodeOn: boolean;
  qrOn: boolean;
}

export interface SelectionTotals {
  unique: number;
  labels: number;
  pages: number;
}

export function selectionTotals(items: SelectedProduct[], labelsPerPage: number): SelectionTotals {
  const labels = items.reduce((sum, i) => sum + Math.max(0, Math.floor(i.copies) || 0), 0);
  return {
    unique: items.length,
    labels,
    pages: labelsPerPage > 0 ? Math.ceil(labels / labelsPerPage) : 0,
  };
}

/** Expand selection into one entry per printed label, in order. */
export function expandLabels(items: SelectedProduct[]): SelectedProduct[] {
  const out: SelectedProduct[] = [];
  for (const item of items) {
    const copies = Math.max(0, Math.floor(item.copies) || 0);
    for (let i = 0; i < copies; i++) out.push(item);
  }
  return out;
}

// ------------------------------------------------------- response normalizing

type Rec = Record<string, unknown>;
const asRec = (v: unknown): Rec => (v && typeof v === "object" && !Array.isArray(v) ? (v as Rec) : {});
const str = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : v == null ? null : String(v));
const numOrNull = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

export interface Paged<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export function normalizePaged<T>(raw: unknown, mapItem: (r: Rec) => T, fallbackPage = 1, fallbackPageSize = 25): Paged<T> {
  const root = asRec(raw);
  const listRaw =
    (Array.isArray(raw) && raw) ||
    (Array.isArray(root.items) && root.items) ||
    (Array.isArray(root.products) && root.products) ||
    (Array.isArray(root.codes) && root.codes) ||
    (Array.isArray(root.jobs) && root.jobs) ||
    (Array.isArray(root.history) && root.history) ||
    (Array.isArray(root.entries) && root.entries) ||
    (Array.isArray(root.rows) && root.rows) ||
    (Array.isArray(root.data) && root.data) ||
    [];
  const items = (listRaw as unknown[]).map((r) => mapItem(asRec(r)));
  const total = numOrNull(root.total) ?? numOrNull(root.totalCount) ?? numOrNull(root.count) ?? items.length;
  const page = numOrNull(root.page) ?? fallbackPage;
  const pageSize = numOrNull(root.pageSize) ?? numOrNull(root.limit) ?? fallbackPageSize;
  const totalPages = numOrNull(root.totalPages) ?? Math.max(1, Math.ceil(total / Math.max(1, pageSize)));
  return { items, total, page, pageSize, totalPages };
}

export interface CodeRow {
  /** ProductCode entry id when the row is a code entry, else product id. */
  entryId: number | null;
  productId: number;
  nfsCode: string | null;
  barcode: string | null;
  name: string;
  sku: string | null;
  imageFile: string | null;
  price: number | null;
  variant: string | null;
  status: string | null;
  type: string | null;
  value: string | null;
  isPrimary: boolean | null;
  version: number | null;
  lastGeneratedAt: string | null;
  lastPrintedAt: string | null;
  createdAt: string | null;
  codes: { id: number | null; type: string; value: string; status: string | null; isPrimary: boolean | null }[];
}

export function normalizeCodeRow(r: Rec): CodeRow {
  const product = asRec(r.product);
  const pick = (...keys: string[]) => {
    for (const k of keys) if (r[k] !== undefined && r[k] !== null) return r[k];
    for (const k of keys) if (product[k] !== undefined && product[k] !== null) return product[k];
    return null;
  };
  const codesRaw = Array.isArray(r.codes) ? r.codes : [];
  return {
    entryId: numOrNull(r.entryId) ?? (r.productId !== undefined ? numOrNull(r.id) : null),
    productId: numOrNull(pick("productId")) ?? numOrNull(r.id) ?? 0,
    nfsCode: str(pick("nfsCode")),
    barcode: str(pick("barcode")),
    name: str(pick("name", "productName")) ?? "",
    sku: str(pick("sku")),
    imageFile: str(pick("imageFile")),
    price: numOrNull(pick("price", "sellingPrice")),
    variant: str(pick("variant", "variantLabel")),
    status: str(r.status),
    type: str(r.type ?? r.codeType),
    value: str(r.value),
    isPrimary: typeof r.isPrimary === "boolean" ? r.isPrimary : null,
    version: numOrNull(r.version),
    lastGeneratedAt: str(pick("lastGeneratedAt", "generatedAt", "updatedAt")),
    lastPrintedAt: str(pick("lastPrintedAt", "printedAt")),
    createdAt: str(pick("createdAt")),
    codes: codesRaw.map((c) => {
      const cr = asRec(c);
      return {
        id: numOrNull(cr.id),
        type: str(cr.type) ?? "",
        value: str(cr.value) ?? "",
        status: str(cr.status),
        isPrimary: typeof cr.isPrimary === "boolean" ? cr.isPrimary : null,
      };
    }),
  };
}

export interface PrintJob {
  id: number;
  status: string;
  output: string | null;
  mode: string | null;
  printerKey: string | null;
  printerName: string | null;
  copies: number | null;
  totalLabels: number | null;
  progress: number | null;
  error: string | null;
  createdAt: string | null;
  completedAt: string | null;
  createdBy: string | null;
  raw: Rec;
}

export function normalizeJob(raw: unknown): PrintJob {
  const root = asRec(raw);
  const r = asRec(root.job ?? root);
  return {
    id: numOrNull(r.id) ?? numOrNull(root.jobId) ?? numOrNull(root.id) ?? 0,
    status: (str(r.status) ?? "QUEUED").toUpperCase(),
    output: str(r.output),
    mode: str(r.mode),
    printerKey: str(r.printerKey),
    printerName: str(r.printerName) ?? str(asRec(r.printer).name),
    copies: numOrNull(r.copies) ?? numOrNull(r.totalCopies),
    totalLabels: numOrNull(r.totalLabels) ?? numOrNull(r.labelCount) ?? numOrNull(r.copies),
    progress: numOrNull(r.progress),
    error: str(r.error) ?? str(r.errorMessage),
    createdAt: str(r.createdAt),
    completedAt: str(r.completedAt) ?? str(r.finishedAt) ?? str(r.updatedAt),
    createdBy: str(r.createdByName) ?? str(asRec(r.createdBy).name) ?? str(r.createdBy),
    raw: r,
  };
}

export const ACTIVE_JOB_STATUSES = ["QUEUED", "PENDING", "PROCESSING", "PRINTING", "SUBMITTED", "PAUSED"];
export const isActiveJob = (status: string) => ACTIVE_JOB_STATUSES.includes(status.toUpperCase());

export interface HistoryEntry {
  id: number;
  action: string;
  productId: number | null;
  productName: string | null;
  nfsCode: string | null;
  codeType: string | null;
  codeValue: string | null;
  status: string | null;
  printer: string | null;
  printJobId: number | null;
  createdBy: string | null;
  createdAt: string | null;
  details: string | null;
  raw: Rec;
}

export function normalizeHistory(r: Rec): HistoryEntry {
  const product = asRec(r.product);
  return {
    id: numOrNull(r.id) ?? 0,
    action: str(r.action) ?? "",
    productId: numOrNull(r.productId) ?? numOrNull(product.id),
    productName: str(r.productName) ?? str(product.name) ?? str(r.name),
    nfsCode: str(r.nfsCode) ?? str(product.nfsCode),
    codeType: str(r.codeType) ?? str(r.type),
    codeValue: str(r.codeValue) ?? str(r.value),
    status: str(r.status),
    printer: str(r.printerName) ?? str(r.printer) ?? str(r.printerKey),
    printJobId: numOrNull(r.printJobId) ?? numOrNull(r.jobId),
    createdBy: str(r.createdByName) ?? str(asRec(r.createdBy).name) ?? str(r.createdBy) ?? str(r.userName),
    createdAt: str(r.createdAt),
    details:
      str(r.details) ??
      str(r.note) ??
      (r.details && typeof r.details === "object" ? JSON.stringify(r.details) : null),
    raw: r,
  };
}

export interface PrinterInfo {
  key: string;
  name: string;
  model: string | null;
  connection: string | null;
  isDefault: boolean | null;
  status: string | null;
  capabilities: string[];
  role: string | null;
  language: string | null;
  lastSeenAt: string | null;
}

export function normalizePrinter(r: Rec): PrinterInfo {
  const capsRaw = r.capabilities ?? r.capabilitiesJson;
  let capabilities: string[] = [];
  if (Array.isArray(capsRaw)) capabilities = capsRaw.map(String);
  else if (capsRaw && typeof capsRaw === "object") {
    capabilities = Object.entries(capsRaw as Rec)
      .filter(([, v]) => v === true || (typeof v === "string" && v !== ""))
      .map(([k, v]) => (v === true ? k : `${k}: ${String(v)}`));
  } else if (typeof capsRaw === "string" && capsRaw) {
    try {
      const parsed = JSON.parse(capsRaw) as unknown;
      if (Array.isArray(parsed)) capabilities = parsed.map(String);
      else if (parsed && typeof parsed === "object") {
        capabilities = Object.entries(parsed as Rec)
          .filter(([, v]) => v === true || (typeof v === "string" && v !== ""))
          .map(([k, v]) => (v === true ? k : `${k}: ${String(v)}`));
      }
    } catch {
      capabilities = [capsRaw];
    }
  }
  return {
    key: str(r.key) ?? str(r.id) ?? str(r.name) ?? "",
    name: str(r.name) ?? str(r.key) ?? "",
    model: str(r.model) ?? str(r.driver),
    connection: str(r.connection) ?? str(r.connectionType) ?? str(r.type) ?? str(r.port),
    isDefault: typeof r.isDefault === "boolean" ? r.isDefault : typeof r.default === "boolean" ? r.default : null,
    status: str(r.status) ?? str(r.state),
    capabilities,
    role: str(r.role),
    language: str(r.language),
    lastSeenAt: str(r.lastSeenAt),
  };
}

export interface BridgeStatus {
  connected: boolean;
  version: string | null;
  url: string | null;
  message: string | null;
  printerCount: number | null;
}

export function normalizeBridge(raw: unknown): BridgeStatus {
  const root = asRec(raw);
  const r = asRec(root.bridge ?? root);
  const connected =
    r.connected === true || r.ok === true || String(r.status ?? "").toLowerCase() === "connected" ||
    String(r.status ?? "").toLowerCase() === "online";
  return {
    connected,
    version: str(r.version),
    url: str(r.url) ?? str(r.bridgeUrl),
    message: str(r.message) ?? str(r.error),
    printerCount: numOrNull(r.printerCount) ?? (Array.isArray(r.printers) ? r.printers.length : null),
  };
}

export interface PrintTemplate {
  id: number;
  name: string;
  mode: string | null;
  layout: PrintLayout;
  isDefault: boolean | null;
  createdAt: string | null;
}

export function normalizeTemplate(r: Rec): PrintTemplate {
  let layoutRaw: unknown = r.layout ?? r.layoutJson;
  if (typeof layoutRaw === "string") {
    try {
      layoutRaw = JSON.parse(layoutRaw);
    } catch {
      layoutRaw = {};
    }
  }
  return {
    id: numOrNull(r.id) ?? 0,
    name: str(r.name) ?? "",
    mode: str(r.mode),
    layout: normalizeLayout(layoutRaw),
    isDefault: typeof r.isDefault === "boolean" ? r.isDefault : null,
    createdAt: str(r.createdAt),
  };
}

/** QR content toggle keys the settings form knows how to label. */
export const QR_SETTING_KEYS = [
  "includeNfs",
  "includeName",
  "includeSku",
  "includeBarcode",
  "includePrice",
  "includeVariant",
  "includeUrl",
] as const;
export type QrSettingKey = (typeof QR_SETTING_KEYS)[number];

export interface CodesSettings {
  qr: Partial<Record<QrSettingKey, boolean>>;
  bridgeUrl: string;
  bridgeTokenSet: boolean | null;
  /** Full raw payload so unknown fields survive a PUT round-trip. */
  raw: Rec;
  qrRaw: Rec;
}

export function normalizeSettings(raw: unknown): CodesSettings {
  const root = asRec(raw);
  const r = asRec(root.settings ?? root);
  const qrRaw = asRec(r.qr ?? r.qrContent ?? r.qrSettings);
  const qr: Partial<Record<QrSettingKey, boolean>> = {};
  for (const k of QR_SETTING_KEYS) {
    if (typeof qrRaw[k] === "boolean") qr[k] = qrRaw[k] as boolean;
    else if (typeof r[k] === "boolean") qr[k] = r[k] as boolean;
  }
  if (Object.keys(qr).length === 0) {
    // No recognisable toggles came back — offer the standard set, NFS on.
    qr.includeNfs = true;
    qr.includeName = false;
    qr.includeSku = false;
    qr.includePrice = false;
    qr.includeBarcode = false;
  }
  return {
    qr,
    bridgeUrl: str(r.bridgeUrl) ?? str(asRec(r.bridge).url) ?? "",
    bridgeTokenSet:
      typeof r.bridgeTokenSet === "boolean"
        ? r.bridgeTokenSet
        : typeof r.tokenSet === "boolean"
          ? r.tokenSet
          : null,
    raw: r,
    qrRaw,
  };
}

/** Stable signature of a job payload, used to reuse an idempotency key on retry. */
export function jobSignature(payload: unknown): string {
  return JSON.stringify(payload);
}
