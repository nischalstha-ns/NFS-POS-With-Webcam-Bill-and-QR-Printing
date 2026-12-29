// Inventory operations client helpers (INV-002..005, FEATURE-003):
// stock movements, low-stock thresholds, damaged stock, physical counts,
// reorder suggestions. Pure functions are unit-tested; fetchers hit the
// backend routes in backend/src/routes/products.js.
import { api } from "./api.ts";

export interface StockMovement {
  id: number;
  productId: number | null;
  productName: string;
  variantId: number | null;
  variantLabel: string | null;
  type: string;
  quantityDelta: number;
  previousStock: number;
  newStock: number;
  previousVariantStock: number | null;
  newVariantStock: number | null;
  damagedDelta: number;
  reason: string | null;
  referenceType: string | null;
  referenceId: number | null;
  referenceLabel: string | null;
  userName: string | null;
  createdAt: string;
}

export interface LowStockRow {
  productId: number;
  name: string;
  barcode: string;
  stock: number;
  threshold: number;
  variantId: number | null;
  variantLabel: string | null;
  reorderPoint: number;
  damagedStock: number;
}

export interface DamagedRow {
  productId: number;
  name: string;
  variantId: number | null;
  variantLabel: string | null;
  damagedStock: number;
  stock: number;
  valueAtCost: number;
}

export interface ReorderSuggestion {
  productId: number;
  name: string;
  stock: number;
  reorderPoint: number;
  supplierName: string | null;
  soldInWindow: number;
  dailyVelocity: number;
  daysOfCover: number | null;
  suggestedQty: number;
  estimatedCost: number;
}

export interface StockCountLine {
  id: number;
  productId: number | null;
  productName: string;
  variantId: number | null;
  variantLabel: string | null;
  expectedStock: number;
  countedStock: number | null;
  discrepancy: number | null;
  applied: boolean;
}

export interface StockCountSession {
  id: number;
  name: string | null;
  status: "OPEN" | "COMPLETED" | "CANCELLED";
  createdByName: string | null;
  createdAt: string;
  lines: StockCountLine[];
  countedLines: number;
  discrepancyLines: number;
  adjustedLines?: number;
}

/** Signed delta label, e.g. +5 / −2 (ASCII hyphen for screen readers). */
export function deltaLabel(delta: number): string {
  if (delta > 0) return `+${delta}`;
  return `${delta}`;
}

/** Discrepancy for a count line before the server computes it. */
export function discrepancyOf(expected: number, counted: number | null): number | null {
  if (counted == null || Number.isNaN(counted)) return null;
  return Math.round((counted - expected) * 1000) / 1000;
}

/** Parse a threshold input: empty = shop default (null), else >= 0. */
export function parseThreshold(raw: string): number | null | undefined {
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  const n = Number(trimmed);
  if (!Number.isFinite(n) || n < 0) return undefined;
  return n;
}

export const fetchMovements = (params: { productId?: number; type?: string; limit?: number } = {}) => {
  const q = new URLSearchParams();
  if (params.productId) q.set("productId", String(params.productId));
  if (params.type) q.set("type", params.type);
  q.set("limit", String(params.limit ?? 100));
  return api.get<{ movements: StockMovement[]; total: number }>(`/products/movements?${q}`);
};

export const fetchLowStock = () =>
  api.get<{ threshold: number; rows: LowStockRow[]; count: number }>("/products/low-stock");

export const fetchDamaged = () =>
  api.get<{ rows: DamagedRow[]; totalUnits: number; totalValueAtCost: number }>("/products/damaged");

export const fetchReorderSuggestions = () =>
  api.get<{ suggestions: ReorderSuggestion[]; count: number }>("/products/reorder-suggestions");
