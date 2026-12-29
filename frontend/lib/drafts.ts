// Auto-save drafts: typed work must survive refresh / power cut.
// Pure serialize/parse (testable) + thin localStorage wrappers.
// Used by Bulk Add grid and the single product form; POS cart draft lives
// in lib/cartDraft.ts (already persisted, 24h).
import type { BulkRow } from "./bulkEntry.ts";
import { isBlankRow } from "./bulkEntry.ts";

export const BULK_DRAFT_KEY = "nfs-pos-bulk-draft-v1";
export const PRODUCT_DRAFT_KEY = "nfs-pos-product-draft-v1";
export const DRAFT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // a week of power cuts

export interface BulkDraft {
  version: 1;
  savedAt: number;
  rows: BulkRow[];
}

export function serializeBulkDraft(rows: BulkRow[], now = Date.now()): string {
  return JSON.stringify({ version: 1, savedAt: now, rows } satisfies BulkDraft);
}

/** Parse a stored bulk draft; null when absent/corrupt/expired/all-blank. */
export function parseBulkDraft(raw: string | null, now = Date.now()): BulkDraft | null {
  if (!raw) return null;
  try {
    const data = JSON.parse(raw) as Partial<BulkDraft>;
    if (data.version !== 1 || !Array.isArray(data.rows) || typeof data.savedAt !== "number") return null;
    if (now - data.savedAt > DRAFT_MAX_AGE_MS) return null;
    const rows = data.rows.filter(
      (r): r is BulkRow => !!r && typeof r === "object" && typeof (r as BulkRow).name === "string"
    );
    if (rows.length === 0 || rows.every(isBlankRow)) return null;
    return { version: 1, savedAt: data.savedAt, rows };
  } catch {
    return null;
  }
}

export interface ProductDraft {
  version: 1;
  savedAt: number;
  /** Form values as typed (strings/numbers), keyed by field name. */
  values: Record<string, string | number | boolean | null>;
}

export function serializeProductDraft(values: ProductDraft["values"], now = Date.now()): string {
  return JSON.stringify({ version: 1, savedAt: now, values } satisfies ProductDraft);
}

export function parseProductDraft(raw: string | null, now = Date.now()): ProductDraft | null {
  if (!raw) return null;
  try {
    const data = JSON.parse(raw) as Partial<ProductDraft>;
    if (data.version !== 1 || typeof data.savedAt !== "number" || !data.values || typeof data.values !== "object")
      return null;
    if (now - data.savedAt > DRAFT_MAX_AGE_MS) return null;
    const name = data.values.name;
    if (typeof name !== "string" || !name.trim()) return null; // nothing worth restoring
    return { version: 1, savedAt: data.savedAt, values: data.values };
  } catch {
    return null;
  }
}

// ---- localStorage wrappers (failures non-fatal) ----
function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* storage full/unavailable — typing continues, save still works */
  }
}
function remove(key: string) {
  try {
    localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

export const saveBulkDraft = (rows: BulkRow[]) =>
  rows.some((r) => !isBlankRow(r)) ? write(BULK_DRAFT_KEY, serializeBulkDraft(rows)) : remove(BULK_DRAFT_KEY);
export const loadBulkDraft = () => parseBulkDraft(read(BULK_DRAFT_KEY));
export const clearBulkDraft = () => remove(BULK_DRAFT_KEY);

export const saveProductDraft = (values: ProductDraft["values"]) =>
  write(PRODUCT_DRAFT_KEY, serializeProductDraft(values));
export const loadProductDraft = () => parseProductDraft(read(PRODUCT_DRAFT_KEY));
export const clearProductDraft = () => remove(PRODUCT_DRAFT_KEY);
