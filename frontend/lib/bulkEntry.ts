// Pure logic for Fast Bulk Product Entry (no DOM/React): grid rows, the
// size/color matrix generator, paste/CSV parsing with header mapping, and
// per-row validation. BulkAddPanel owns rendering/focus; this decides data.

export interface BulkRow {
  name: string;
  category: string;
  supplier: string;
  size: string;
  color: string;
  purchasePrice: string;
  sellingPrice: string;
  stock: string;
}

export const BULK_COLUMNS = [
  "name",
  "category",
  "supplier",
  "size",
  "color",
  "purchasePrice",
  "sellingPrice",
  "stock",
] as const;
export type BulkColumn = (typeof BULK_COLUMNS)[number];

export const emptyBulkRow = (defaults: Partial<BulkRow> = {}): BulkRow => ({
  name: "",
  category: "",
  supplier: "",
  size: "",
  color: "",
  purchasePrice: "",
  sellingPrice: "",
  stock: "1",
  ...defaults,
});

export const isBlankRow = (r: BulkRow) =>
  !r.name.trim() && !r.sellingPrice.trim() && !r.size.trim() && !r.color.trim();

/** Next row after Enter: category/supplier/prices carried, name/size/color fresh. */
export function nextRowDefaults(prev: BulkRow): BulkRow {
  return emptyBulkRow({
    category: prev.category,
    supplier: prev.supplier,
    purchasePrice: prev.purchasePrice,
    sellingPrice: prev.sellingPrice,
    stock: prev.stock || "1",
  });
}

export interface MatrixInput {
  name: string;
  category: string;
  supplier: string;
  sizes: string; // "S, M, L" or "S M L"
  colors: string; // "Red, Blue"
  purchasePrice: string;
  sellingPrice: string;
  stockEach: string;
}

const splitList = (s: string) =>
  [...new Set(s.split(/[,\n]/).map((v) => v.trim()).filter(Boolean))];

/** One item + sizes × colors -> variant rows (S/M/L × Red/Blue = 6 rows). */
export function matrixRows(input: MatrixInput): BulkRow[] {
  const sizes = splitList(input.sizes);
  const colors = splitList(input.colors);
  const sizeList = sizes.length ? sizes : [""];
  const colorList = colors.length ? colors : [""];
  const rows: BulkRow[] = [];
  for (const size of sizeList)
    for (const color of colorList)
      rows.push(
        emptyBulkRow({
          name: input.name.trim(),
          category: input.category,
          supplier: input.supplier,
          size,
          color,
          purchasePrice: input.purchasePrice,
          sellingPrice: input.sellingPrice,
          stock: input.stockEach || "1",
        })
      );
  return rows;
}

const HEADER_ALIASES: Record<string, BulkColumn> = {
  name: "name", product: "name", product_name: "name", item: "name", item_name: "name",
  category: "category", cat: "category",
  supplier: "supplier", supplier_name: "supplier", vendor: "supplier",
  size: "size", color: "color", colour: "color",
  purchase_price: "purchasePrice", purchase: "purchasePrice", cost: "purchasePrice", cost_price: "purchasePrice", buy_price: "purchasePrice",
  selling_price: "sellingPrice", selling: "sellingPrice", price: "sellingPrice", mrp: "sellingPrice", sale_price: "sellingPrice",
  stock: "stock", qty: "stock", quantity: "stock", pieces: "stock", pcs: "stock",
};

const normHeader = (h: string) => h.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");

/** Split one delimited line, honoring simple double-quoted cells. */
function splitLine(line: string, delim: string): string[] {
  const cells: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delim) { cells.push(cur.trim()); cur = ""; }
    else cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

export interface ParsedPaste {
  rows: BulkRow[];
  /** header -> column mapping actually used (empty when positional). */
  mapping: { header: string; column: BulkColumn }[];
  hadHeader: boolean;
}

/**
 * Parse pasted Excel/Sheets text or CSV content into grid rows.
 * Tab-delimited (Sheets/Excel paste) or comma (CSV). A header row naming
 * known columns (name, mrp, qty, size, color…) maps columns by name;
 * otherwise columns are positional in grid order.
 */
export function parsePaste(text: string): ParsedPaste {
  const lines = text.replace(/\r\n?/g, "\n").split("\n").filter((l) => l.trim() !== "");
  if (lines.length === 0) return { rows: [], mapping: [], hadHeader: false };
  const delim = lines[0].includes("\t") ? "\t" : ",";
  const first = splitLine(lines[0], delim);
  const mapped = first.map((h) => HEADER_ALIASES[normHeader(h)]);
  const hadHeader = mapped.filter(Boolean).length >= 2 && mapped.includes("name");
  const mapping = hadHeader
    ? first.flatMap((header, i) => (mapped[i] ? [{ header, column: mapped[i] }] : []))
    : [];
  const dataLines = hadHeader ? lines.slice(1) : lines;
  const rows = dataLines.map((line) => {
    const cells = splitLine(line, delim);
    const row = emptyBulkRow();
    if (hadHeader) {
      mapped.forEach((col, i) => {
        if (col) row[col] = cells[i] ?? "";
      });
    } else {
      BULK_COLUMNS.forEach((col, i) => {
        row[col] = cells[i] ?? "";
      });
    }
    if (!row.stock) row.stock = "1";
    return row;
  });
  return { rows, mapping, hadHeader };
}

export interface RowIssue {
  row: number; // 1-based grid row
  kind: "error" | "warning";
  message: string;
}

/** Inline validation mirroring the server, plus duplicate-name warnings. */
export function validateRows(rows: BulkRow[], existingNames: ReadonlySet<string> = new Set()): RowIssue[] {
  const issues: RowIssue[] = [];
  const seenVariant = new Set<string>();
  const seenPlain = new Map<string, number>();
  rows.forEach((r, i) => {
    const row = i + 1;
    if (isBlankRow(r)) return;
    if (!r.name.trim()) issues.push({ row, kind: "error", message: "name" });
    const sell = Number(r.sellingPrice.replace(/,/g, ""));
    if (!r.sellingPrice.trim() || !Number.isFinite(sell) || sell < 0)
      issues.push({ row, kind: "error", message: "sellingPrice" });
    const buy = r.purchasePrice.trim() ? Number(r.purchasePrice.replace(/,/g, "")) : 0;
    if (!Number.isFinite(buy) || buy < 0) issues.push({ row, kind: "error", message: "purchasePrice" });
    const stock = r.stock.trim() ? Number(r.stock) : 0;
    if (!Number.isFinite(stock) || stock < 0) issues.push({ row, kind: "error", message: "stock" });
    if (r.size.trim() || r.color.trim()) {
      const key = [r.name, r.size, r.color].join("|").toLowerCase();
      if (seenVariant.has(key)) issues.push({ row, kind: "error", message: "duplicateVariant" });
      seenVariant.add(key);
    } else if (r.name.trim()) {
      const key = r.name.trim().toLowerCase();
      if (seenPlain.has(key)) issues.push({ row, kind: "warning", message: "duplicateName" });
      seenPlain.set(key, row);
    }
    if (r.name.trim() && existingNames.has(r.name.trim().toLowerCase()))
      issues.push({ row, kind: "warning", message: "existingName" });
  });
  return issues;
}

/** Rows ready to send: non-blank, numbers parsed. */
export function rowsToPayload(rows: BulkRow[]) {
  return rows
    .filter((r) => !isBlankRow(r))
    .map((r) => ({
      name: r.name.trim(),
      category: r.category.trim(),
      supplier: r.supplier.trim(),
      size: r.size.trim(),
      color: r.color.trim(),
      purchasePrice: r.purchasePrice.trim() ? Number(r.purchasePrice.replace(/,/g, "")) : 0,
      sellingPrice: Number(r.sellingPrice.replace(/,/g, "")),
      stock: r.stock.trim() ? Number(r.stock) : 0,
    }));
}
