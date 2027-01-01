"use client";

import { useCallback, useState } from "react";
import { Barcode as BarcodeIcon, FileUp, Globe, ImageIcon, Layers, PackagePlus, Pencil, Plus, ScanBarcode, Search, Tag, Trash2 } from "lucide-react";
import { BulkImportPanel } from "@/components/BulkImportPanel";
import { BulkAddPanel } from "@/components/BulkAddPanel";
import { useEasyMode } from "@/hooks/useEasyMode";
import { colorDot } from "@/lib/easyMode";
import { can, isAdmin } from "@/lib/perm";
import { useMe } from "@/hooks/useAuth";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { ProductModal } from "@/components/ProductModal";
import { ProductLookupModal } from "@/components/ProductLookupModal";
import { productImageSrc } from "@/lib/productImage";
import { lookupBarcode } from "@/lib/productLookup";
import { StockAdjustModal } from "@/components/StockAdjustModal";
import { InventoryOpsPanel } from "@/components/InventoryOpsPanel";
import { BarcodeLabelModal } from "@/components/BarcodeLabelModal";
import { useBarcodeScanner } from "@/hooks/useBarcodeScanner";
import { useDeleteProduct, useProducts } from "@/hooks/useProducts";
import { flattenPages } from "@/lib/pagination";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useShopSettings } from "@/hooks/useShopSettings";
import { useToast } from "@/components/Toast";
import { useTranslation } from "@/components/I18nProvider";
import { api, ApiError } from "@/lib/api";
import { formatMoney, currencySymbolOf } from "@/lib/format";
import { effectivePrice } from "@/lib/quote";
import type { Product, ProductLookupResult } from "@/lib/types";
import { focusFirstKeyboardRow, useRovingNavigation } from "@/hooks/useKeyboard";

type ModalState = { mode: "add"; initialBarcode?: string; prefill?: ProductLookupResult } | { mode: "edit"; product: Product } | null;

export default function InventoryPage() {
  const [search, setSearch] = useState("");
  const [modal, setModal] = useState<ModalState>(null);
  const [stockTarget, setStockTarget] = useState<Product | null>(null);
  const [labelTarget, setLabelTarget] = useState<Product | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [bulkAddOpen, setBulkAddOpen] = useState(false);
  const [lowStockOnly, setLowStockOnly] = useState(false);
  const [sort, setSort] = useState("newest");
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [bulkEdit, setBulkEdit] = useState({ category: "", sellingPrice: "", purchasePrice: "", stock: "" });
  const [bulkBusy, setBulkBusy] = useState(false);
  const [lookupOpen, setLookupOpen] = useState(false);
  const { data: me } = useMe();
  const { easy } = useEasyMode();
  const canEdit = can(me, "inventory");
  const { data: shop } = useShopSettings();
  // Server search + pagination (audit 66): debounced q, Load more pages,
  // "Showing X of Y" — product 2001+ is reachable, never silently hidden.
  const debouncedSearch = useDebouncedValue(search.trim(), 250);
  const productsQ = useProducts(debouncedSearch, { lowStock: lowStockOnly, sort, pageSize: 100 });
  const { isLoading, isError, refetch } = productsQ;
  const products = flattenPages(productsQ.data?.pages);
  const productsTotal = productsQ.data?.pages[productsQ.data.pages.length - 1]?.total ?? 0;
  const deleteProduct = useDeleteProduct();
  const { show } = useToast();
  const { t } = useTranslation();
  const { ref: tableNavRef, onKeyDown: tableNavKeyDown } = useRovingNavigation({ itemSelector: "[data-kb-row]", orientation: "rows" });

  const sortedProducts = products;
  const sym = currencySymbolOf(shop);
  const money = (n: number) => formatMoney(n, sym);
  const lowStockThreshold = shop?.lowStockAlert ?? 5;

  const handleScan = useCallback(
    async (code: string) => {
      try {
        const product = await api.get<Product>(`/products/barcode/${encodeURIComponent(code)}`);
        setModal({ mode: "edit", product });
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) {
          // Not in the catalog: try the online databases (first answer wins, so
          // this is quick) and open the form pre-filled for review. Any failure
          // just opens the empty form for this barcode.
          try {
            const found = await lookupBarcode(code);
            if (found) {
              show(t("inventory.detailsFilled", { source: found.source }), "success");
              setModal({ mode: "add", initialBarcode: code, prefill: found });
              return;
            }
          } catch {
            // offline / database down — manual entry below
          }
          setModal({ mode: "add", initialBarcode: code });
        } else show(t("inventory.barcodeFailed"), "error");
      }
    },
    [show, t]
  );

  useBarcodeScanner({ onScan: handleScan, enabled: canEdit && modal === null && stockTarget === null && !importOpen && !lookupOpen && !bulkAddOpen });

  async function applyBulkEdit() {
    setBulkBusy(true);
    try {
      const res = await api.patch<{ updated: number; skipped: { id: number; reason: string }[] }>("/products/bulk-edit", {
        ids: [...selected],
        category: bulkEdit.category || undefined,
        sellingPrice: bulkEdit.sellingPrice || undefined,
        purchasePrice: bulkEdit.purchasePrice || undefined,
        stock: bulkEdit.stock || undefined,
      });
      show(t("inventory.bulkEditDone", { count: res.updated }), "success");
      if (res.skipped.length) show(t("inventory.bulkEditSkipped", { count: res.skipped.length }), "error");
      setSelected(new Set());
      setBulkEdit({ category: "", sellingPrice: "", purchasePrice: "", stock: "" });
      refetch();
    } catch (err) {
      show(err instanceof ApiError ? err.message : t("common.loadFailed"), "error");
    } finally {
      setBulkBusy(false);
    }
  }

  async function handleDelete(product: Product) {
    if (!window.confirm(easy ? `${product.name} — ${t("easy.confirmDelete")}` : t("inventory.confirmDelete", { name: product.name }))) return;
    try {
      await deleteProduct.mutateAsync(product.id);
      show(t("inventory.deleted"), "success");
    } catch (err) {
      show(err instanceof ApiError ? err.message : t("inventory.deleteFailed"), "error");
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">{t("inventory.title")}</h1>
          <p className="flex items-center gap-1.5 text-sm text-foreground/60">
            <ScanBarcode className="h-4 w-4 shrink-0" aria-hidden="true" />
            {t("inventory.subtitle")}
          </p>
        </div>
        {canEdit && (
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => setBulkAddOpen((v) => !v)} aria-expanded={bulkAddOpen}>
              <Layers className="h-4 w-4" aria-hidden="true" />
              {t("inventory.bulkAdd")}
            </Button>
            <Button variant="secondary" onClick={() => setImportOpen((v) => !v)} aria-expanded={importOpen}>
              <FileUp className="h-4 w-4" aria-hidden="true" />
              {t("inventory.bulkImport")}
            </Button>
            <Button variant="secondary" onClick={() => setLookupOpen(true)}>
              <Globe className="h-4 w-4" aria-hidden="true" />
              {t("inventory.findOnline")}
            </Button>
            <Button onClick={() => setModal({ mode: "add" })}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              {t("inventory.addProduct")}
            </Button>
          </div>
        )}
      </div>
      {bulkAddOpen && canEdit && <BulkAddPanel products={products} onClose={() => setBulkAddOpen(false)} />}
      {importOpen && canEdit && <BulkImportPanel onClose={() => setImportOpen(false)} />}

      <Card className="p-5">
        <div className="mb-4 flex items-center gap-2 rounded-lg border border-border px-3 py-2 hover:border-brand/50 focus-within:ring-2 focus-within:ring-brand">
          <Search className="h-4 w-4 text-foreground/40" aria-hidden="true" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("inventory.searchPlaceholder2")}
            aria-label={t("inventory.searchAria")}
            onKeyDown={(e) => { if (e.key === "ArrowDown" && focusFirstKeyboardRow()) e.preventDefault(); }}
            className="w-full bg-transparent text-sm text-foreground outline-none placeholder:text-foreground/40"
          />
        </div>
        <div className="mb-4 flex flex-wrap items-center gap-3 text-sm">
          <label className="flex items-center gap-2 text-foreground/70">
            <input type="checkbox" checked={lowStockOnly} onChange={(e) => setLowStockOnly(e.target.checked)} className="h-4 w-4 accent-brand" />
            {t("inventory.lowStockOnly")}
          </label>
          <select
            aria-label={t("inventory.sortNewest")}
            value={sort}
            onChange={(e) => setSort(e.target.value)}
            className="rounded-lg border border-border bg-transparent px-2 py-1.5 text-sm text-foreground outline-none focus:ring-2 focus:ring-brand"
          >
            <option value="newest">{t("inventory.sortNewest")}</option>
            <option value="name">{t("inventory.sortName")}</option>
            <option value="stockAsc">{t("inventory.sortStockAsc")}</option>
            <option value="stockDesc">{t("inventory.sortStockDesc")}</option>
            <option value="priceAsc">{t("inventory.sortPriceAsc")}</option>
            <option value="priceDesc">{t("inventory.sortPriceDesc")}</option>
          </select>
          {canEdit && selected.size > 0 && (
            <span className="font-medium text-brand">{t("inventory.selectedCount", { count: selected.size })}</span>
          )}
        </div>
        {canEdit && selected.size > 0 && (
          <div className="mb-4 flex flex-wrap items-end gap-2 rounded-lg border border-border p-3">
            <span className="w-full text-sm font-medium text-foreground">{t("inventory.bulkEdit")}</span>
            {(
              [
                ["category", "bulkAdd.applyCategory", "text"],
                ["sellingPrice", "bulkAdd.applySelling", "decimal"],
                ["purchasePrice", "bulkAdd.applyPurchase", "decimal"],
                ["stock", "bulkAdd.applyStock", "decimal"],
              ] as [keyof typeof bulkEdit, "bulkAdd.applyCategory" | "bulkAdd.applySelling" | "bulkAdd.applyPurchase" | "bulkAdd.applyStock", string][]
            ).map(([field, label, mode]) => (
              <label key={field} className="flex flex-col gap-1 text-xs text-foreground/60">
                {t(label)}
                <input
                  className="w-36 rounded-md border border-border bg-transparent px-2 py-1.5 text-sm text-foreground outline-none focus:border-brand focus:ring-2 focus:ring-brand/40"
                  inputMode={mode === "decimal" ? "decimal" : undefined}
                  value={bulkEdit[field]}
                  onChange={(e) => setBulkEdit((b) => ({ ...b, [field]: e.target.value }))}
                />
              </label>
            ))}
            <Button disabled={bulkBusy} onClick={() => void applyBulkEdit()}>
              {t("bulkAdd.apply")}
            </Button>
          </div>
        )}

        {isLoading ? (
          <p className="py-10 text-center text-sm text-foreground/50">{t("inventory.loading")}</p>
        ) : isError ? (
          <div className="py-10 text-center">
            <p role="alert" className="text-sm text-danger">{t("common.loadFailed")}</p>
            <Button variant="secondary" className="mt-3" onClick={() => refetch()}>{t("common.retry")}</Button>
          </div>
        ) : products.length === 0 ? (
          <div className="mx-auto max-w-xl py-10 text-center">
            <p className="text-sm text-foreground/50">{t("inventory.empty")}</p>
            <p role="alert" className="mt-3 rounded-lg border border-warning/40 bg-warning/10 px-4 py-3 text-sm text-warning">
              Products missing after an update? They may still be in the old Docker volume — do NOT delete that volume. Run <code className="font-mono">bash scripts/recover-inventory.sh</code> (dry-run counts first), then <code className="font-mono">--apply</code> only if it shows products in the volume.
            </p>
          </div>
        ) : easy ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {sortedProducts.map((product) => (
              <div key={product.id} className="flex flex-col gap-2 rounded-xl border border-border p-3">
                <span className="flex h-32 items-center justify-center overflow-hidden rounded-lg bg-surface-muted">
                  {product.imageFile ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={productImageSrc(product.imageFile) ?? ""} alt="" loading="lazy" className="h-full w-full object-cover" />
                  ) : (
                    <ImageIcon className="h-12 w-12 text-foreground/25" aria-hidden="true" />
                  )}
                </span>
                <span className="text-lg font-semibold text-foreground">{product.name}</span>
                <span className="text-xl font-bold text-brand">{money(effectivePrice(product))}</span>
                <span className={product.stock <= (product.lowStockThreshold ?? lowStockThreshold) ? "font-semibold text-warning" : "text-foreground/70"}>
                  {t("inventory.colStock")}: {Math.round(product.stock * 1000) / 1000}
                </span>
                {product.variants && product.variants.length > 0 && (
                  <span className="flex flex-wrap gap-1">
                    {product.variants.map((v) => (
                      <span key={v.id} className="flex items-center gap-1 rounded-full bg-surface-muted px-2 py-1 text-sm text-foreground/80">
                        {v.color && colorDot(v.color) && (
                          <span className="h-4 w-4 rounded-full border border-border" style={{ backgroundColor: colorDot(v.color) ?? undefined }} aria-hidden="true" />
                        )}
                        {[v.size, v.color].filter(Boolean).join(" / ")} · {Math.round(v.stock * 1000) / 1000}
                      </span>
                    ))}
                  </span>
                )}
                {canEdit && (
                  <span className="mt-auto flex gap-2">
                    <button type="button" onClick={() => setModal({ mode: "edit", product })}
                      className="flex-1 rounded-lg bg-brand px-3 py-3 text-base font-semibold text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand">
                      ✏️ {t("inventory.editProduct")}
                    </button>
                    <button type="button" aria-label={t("inventory.deleteProduct")} onClick={() => handleDelete(product)}
                      className="rounded-lg bg-danger/10 px-3 py-3 text-base font-semibold text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger">
                      🗑️
                    </button>
                  </span>
                )}
              </div>
            ))}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table ref={tableNavRef} onKeyDown={tableNavKeyDown} className="w-full min-w-max text-left text-sm">
              <thead>
                <tr className="text-xs uppercase text-foreground/50">
                  {canEdit && (
                    <th className="py-2 pr-2">
                      <input
                        type="checkbox"
                        aria-label={t("inventory.selectAll")}
                        className="h-4 w-4 accent-brand"
                        checked={sortedProducts.length > 0 && sortedProducts.every((p) => selected.has(p.id))}
                        onChange={(e) => setSelected(e.target.checked ? new Set(sortedProducts.map((p) => p.id)) : new Set())}
                      />
                    </th>
                  )}
                  <th className="py-2 pr-4">{t("inventory.colProduct")}</th>
                  <th className="py-2 pr-4">{t("inventory.colVariants")}</th>
                  <th className="py-2 pr-4">{t("inventory.colBarcode")}</th>
                  <th className="py-2 pr-4">{t("inventory.colCategory")}</th>
                  {shop?.gstEnabled && <th className="py-2 pr-4 text-right">{t("inventory.colGst")}</th>}
                  <th className="py-2 pr-4 text-right">{t("inventory.colCost")}</th>
                  <th className="py-2 pr-4 text-right">{t("inventory.colPrice")}</th>
                  <th className="py-2 pr-4 text-right">{t("inventory.colStock")}</th>
                  <th className="py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {sortedProducts.map((product) => {
                  const low = product.stock <= (product.lowStockThreshold ?? lowStockThreshold);
                  return (
                    <tr key={product.id} data-kb-row tabIndex={-1} className="transition-colors hover:bg-surface-muted/60">
                      {canEdit && (
                        <td className="py-2.5 pr-2">
                          <input
                            type="checkbox"
                            aria-label={`${t("inventory.selectAll")} — ${product.name}`}
                            className="h-4 w-4 accent-brand"
                            checked={selected.has(product.id)}
                            onChange={(e) =>
                              setSelected((prev) => {
                                const next = new Set(prev);
                                if (e.target.checked) next.add(product.id);
                                else next.delete(product.id);
                                return next;
                              })
                            }
                          />
                        </td>
                      )}
                      <td className="py-2.5 pr-4">
                        <span className="mr-2.5 inline-flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-surface-muted align-middle">
                          {product.imageFile ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={productImageSrc(product.imageFile) ?? ""} alt="" loading="lazy" className="h-full w-full object-cover" />
                          ) : (
                            <ImageIcon className="h-4 w-4 text-foreground/25" aria-hidden="true" />
                          )}
                        </span>
                        {canEdit ? (
                          <button
                            type="button"
                            data-kb-open
                            onClick={() => setModal({ mode: "edit", product })}
                            className="rounded font-medium text-foreground hover:text-brand hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                          >
                            {product.name}
                          </button>
                        ) : (
                          <span className="font-medium text-foreground">{product.name}</span>
                        )}
                        {product.unit && <span className="ml-1.5 text-xs text-foreground/40">({product.unit})</span>}
                        {shop?.serialTracking && product.trackSerial && (
                          <span className="ml-1.5 rounded-full bg-brand-soft px-1.5 py-0.5 text-[10px] font-medium text-brand" title={t("inventory.imeiTitle", { months: product.warrantyMonths })}>
                            IMEI{product.warrantyMonths ? ` · ${product.warrantyMonths}m` : ""}
                          </span>
                        )}
                        {product.sku && (
                          <span
                            className="ml-1.5 rounded-full bg-brand/10 px-1.5 py-0.5 text-[10px] font-medium text-brand"
                            title={t("inventory.skuLinked")}
                          >
                            SKU {product.sku}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 pr-4">
                        {product.variants && product.variants.length > 0 ? (
                          <span className="flex max-w-56 flex-wrap gap-1">
                            {product.variants.map((v) => (
                              <span key={v.id} className="rounded-full bg-surface-muted px-1.5 py-0.5 text-[11px] text-foreground/70">
                                {[v.size, v.color].filter(Boolean).join(" / ")} · {Math.round(v.stock * 1000) / 1000}
                              </span>
                            ))}
                          </span>
                        ) : (
                          <span className="text-foreground/30">—</span>
                        )}
                      </td>
                      <td className="py-2.5 pr-4 font-mono text-xs text-foreground/60">{product.nfsCode ?? product.barcode}</td>
                      <td className="py-2.5 pr-4 text-foreground/60">{product.category || "—"}</td>
                      {shop?.gstEnabled && (
                        <td className="py-2.5 pr-4 text-right text-foreground/60">{product.taxRate}%</td>
                      )}
                      <td className="py-2.5 pr-4 text-right text-foreground/70">{money(product.purchasePrice)}</td>
                      <td className="py-2.5 pr-4 text-right text-foreground/70">
                        {product.discountType && product.discountValue > 0 ? (
                          <>
                            <span className="text-xs text-foreground/40 line-through">{money(product.sellingPrice)}</span>{" "}
                            <span className="text-success">{money(effectivePrice(product))}</span>
                          </>
                        ) : (
                          money(product.sellingPrice)
                        )}
                      </td>
                      <td className="py-2.5 pr-4 text-right">
                        {canEdit ? (
                          <button
                            type="button"
                            onClick={() => setStockTarget(product)}
                            title={t("inventory.adjustStock")}
                            className={
                              low
                                ? "rounded-full bg-warning/10 px-2.5 py-1 text-xs font-semibold text-warning hover:bg-warning/20"
                                : "rounded-full px-2.5 py-1 text-foreground/70 hover:bg-surface-muted"
                            }
                          >
                            {Math.round(product.stock * 1000) / 1000}
                          </button>
                        ) : (
                          <span className={low ? "rounded-full bg-warning/10 px-2.5 py-1 text-xs font-semibold text-warning" : "px-2.5 py-1 text-foreground/70"}>
                            {Math.round(product.stock * 1000) / 1000}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 text-right">
                        {canEdit && (<div className="flex items-center justify-end gap-3">
                          <a href={`/api/print/label/${product.id}?language=zpl&copies=1`} download aria-label={`${t("inventory.zplLabel")} — ${product.name}`} title={t("inventory.zplLabel")} className="rounded-md p-1 text-foreground/40 hover:bg-surface-muted hover:text-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand">
                            <Tag className="h-4 w-4" aria-hidden="true" />
                          </a>
                          <button
                            type="button"
                            aria-label={`${t("inventory.barcodeLabel")} — ${product.name}`}
                            title={t("inventory.barcodeLabel")}
                            onClick={() => setLabelTarget(product)}
                            className="rounded-md p-1 text-foreground/40 hover:bg-surface-muted hover:text-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                          >
                            <BarcodeIcon className="h-4 w-4" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            aria-label={`${t("inventory.adjustStock")} — ${product.name}`}
                            title={t("inventory.adjustStock")}
                            onClick={() => setStockTarget(product)}
                            className="rounded-md p-1 text-foreground/40 hover:bg-surface-muted hover:text-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                          >
                            <PackagePlus className="h-4 w-4" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            aria-label={`${t("inventory.editProduct")} — ${product.name}`}
                            title={t("inventory.editProduct")}
                            onClick={() => setModal({ mode: "edit", product })}
                            className="rounded-md p-1 text-foreground/40 hover:bg-surface-muted hover:text-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                          >
                            <Pencil className="h-4 w-4" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            aria-label={`${t("inventory.deleteProduct")} — ${product.name}`}
                            title={t("inventory.deleteProduct")}
                            onClick={() => handleDelete(product)}
                            className="rounded-md p-1 text-foreground/40 hover:bg-danger/10 hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger"
                          >
                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                          </button>
                        </div>)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {products.length > 0 && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
            <p role="status" aria-live="polite" className="text-xs text-foreground/50">
              {t("pagination.showing", { shown: products.length, total: productsTotal })}
            </p>
            {productsQ.hasNextPage && (
              <Button variant="secondary" disabled={productsQ.isFetchingNextPage} onClick={() => void productsQ.fetchNextPage()}>
                {t("pagination.loadMore")}
              </Button>
            )}
          </div>
        )}
      </Card>

      {canEdit && <InventoryOpsPanel sym={sym} isAdminUser={isAdmin(me)} />}

      {modal?.mode === "add" && (
        <ProductModal mode="add" initialBarcode={modal.initialBarcode} prefill={modal.prefill} canSeeNfs={isAdmin(me)} onClose={() => setModal(null)} />
      )}
      {modal?.mode === "edit" && <ProductModal mode="edit" product={modal.product} canSeeNfs={isAdmin(me)} onClose={() => setModal(null)} />}
      {lookupOpen && (
        <ProductLookupModal
          onClose={() => setLookupOpen(false)}
          onPick={(r) => {
            setLookupOpen(false);
            setModal({ mode: "add", prefill: r });
          }}
        />
      )}
      {stockTarget && <StockAdjustModal product={stockTarget} onClose={() => setStockTarget(null)} />}
      {labelTarget && <BarcodeLabelModal product={labelTarget} onClose={() => setLabelTarget(null)} />}
    </div>
  );
}
