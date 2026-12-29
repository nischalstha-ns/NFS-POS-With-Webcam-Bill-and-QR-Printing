"use client";

// POS product grid (area 2): browse-and-tap alternative to scan/search in the
// center workspace. Catalog is server-searched/paginated (audit 66: the
// old limit=2000 load silently hid product 2001+): debounced q, category,
// quick-tab ids, in-stock and sort all go to GET /products?page=, with
// "Showing X of Y" + Load more. Scanner exact lookup stays on /scan.
// Recently/Frequently sold reuse the existing empty-query pos-search
// suggestions (matchKind frequent|recent); Favorites are per-user
// localStorage. Adding always goes through the page's onAdd (= addToCart),
// so variant/serial prompts, stock caps and step-wise Enter are preserved.
// New i18n keys are read through tr() with English fallbacks until the
// integrator adds them to the locale files (see audit report key list).

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { keepPreviousData, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { LayoutGrid, List, PackageSearch, Plus, Star, X } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { useTranslation } from "@/components/I18nProvider";
import { api } from "@/lib/api";
import { flattenPages, pageParams, type Paginated } from "@/lib/pagination";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useProductCategories } from "@/hooks/useProducts";
import { effectivePrice } from "@/lib/quote";
import { productImageSrc } from "@/lib/productImage";
import type { Product } from "@/lib/types";
import type { TranslationKey } from "@/lib/i18n";
import {
  DEFAULT_GRID_PREFS,
  GRID_COLS_CLASS,
  GRID_PAGE_SIZE,
  displayStock,
  favoritesStorageKey,
  gridColumns,
  gridEmptyState,
  gridStorageKey,
  nextGridIndex,
  parseFavorites,
  parseGridPrefs,
  quickAccessIds,
  serializeGridPrefs,
  stockState,
  toggleFavorite,
  variantChips,
  type GridPrefs,
  type GridSort,
  type QuickTab,
} from "@/lib/posGrid";

type Suggestion = Product & { matchKind?: string };

export function ProductGrid({
  userId,
  query,
  money,
  lowStockThreshold,
  allowNegativeStock,
  onAdd,
  searchNode,
  highlightedIndex = -1,
  onHighlightChange,
  onResultsChange,
  onClearSearch,
}: {
  userId: number | string | null | undefined;
  /** Live text from the POS search field; non-empty searches whole catalog. */
  query: string;
  money: (n: number) => string;
  lowStockThreshold?: number;
  allowNegativeStock?: boolean;
  onAdd: (product: Product) => void;
  /** Compact search/barcode field, rendered right-aligned beside the
   *  "Products" heading (report 59) instead of a full-width card above. */
  searchNode?: ReactNode;
  /** Card highlighted by search-field arrows/typing (report 62). */
  highlightedIndex?: number;
  onHighlightChange?: (index: number) => void;
  /** Visible (render-capped) results, so the page Enter adds a grid card. */
  onResultsChange?: (products: Product[]) => void;
  onClearSearch?: () => void;
}) {
  const { t } = useTranslation();
  // Until the integrator lands the new keys, translate() echoes the key back;
  // fall back to the English string (with {param} interpolation) then.
  const tr = useCallback(
    (key: string, fallback: string, params?: Record<string, string | number>) => {
      const value = t(key as TranslationKey, params);
      if (value !== key) return value;
      return params
        ? fallback.replace(/\{(\w+)\}/g, (m, name: string) => (name in params ? String(params[name]) : m))
        : fallback;
    },
    [t]
  );

  const [prefs, setPrefs] = useState<GridPrefs>(DEFAULT_GRID_PREFS);
  const [favorites, setFavorites] = useState<number[]>([]);
  const [category, setCategory] = useState<string | null>(null);
  const [activeIdx, setActiveIdx] = useState(-1);
  const prefsReadyRef = useRef(false);
  useEffect(() => {
    queueMicrotask(() => {
      setPrefs(parseGridPrefs(localStorage.getItem(gridStorageKey(userId))));
      setFavorites(parseFavorites(localStorage.getItem(favoritesStorageKey(userId))));
      prefsReadyRef.current = true;
    });
  }, [userId]);
  useEffect(() => {
    if (prefsReadyRef.current) localStorage.setItem(gridStorageKey(userId), serializeGridPrefs(prefs));
  }, [prefs, userId]);
  const patchPrefs = (patch: Partial<GridPrefs>) => setPrefs((p) => ({ ...p, ...patch }));

  const quick = useQuery({
    queryKey: ["products", "pos-grid-quick"],
    queryFn: () => api.get<{ results: Suggestion[] }>("/products/pos-search?q=&limit=50"),
    staleTime: 30_000,
  });
  const categoriesQ = useProductCategories();
  const categories = categoriesQ.data?.categories ?? [];
  const quickIds = useMemo(() => quickAccessIds(quick.data?.results), [quick.data]);
  const searching = query.trim().length > 0;
  // Debounced server search: typing stays instant in the field, the API
  // is asked once per pause (scanner exact lookup is separate, /scan).
  const debouncedQuery = useDebouncedValue(query.trim(), 200);
  const orderedIds = searching
    ? null
    : prefs.tab === "recent"
      ? quickIds.recent
      : prefs.tab === "frequent"
        ? quickIds.frequent
        : prefs.tab === "favorites"
          ? favorites
          : null;
  // Quick-tab ids must be known before fetching, or an empty ids list
  // would read as "whole catalog". Empty favorites = empty grid, no fetch.
  const tabReady = searching || prefs.tab === "all" || prefs.tab === "favorites" || quick.isSuccess;
  const sortParam =
    prefs.sort === "price-asc" ? "priceAsc"
    : prefs.sort === "price-desc" ? "priceDesc"
    : prefs.sort === "name" ? "name"
    : prefs.sort === "stock-desc" ? "stockDesc"
    : undefined; // relevance: server name order, or ids order on quick tabs

  const catalog = useInfiniteQuery({
    // Under the shared ["products"] prefix so checkout/inventory writes
    // that invalidate products also refresh grid stock.
    queryKey: ["products", "pos-grid", debouncedQuery, searching ? "" : category ?? "", searching ? "search" : prefs.tab, orderedIds?.join(",") ?? "", prefs.inStockOnly, sortParam ?? ""],
    initialPageParam: 1,
    enabled: tabReady && !(orderedIds !== null && orderedIds.length === 0),
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams();
      if (searching) params.set("q", debouncedQuery);
      else if (category) params.set("category", category);
      if (orderedIds?.length) params.set("ids", orderedIds.slice(0, 1000).join(","));
      if (prefs.inStockOnly && !allowNegativeStock) params.set("inStock", "1");
      if (sortParam) params.set("sort", sortParam);
      pageParams(params, pageParam, GRID_PAGE_SIZE);
      return api.get<Paginated<Product>>(`/products?${params.toString()}`);
    },
    getNextPageParam: (last) => (last.hasMore ? last.page + 1 : undefined),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });

  const visible = useMemo(() => flattenPages(catalog.data?.pages), [catalog.data]);
  const total = catalog.data?.pages[catalog.data.pages.length - 1]?.total ?? 0;
  const results = visible;
  const visibleKey = visible.map((prod) => prod.id).join(",");
  useEffect(() => {
    onResultsChange?.(visible);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleKey]);

  const cardRefs = useRef<(HTMLElement | null)[]>([]);
  useEffect(() => {
    if (highlightedIndex >= 0)
      cardRefs.current[highlightedIndex]?.scrollIntoView({ block: "nearest" });
  }, [highlightedIndex, visibleKey]);

  const quickTabError = !searching && (prefs.tab === "recent" || prefs.tab === "frequent") && quick.isError;
  const empty = catalog.isPending && tabReady && !(orderedIds !== null && orderedIds.length === 0)
    ? null
    : gridEmptyState({
        isError: catalog.isError || quickTabError,
        // Filtered/searching empties are "no match", not "no products".
        catalogCount: searching || category || prefs.inStockOnly || prefs.tab !== "all" ? Math.max(total, 1) : total,
        resultCount: results.length,
        query,
        hasActiveFilter: Boolean(category) || prefs.inStockOnly || prefs.tab !== "all",
      });

  // Measured center-workspace width drives keyboard row steps; the CSS
  // container-query classes in GRID_COLS_CLASS use the same breakpoints.
  const containerRef = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState(0);
  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => setContainerWidth(entries[0]?.contentRect.width ?? 0));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const columns = gridColumns(containerWidth, prefs.view);
  const addRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const onGridKeyDown = (e: React.KeyboardEvent) => {
    const target = e.target as HTMLElement;
    const idx = Number(target.dataset.gridIndex);
    if (!Number.isInteger(idx)) return;
    if (["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) {
      e.preventDefault();
      const next = nextGridIndex(idx, e.key, visible.length, columns);
      setActiveIdx(next);
      onHighlightChange?.(next);
      addRefs.current[next]?.focus();
      addRefs.current[next]?.scrollIntoView({ block: "nearest" });
    }
    // Enter/Space: native button activation adds the focused product.
  };

  const toggleFav = (id: number) => {
    setFavorites((prev) => {
      const next = toggleFavorite(prev, id);
      localStorage.setItem(favoritesStorageKey(userId), JSON.stringify(next));
      return next;
    });
  };

  const clearFilters = () => {
    setCategory(null);
    patchPrefs({ inStockOnly: false, tab: "all" });
    onClearSearch?.();
  };

  const tabs: { id: QuickTab; label: string }[] = [
    { id: "all", label: tr("posGrid.tabAll", "All products") },
    { id: "recent", label: tr("posGrid.tabRecent", "Recently sold") },
    { id: "frequent", label: tr("posGrid.tabFrequent", "Frequently sold") },
    { id: "favorites", label: tr("posGrid.tabFavorites", "Favorites") },
  ];

  const emptyText =
    empty === "error"
      ? tr("posGrid.loadError", "Products could not be loaded. Check the connection and try again.")
      : empty === "no-products"
        ? tr("posGrid.noProducts", "No products yet. Add products in Inventory first.")
        : empty === "no-match"
          ? t("pos.noMatch", { query: query.trim() })
          : !searching && prefs.tab === "favorites" && favorites.length === 0
            ? tr("posGrid.noFavorites", "No favorites yet. Tap the star on a product to pin it here.")
            : !searching && (prefs.tab === "recent" || prefs.tab === "frequent") && (orderedIds?.length ?? 0) === 0
              ? tr("posGrid.noSalesYet", "No sales yet — sold products will appear here.")
              : tr("posGrid.unavailable", "No products match these filters. Try clearing the category or stock filter.");

  return (
    <Card className="p-4 sm:p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-foreground">{tr("posGrid.title", "Products")}</h2>
        <div className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-2">
          {searchNode}
          <label className="flex items-center gap-1.5 text-sm text-foreground/70">
            <span className="sr-only">{tr("posGrid.sortLabel", "Sort products")}</span>
            <select
              aria-label={tr("posGrid.sortLabel", "Sort products")}
              value={prefs.sort}
              onChange={(e) => patchPrefs({ sort: e.target.value as GridSort })}
              className="min-h-9 rounded-lg border border-border bg-surface px-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
            >
              <option value="relevance">{tr("posGrid.sortRelevance", "Default order")}</option>
              <option value="price-asc">{tr("posGrid.sortPriceAsc", "Price: low to high")}</option>
              <option value="price-desc">{tr("posGrid.sortPriceDesc", "Price: high to low")}</option>
              <option value="name">{tr("posGrid.sortName", "Name A–Z")}</option>
              <option value="stock-desc">{tr("posGrid.sortStock", "Stock: high to low")}</option>
            </select>
          </label>
          <button
            type="button"
            aria-pressed={prefs.inStockOnly}
            onClick={() => patchPrefs({ inStockOnly: !prefs.inStockOnly })}
            className={`min-h-9 rounded-lg border px-2.5 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${
              prefs.inStockOnly
                ? "border-brand bg-brand-soft text-brand"
                : "border-border text-foreground/70 hover:bg-surface-muted"
            }`}
          >
            {tr("posGrid.inStockOnly", "In stock only")}
          </button>
          <div role="group" aria-label={tr("posGrid.viewLabel", "Product view")} className="flex overflow-hidden rounded-lg border border-border">
            {(
              [
                { id: "grid" as const, Icon: LayoutGrid, label: tr("posGrid.viewGrid", "Grid view") },
                { id: "list" as const, Icon: List, label: tr("posGrid.viewList", "List view") },
              ]
            ).map(({ id, Icon, label }) => (
              <button
                key={id}
                type="button"
                aria-label={label}
                aria-pressed={prefs.view === id}
                onClick={() => patchPrefs({ view: id })}
                className={`flex min-h-9 min-w-9 items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand ${
                  prefs.view === id ? "bg-brand-soft text-brand" : "text-foreground/60 hover:bg-surface-muted"
                }`}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
              </button>
            ))}
          </div>
        </div>
      </div>

      <div role="tablist" aria-label={tr("posGrid.quickTabs", "Quick access")} className="mb-3 flex flex-wrap gap-1.5">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={!searching && prefs.tab === tab.id}
            onClick={() => patchPrefs({ tab: tab.id })}
            className={`min-h-9 rounded-full border px-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${
              !searching && prefs.tab === tab.id
                ? "border-brand bg-brand text-brand-foreground"
                : "border-border text-foreground/70 hover:bg-surface-muted"
            }`}
          >
            {tab.label}
          </button>
        ))}
        {searching && (
          <button
            type="button"
            onClick={() => onClearSearch?.()}
            aria-label={t("pos.clearSearch")}
            className="flex min-h-9 items-center gap-1.5 self-center rounded-full border border-brand bg-brand-soft px-3 text-xs font-medium text-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
          >
            <span role="status">
              {tr("posGrid.searchingAll", "Searching all products for “{query}”", { query: query.trim() })}
            </span>
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}
      </div>

      {categories.length > 0 && (
        <div role="group" aria-label={tr("posGrid.categories", "Categories")} className="mb-3 flex flex-wrap gap-1.5">
          {[null, ...categories].map((c) => (
            <button
              key={c ?? "__all"}
              type="button"
              aria-pressed={!searching && category === c}
              disabled={searching}
              onClick={() => setCategory(c)}
              className={`min-h-8 rounded-full border px-2.5 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${
                !searching && category === c
                  ? "border-brand bg-brand-soft text-brand"
                  : "border-border text-foreground/60 hover:bg-surface-muted"
              } ${searching ? "cursor-not-allowed opacity-40" : ""}`}
            >
              {c ?? tr("posGrid.allCategories", "All categories")}
            </button>
          ))}
        </div>
      )}

      <div ref={containerRef} className="@container">
        {catalog.isPending && visible.length === 0 && tabReady ? (
          <div aria-busy="true" aria-label={t("pos.searching")} className={`grid gap-3 ${GRID_COLS_CLASS}`}>
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="aspect-[4/5] animate-pulse rounded-xl bg-surface-muted motion-reduce:animate-none" />
            ))}
          </div>
        ) : empty ? (
          <div role="status" className="flex flex-col items-center gap-2 py-10 text-center">
            <PackageSearch className="h-8 w-8 text-foreground/30" aria-hidden="true" />
            <p className="max-w-sm text-sm text-foreground/60">{emptyText}</p>
            {empty === "error" ? (
              <button
                type="button"
                onClick={() => { catalog.refetch(); quick.refetch(); }}
                className="min-h-9 rounded-lg border border-border px-3 text-sm font-medium hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              >
                {tr("posGrid.retry", "Retry")}
              </button>
            ) : empty === "unavailable" || empty === "no-match" ? (
              <button
                type="button"
                onClick={clearFilters}
                className="min-h-9 rounded-lg border border-border px-3 text-sm font-medium hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              >
                {searching ? t("pos.clearSearch") : tr("posGrid.clearFilters", "Clear filters")}
              </button>
            ) : null}
          </div>
        ) : (
          <>
            <p role="status" aria-live="polite" className="mb-2 text-xs text-foreground/50">
              {t("pagination.showing", { shown: visible.length, total })}
            </p>
            <div
              role="list"
              aria-label={tr("posGrid.title", "Products")}
              onKeyDown={onGridKeyDown}
              className={prefs.view === "grid" ? `grid gap-3 ${GRID_COLS_CLASS}` : "flex flex-col gap-2"}
            >
              {visible.map((product, idx) => {
                const stock = displayStock(product);
                const state = stockState(product, lowStockThreshold ?? 5);
                const out = state === "out" && !allowNegativeStock;
                const prices = (product.variants?.length ? product.variants : [null]).map((v) =>
                  effectivePrice(product, v ?? undefined)
                );
                const min = Math.min(...prices);
                const hasRange = Math.max(...prices) > min;
                const img = productImageSrc(product.imageFile);
                const { chips, extra } = variantChips(product);
                const fav = favorites.includes(product.id);
                const focusIdx = Math.min(Math.max(activeIdx, 0), Math.max(visible.length - 1, 0));
                const highlighted = idx === (searching ? highlightedIndex : activeIdx);
                return (
                  <article
                    key={product.id}
                    ref={(el) => { cardRefs.current[idx] = el; }}
                    role="listitem"
                    aria-current={highlighted || undefined}
                    onMouseEnter={() => { setActiveIdx(idx); onHighlightChange?.(idx); }}
                    onClick={() => { if (!out) onAdd(product); }}
                    className={`relative flex overflow-hidden rounded-xl border bg-surface transition-colors motion-reduce:transition-none ${
                      prefs.view === "list" ? "flex-row items-stretch" : "flex-col"
                    } ${out ? "opacity-60" : "cursor-pointer"} ${
                      highlighted ? "border-brand ring-2 ring-brand" : "border-border hover:border-brand"
                    } focus-within:border-brand focus-within:ring-2 focus-within:ring-brand`}
                  >
                    <div
                      className={`relative shrink-0 overflow-hidden bg-surface-muted ${
                        prefs.view === "list" ? "aspect-square w-20 sm:w-24" : "aspect-[4/3] w-full"
                      }`}
                    >
                      {img ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={img} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover" />
                      ) : (
                        <span aria-hidden="true" className="absolute inset-0 flex items-center justify-center text-2xl font-semibold text-foreground/25">
                          {product.name.trim().charAt(0).toUpperCase() || "?"}
                        </span>
                      )}
                      {state !== "in" && (
                        <span
                          className={`absolute left-1.5 top-1.5 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                            state === "out" ? "bg-danger text-white" : "bg-warning text-black"
                          }`}
                        >
                          {state === "out"
                            ? t("pos.outOfStock")
                            : tr("posGrid.lowStock", "Low stock · {count}", { count: stock })}
                        </span>
                      )}
                    </div>
                    <div className="flex min-w-0 flex-1 flex-col gap-1 p-3">
                      <h3 title={product.name} className="line-clamp-2 min-h-10 text-sm font-medium leading-5 text-foreground">
                        {product.name}
                      </h3>
                      {(product.category || product.sku || product.barcode) && (
                        <p className="truncate text-xs text-foreground/45">
                          {[product.category, product.sku, product.barcode].filter(Boolean).join(" · ")}
                        </p>
                      )}
                      {chips.length > 0 && (
                        <p className="flex flex-wrap gap-1" aria-label={tr("posGrid.variants", "Sizes and colors")}>
                          {chips.map((chip) => (
                            <span key={chip} className="rounded-full bg-surface-muted px-1.5 py-0.5 text-[11px] text-foreground/70">
                              {chip}
                            </span>
                          ))}
                          {extra > 0 && <span className="text-[11px] text-foreground/45">+{extra}</span>}
                        </p>
                      )}
                      <div className="mt-auto flex items-end justify-between gap-2 pt-1">
                        <div className="min-w-0">
                          <p className="truncate text-base font-semibold text-foreground">
                            {hasRange ? `${tr("posGrid.fromPrice", "from")} ${money(min)}` : money(min)}
                          </p>
                          <p className={`text-xs ${state === "out" ? "text-danger" : state === "low" ? "text-warning" : "text-foreground/45"}`}>
                            {state === "out" ? t("pos.outOfStock") : t("pos.inStock", { count: stock })}
                          </p>
                        </div>
                        <button
                          type="button"
                          ref={(el) => { addRefs.current[idx] = el; }}
                          data-grid-index={idx}
                          tabIndex={idx === focusIdx ? 0 : -1}
                          disabled={out}
                          aria-label={tr("posGrid.addAria", "Add {name} to cart, {price}", {
                            name: product.name,
                            price: money(min),
                          })}
                          onFocus={() => { setActiveIdx(idx); onHighlightChange?.(idx); }}
                          onClick={(e) => { e.stopPropagation(); onAdd(product); }}
                          className="flex min-h-10 shrink-0 items-center gap-1 rounded-lg bg-brand px-3 text-sm font-semibold text-brand-foreground hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-40 motion-reduce:transition-none"
                        >
                          <Plus className="h-4 w-4" aria-hidden="true" />
                          {tr("posGrid.add", "Add")}
                        </button>
                      </div>
                    </div>
                    <button
                      type="button"
                      aria-pressed={fav}
                      aria-label={
                        fav
                          ? tr("posGrid.unfavoriteAria", "Remove {name} from favorites", { name: product.name })
                          : tr("posGrid.favoriteAria", "Add {name} to favorites", { name: product.name })
                      }
                      onClick={(e) => { e.stopPropagation(); toggleFav(product.id); }}
                      className="absolute right-1.5 top-1.5 flex h-9 w-9 items-center justify-center rounded-full bg-surface/90 shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                    >
                      <Star
                        className={`h-4 w-4 ${fav ? "fill-warning text-warning" : "text-foreground/40"}`}
                        aria-hidden="true"
                      />
                    </button>
                  </article>
                );
              })}
            </div>
            {catalog.hasNextPage && (
              <div className="mt-4 text-center">
                <button
                  type="button"
                  disabled={catalog.isFetchingNextPage}
                  onClick={() => void catalog.fetchNextPage()}
                  className="min-h-10 rounded-lg border border-border px-4 text-sm font-medium hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-50"
                >
                  {tr("posGrid.showMore", "Show more ({shown} of {total})", {
                    shown: visible.length,
                    total,
                  })}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </Card>
  );
}
