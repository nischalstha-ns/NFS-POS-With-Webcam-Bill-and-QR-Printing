// Pure logic for fast product entry (no DOM, no React) so the MRU ordering,
// last-chosen prefill and Enter-to-advance rules can be unit-tested
// (see test/product-entry.test.ts). ProductModal / inventory page own focus,
// rendering and side effects; this module only decides ordering and what a
// key means.
//
// MRU ("most recently used") lists + last-chosen defaults are persisted per
// user/device in localStorage by the thin wrappers at the bottom. There is
// no brand field on a product today, so "brand" is supported by the store
// shape but nothing records it yet — wiring a future brand picker is then
// just another recordUse/orderByMru call.

export type MruKind = "category" | "brand" | "supplier" | "unit" | "tax" | "product";

export const MRU_KINDS: readonly MruKind[] = ["category", "brand", "supplier", "unit", "tax", "product"];

/** How many recent values are kept per kind (dropdowns stay scannable). */
export const MRU_CAP = 8;

export interface LastChosen {
  category?: string;
  brand?: string;
  unit?: string;
  supplierId?: number | null;
  taxRate?: number;
}

export interface ProductEntryPrefs {
  version: 1;
  mru: Record<MruKind, string[]>;
  last: LastChosen;
}

export function emptyPrefs(): ProductEntryPrefs {
  return {
    version: 1,
    mru: { category: [], brand: [], supplier: [], unit: [], tax: [], product: [] },
    last: {},
  };
}

/**
 * Put `value` at the front of an MRU list: trimmed, blanks ignored,
 * case-insensitive de-dupe (the newest casing wins), capped. Returns a new
 * list; the input is never mutated.
 */
export function recordMru(list: readonly string[], value: string, cap = MRU_CAP): string[] {
  const trimmed = value.trim();
  if (!trimmed) return [...list];
  const rest = list.filter((v) => v.trim().toLowerCase() !== trimmed.toLowerCase());
  return [trimmed, ...rest].slice(0, Math.max(0, cap));
}

export interface RecordUseInput {
  category?: string | null;
  brand?: string | null;
  unit?: string | null;
  supplierId?: number | null;
  taxRate?: number | null;
  /** Product just saved (name) — feeds a future recent-products picker. */
  productName?: string | null;
}

/**
 * Fold one saved product into the prefs: every non-blank choice becomes the
 * most-recent for its kind and the last-chosen default for the next product.
 * A cleared supplier (null) is remembered too — "none" was the choice.
 */
export function recordUse(prefs: ProductEntryPrefs, used: RecordUseInput): ProductEntryPrefs {
  const next: ProductEntryPrefs = {
    version: 1,
    mru: { ...prefs.mru },
    last: { ...prefs.last },
  };
  // Clearing a field is also a choice: it clears the remembered default
  // (but the value stays in the recent list for the dropdown).
  if (used.category !== undefined) {
    if (used.category?.trim()) next.mru.category = recordMru(next.mru.category, used.category);
    next.last.category = used.category?.trim() || undefined;
  }
  if (used.brand !== undefined) {
    if (used.brand?.trim()) next.mru.brand = recordMru(next.mru.brand, used.brand);
    next.last.brand = used.brand?.trim() || undefined;
  }
  if (used.unit !== undefined) {
    if (used.unit?.trim()) next.mru.unit = recordMru(next.mru.unit, used.unit);
    next.last.unit = used.unit?.trim() || undefined;
  }
  if (used.supplierId !== undefined) {
    next.last.supplierId = used.supplierId;
    if (used.supplierId != null) next.mru.supplier = recordMru(next.mru.supplier, String(used.supplierId));
  }
  if (used.taxRate != null && Number.isFinite(used.taxRate)) {
    next.mru.tax = recordMru(next.mru.tax, String(used.taxRate));
    next.last.taxRate = used.taxRate;
  }
  if (used.productName?.trim()) {
    next.mru.product = recordMru(next.mru.product, used.productName);
  }
  return next;
}

/**
 * Order options with MRU values first (in MRU order), the rest in their
 * original order. Matching is case-insensitive on the option value; MRU
 * values with no matching option (deleted supplier, renamed category) are
 * skipped, never invented as options.
 */
export function orderByMru<T>(options: readonly T[], mru: readonly string[], getValue: (o: T) => string): T[] {
  if (mru.length === 0) return [...options];
  const rank = new Map(mru.map((v, i) => [v.trim().toLowerCase(), i]));
  const recent: { option: T; rank: number }[] = [];
  const rest: T[] = [];
  for (const option of options) {
    const r = rank.get(getValue(option).trim().toLowerCase());
    if (r === undefined) rest.push(option);
    else recent.push({ option, rank: r });
  }
  recent.sort((a, b) => a.rank - b.rank);
  return [...recent.map((r) => r.option), ...rest];
}

/** Is this option value one of the recent ones (for a "Recent" badge)? */
export function isRecent(value: string, mru: readonly string[]): boolean {
  const v = value.trim().toLowerCase();
  return !!v && mru.some((m) => m.trim().toLowerCase() === v);
}

/**
 * Type-to-filter for dropdowns: prefix matches first, then substring
 * matches, each group keeping its incoming (MRU-first) order. An empty
 * query returns everything unchanged.
 */
export function filterOptions<T>(options: readonly T[], query: string, getLabel: (o: T) => string): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...options];
  const prefix: T[] = [];
  const substring: T[] = [];
  for (const option of options) {
    const label = getLabel(option).toLowerCase();
    if (label.startsWith(q)) prefix.push(option);
    else if (label.includes(q)) substring.push(option);
  }
  return [...prefix, ...substring];
}

/**
 * Merge remembered defaults into current form values without ever
 * overwriting a field the user has already typed in (`dirty`) or a value
 * supplied from elsewhere (`provided`, e.g. an online-lookup prefill).
 */
export function mergeNonDirty<T extends Record<string, unknown>>(
  current: T,
  defaults: Partial<T>,
  dirty: Partial<Record<keyof T, boolean>> = {},
  provided: Partial<Record<keyof T, boolean>> = {}
): T {
  const next = { ...current };
  for (const key of Object.keys(defaults) as (keyof T)[]) {
    if (defaults[key] === undefined) continue;
    if (dirty[key] || provided[key]) continue;
    next[key] = defaults[key] as T[keyof T];
  }
  return next;
}

/** Defaults for the next blank add-product form, from last-chosen values. */
export function lastChosenDefaults(last: LastChosen): {
  category?: string;
  unit?: string;
  supplierId?: number | null;
  taxRate?: number;
} {
  const defaults: ReturnType<typeof lastChosenDefaults> = {};
  if (last.category) defaults.category = last.category;
  if (last.unit) defaults.unit = last.unit;
  if (last.supplierId !== undefined) defaults.supplierId = last.supplierId;
  if (last.taxRate !== undefined) defaults.taxRate = last.taxRate;
  return defaults;
}

// ---------- Enter-to-advance ----------

export type EntryFieldKind = "text" | "number" | "select" | "combobox" | "textarea" | "button" | "checkbox" | "other";

export type EnterAction = "advance" | "submit" | "select-highlight" | "none";

export interface EnterContext {
  key: string;
  shiftKey?: boolean;
  /** IME composition in progress — Enter confirms the composition. */
  composing?: boolean;
  fieldKind: EntryFieldKind;
  /** A dropdown popup is open over this field. */
  dropdownOpen?: boolean;
  /** …and an option is highlighted in it. */
  hasHighlight?: boolean;
  /** This is the last field in the logical entry order. */
  isFinal?: boolean;
}

/**
 * What Enter means in the add-product form. Enter walks the fields in
 * logical order and submits only from the final field; inside an open
 * dropdown it selects the highlighted option instead (the next Enter then
 * advances). Textareas keep Enter for newlines, buttons keep native
 * activation, checkboxes keep Space-to-toggle, and Shift+Enter / IME
 * composition are never claimed.
 */
export function decideEnter(ctx: EnterContext): EnterAction {
  if (ctx.key !== "Enter" || ctx.shiftKey || ctx.composing) return "none";
  if (ctx.fieldKind === "textarea" || ctx.fieldKind === "button" || ctx.fieldKind === "checkbox" || ctx.fieldKind === "other") {
    return "none";
  }
  if (ctx.dropdownOpen && ctx.hasHighlight) return "select-highlight";
  return ctx.isFinal ? "submit" : "advance";
}

/**
 * Index of the next enabled entry field after `current`, or -1 when there
 * is none (the caller then treats Enter as submit). Disabled fields (e.g.
 * discount value with no discount type, stock owned by variants) are
 * skipped.
 */
export function nextEntryIndex(current: number, disabled: readonly boolean[]): number {
  for (let i = current + 1; i < disabled.length; i++) {
    if (!disabled[i]) return i;
  }
  return -1;
}

// ---------- inventory list ordering ----------

export interface DatedProduct {
  id: number;
  createdAt: string;
}

/**
 * Newest entries first for the inventory list (the API returns name order,
 * which buries the product you just added). Invalid/missing dates sink to
 * the bottom; id breaks ties so the order is stable.
 */
export function sortNewestFirst<T extends DatedProduct>(items: readonly T[]): T[] {
  const time = (p: T) => {
    const t = Date.parse(p.createdAt);
    return Number.isFinite(t) ? t : 0;
  };
  return [...items].sort((a, b) => time(b) - time(a) || b.id - a.id);
}

// ---------- persistence (per user/device, localStorage) ----------

export function prefsStorageKey(userId?: number | null): string {
  return `nfs-pos-product-entry:v1:${userId ?? "anon"}`;
}

/** Parse stored prefs defensively — corrupt/foreign data yields empty prefs. */
export function parsePrefs(raw: string | null | undefined): ProductEntryPrefs {
  if (!raw) return emptyPrefs();
  try {
    const data = JSON.parse(raw) as Partial<ProductEntryPrefs> | null;
    if (!data || typeof data !== "object") return emptyPrefs();
    const prefs = emptyPrefs();
    for (const kind of MRU_KINDS) {
      const list = (data.mru as Record<string, unknown> | undefined)?.[kind];
      if (Array.isArray(list)) {
        prefs.mru[kind] = list.filter((v): v is string => typeof v === "string" && !!v.trim()).slice(0, MRU_CAP);
      }
    }
    const last = (data.last ?? {}) as LastChosen;
    if (typeof last.category === "string" && last.category.trim()) prefs.last.category = last.category;
    if (typeof last.brand === "string" && last.brand.trim()) prefs.last.brand = last.brand;
    if (typeof last.unit === "string" && last.unit.trim()) prefs.last.unit = last.unit;
    if (last.supplierId === null || (typeof last.supplierId === "number" && Number.isFinite(last.supplierId))) {
      prefs.last.supplierId = last.supplierId;
    }
    if (typeof last.taxRate === "number" && Number.isFinite(last.taxRate)) prefs.last.taxRate = last.taxRate;
    return prefs;
  } catch {
    return emptyPrefs();
  }
}

export function loadPrefs(userId?: number | null): ProductEntryPrefs {
  try {
    return parsePrefs(globalThis.localStorage?.getItem(prefsStorageKey(userId)));
  } catch {
    return emptyPrefs(); // private mode / storage disabled — entry still works
  }
}

export function savePrefs(prefs: ProductEntryPrefs, userId?: number | null): void {
  try {
    globalThis.localStorage?.setItem(prefsStorageKey(userId), JSON.stringify(prefs));
  } catch {
    // Non-fatal: MRU is a convenience, never a reason to fail a save.
  }
}
