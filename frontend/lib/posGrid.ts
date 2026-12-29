// POS product-grid logic (area 2): pure filtering / sorting / quick-access /
// responsive-column / keyboard math so it is unit-testable without a browser.
// No checkout or payment logic lives here — adding to the cart stays with the
// POS page's addToCart (variant + serial prompts included).

import type { Product, ProductVariant } from "./types";

export type GridViewMode = "grid" | "list";
/** "all" = whole catalog; the rest are quick-access tabs. */
export type QuickTab = "all" | "recent" | "frequent" | "favorites";
/** "relevance" preserves input order (catalog name order / quick-tab rank). */
export type GridSort = "relevance" | "price-asc" | "price-desc" | "name" | "stock-desc";

export interface GridPrefs {
  view: GridViewMode;
  sort: GridSort;
  inStockOnly: boolean;
  tab: QuickTab;
}

export const DEFAULT_GRID_PREFS: GridPrefs = {
  view: "grid",
  sort: "relevance",
  inStockOnly: false,
  tab: "all",
};

/** Render cap for large catalogs; "Show more" raises it by this step. */
export const GRID_PAGE_SIZE = 48;

export function gridStorageKey(userId: number | string | null | undefined): string {
  return `nfs-pos-grid:${userId ?? "anon"}`;
}
export function favoritesStorageKey(userId: number | string | null | undefined): string {
  return `nfs-pos-favorites:${userId ?? "anon"}`;
}

const VIEWS: GridViewMode[] = ["grid", "list"];
const SORTS: GridSort[] = ["relevance", "price-asc", "price-desc", "name", "stock-desc"];
const TABS: QuickTab[] = ["all", "recent", "frequent", "favorites"];

/** Defensive parse of persisted prefs: anything malformed falls back. */
export function parseGridPrefs(raw: string | null | undefined): GridPrefs {
  if (!raw) return { ...DEFAULT_GRID_PREFS };
  try {
    const data = JSON.parse(raw) as Partial<GridPrefs> | null;
    if (!data || typeof data !== "object") return { ...DEFAULT_GRID_PREFS };
    return {
      view: VIEWS.includes(data.view as GridViewMode) ? (data.view as GridViewMode) : DEFAULT_GRID_PREFS.view,
      sort: SORTS.includes(data.sort as GridSort) ? (data.sort as GridSort) : DEFAULT_GRID_PREFS.sort,
      inStockOnly: data.inStockOnly === true,
      tab: TABS.includes(data.tab as QuickTab) ? (data.tab as QuickTab) : DEFAULT_GRID_PREFS.tab,
    };
  } catch {
    return { ...DEFAULT_GRID_PREFS };
  }
}

export function serializeGridPrefs(prefs: GridPrefs): string {
  return JSON.stringify(parseGridPrefs(JSON.stringify(prefs)));
}

/** Defensive parse of persisted favorite product ids (deduped, positive ints). */
export function parseFavorites(raw: string | null | undefined): number[] {
  if (!raw) return [];
  try {
    const data: unknown = JSON.parse(raw);
    if (!Array.isArray(data)) return [];
    return [...new Set(data.filter((n): n is number => Number.isInteger(n) && (n as number) > 0))];
  } catch {
    return [];
  }
}

export function toggleFavorite(favorites: number[], productId: number): number[] {
  return favorites.includes(productId)
    ? favorites.filter((id) => id !== productId)
    : [productId, ...favorites];
}

/**
 * Display stock: variant products carry stock per size/color, so the card
 * shows the sum across variants; plain products use their own stock.
 */
export function displayStock(product: Product): number {
  if (product.variants && product.variants.length > 0)
    return product.variants.reduce((sum, v) => sum + (v.stock || 0), 0);
  return product.stock;
}

export type StockState = "out" | "low" | "in";

/** Low = at/below the shop threshold (or the product reorder point if higher). */
export function stockState(product: Product, lowStockThreshold = 5): StockState {
  const stock = displayStock(product);
  if (stock <= 0) return "out";
  const threshold = Math.max(lowStockThreshold || 0, product.reorderPoint || 0);
  return threshold > 0 && stock <= threshold ? "low" : "in";
}

/** Distinct non-empty categories, alphabetical (case-insensitive dedupe). */
export function categoriesOf(products: Product[]): string[] {
  const seen = new Map<string, string>();
  for (const p of products) {
    const c = (p.category ?? "").trim();
    if (c && !seen.has(c.toLowerCase())) seen.set(c.toLowerCase(), c);
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}

const norm = (v: unknown) => String(v ?? "").trim().toLowerCase();

/**
 * Client-side match over the already-loaded catalog: name, barcode, SKU,
 * NFS code, category, variant size/color/custom/barcode — and `brand` if a
 * future API ever sends one (the Product model has no brand field today;
 * brand only exists on online-lookup suggestions). Every query token must
 * match somewhere, mirroring the server pos-search token rule.
 */
export function matchesQuery(product: Product, query: string): boolean {
  const tokens = norm(query).split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return true;
  const brand = (product as Product & { brand?: string | null }).brand;
  const haystack = [
    product.name,
    product.barcode,
    product.sku,
    product.nfsCode,
    product.category,
    brand,
    ...(product.variants ?? []).flatMap((v) => [v.size, v.color, v.customName, v.customValue, v.barcode]),
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return tokens.every((t) => haystack.includes(t));
}

export interface GridFilter {
  query?: string;
  /** Exact category (case-insensitive); null/"" = all categories. */
  category?: string | null;
  inStockOnly?: boolean;
  allowNegativeStock?: boolean;
  sort?: GridSort;
  /**
   * Quick-access restriction + rank: when set, only these product ids are
   * shown, in this order (unless a price/name/stock sort overrides order).
   */
  orderedIds?: number[] | null;
}

/** Lowest effective shelf price across variants (for sort + "from" label). */
export function minPrice(product: Product): number {
  const prices = [product.sellingPrice, ...(product.variants ?? []).map((v) => v.sellingPrice ?? product.sellingPrice)];
  return Math.min(...prices);
}

export function filterProducts(products: Product[], filter: GridFilter = {}): Product[] {
  const { query = "", category = null, inStockOnly = false, allowNegativeStock = false, sort = "relevance", orderedIds = null } = filter;
  let rows = products;
  if (orderedIds) {
    const rank = new Map(orderedIds.map((id, i) => [id, i]));
    rows = rows.filter((p) => rank.has(p.id));
    if (sort === "relevance") rows = [...rows].sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0));
  }
  const cat = norm(category);
  rows = rows.filter(
    (p) =>
      matchesQuery(p, query) &&
      (!cat || norm(p.category) === cat) &&
      (!inStockOnly || allowNegativeStock || displayStock(p) > 0)
  );
  if (sort === "relevance" && norm(query))
    return [...rows].sort(
      (a, b) => searchRank(a, query) - searchRank(b, query) || a.name.localeCompare(b.name) || a.id - b.id
    );
  switch (sort) {
    case "price-asc":
      return [...rows].sort((a, b) => minPrice(a) - minPrice(b) || a.name.localeCompare(b.name) || a.id - b.id);
    case "price-desc":
      return [...rows].sort((a, b) => minPrice(b) - minPrice(a) || a.name.localeCompare(b.name) || a.id - b.id);
    case "name":
      return [...rows].sort((a, b) => a.name.localeCompare(b.name) || a.id - b.id);
    case "stock-desc":
      return [...rows].sort((a, b) => displayStock(b) - displayStock(a) || a.name.localeCompare(b.name) || a.id - b.id);
    default:
      return rows;
  }
}

/**
 * Split the existing empty-query pos-search suggestions into quick-access
 * id lists. The endpoint returns frequent first, then recent (deduped,
 * capped at the requested limit), each row tagged with matchKind.
 */
export function quickAccessIds(
  suggestions: { id: number; matchKind?: string }[] | null | undefined
): { recent: number[]; frequent: number[] } {
  const recent: number[] = [];
  const frequent: number[] = [];
  for (const s of suggestions ?? []) {
    if (s.matchKind === "frequent" && !frequent.includes(s.id)) frequent.push(s.id);
    else if (s.matchKind === "recent" && !recent.includes(s.id)) recent.push(s.id);
  }
  return { recent, frequent };
}

/**
 * Distinct empty states so the cashier knows what to do next:
 * error (load failed) > no-products (catalog empty) > unavailable
 * (everything filtered out by stock/category/tab) > no-match (search miss).
 */
export type GridEmptyState = "error" | "no-products" | "unavailable" | "no-match" | null;

export function gridEmptyState(opts: {
  isError: boolean;
  catalogCount: number;
  resultCount: number;
  query?: string;
  hasActiveFilter?: boolean;
}): GridEmptyState {
  if (opts.resultCount > 0) return null;
  if (opts.isError) return "error";
  if (opts.catalogCount === 0) return "no-products";
  if ((opts.query ?? "").trim()) return "no-match";
  if (opts.hasActiveFilter) return "unavailable";
  return "no-products";
}

/**
 * Responsive column count for the center workspace width (not the whole
 * viewport — the checkout sidebar eats the right side on desktop):
 * >=960px: 4, >=640: 3, >=340: 2 (phones), below: 1.
 * List view is always 1.
 */
export function gridColumns(containerWidth: number, view: GridViewMode = "grid"): number {
  if (view === "list") return 1;
  if (!Number.isFinite(containerWidth) || containerWidth <= 0) return 2;
  if (containerWidth >= 960) return 4;
  if (containerWidth >= 640) return 3;
  if (containerWidth >= 340) return 2;
  return 1;
}

/** Tailwind classes matching gridColumns breakpoints (container queries). */
export const GRID_COLS_CLASS =
  "grid-cols-1 @min-[340px]:grid-cols-2 @min-[640px]:grid-cols-3 @min-[960px]:grid-cols-4";

/**
 * Arrow-key movement inside the grid. Left/Right step one card (clamped,
 * no wrap into the next row's start/end confusion), Up/Down step one row.
 * Returns the same index when the move would leave the grid.
 */
export function nextGridIndex(current: number, key: string, count: number, columns: number): number {
  if (count <= 0) return -1;
  const cols = Math.max(1, columns);
  const cur = Math.min(Math.max(current, 0), count - 1);
  switch (key) {
    case "ArrowRight":
      return Math.min(cur + 1, count - 1);
    case "ArrowLeft":
      return Math.max(cur - 1, 0);
    case "ArrowDown":
      return cur + cols < count ? cur + cols : cur;
    case "ArrowUp":
      return cur - cols >= 0 ? cur - cols : cur;
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return cur;
  }
}

/** Size/color/custom chips for a card, deduped, capped for layout stability. */
export function variantChips(product: Product, cap = 6): { chips: string[]; extra: number } {
  const chips: string[] = [];
  for (const v of product.variants ?? []) {
    for (const part of [v.size, v.color, v.customValue]) {
      const label = (part ?? "").trim();
      if (label && !chips.some((c) => c.toLowerCase() === label.toLowerCase())) chips.push(label);
    }
  }
  return { chips: chips.slice(0, cap), extra: Math.max(0, chips.length - cap) };
}

/**
 * Search relevance inside the product grid (report 62): exact code beats a
 * name-prefix, which beats a name-contains, variant size/color, then
 * category/other token matches — so the first highlighted card is the one
 * the cashier most likely means.
 */
export function searchRank(product: Product, query: string): number {
  const q = norm(query);
  if (!q) return 5;
  if (exactCodeMatch([product], q)) return 0;
  const name = norm(product.name);
  if (name.startsWith(q)) return 1;
  if (name.includes(q)) return 2;
  const variantText = (product.variants ?? [])
    .flatMap((v) => [v.size, v.color, v.customName, v.customValue])
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  if (variantText.includes(q)) return 3;
  if (norm(product.category).includes(q)) return 4;
  return 5;
}

/**
 * Exact barcode / SKU / NFS code / variant-barcode match for Enter and
 * scanner-style typed codes. Returns the variant too when the code is a
 * variant barcode, so Enter adds that size/color directly.
 */
export function exactCodeMatch(
  products: Product[],
  query: string
): { product: Product; variant?: ProductVariant } | null {
  const q = norm(query);
  if (!q) return null;
  for (const product of products) {
    const variant = (product.variants ?? []).find((v) => norm(v.barcode) === q);
    if (variant) return { product, variant };
    if ([product.barcode, product.sku, product.nfsCode].some((code) => norm(code) === q))
      return { product };
  }
  return null;
}
