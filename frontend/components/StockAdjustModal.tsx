"use client";

import { useState } from "react";
import { Minus, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useUpdateProduct } from "@/hooks/useProducts";
import { useTranslation } from "@/components/I18nProvider";
import { useToast } from "@/components/Toast";
import { ApiError, api } from "@/lib/api";
import { tx } from "@/lib/advanced";
import { useQueryClient } from "@tanstack/react-query";
import type { Product } from "@/lib/types";
import { variantLabel } from "@/lib/variants";
import { useFocusTrap } from "@/hooks/useKeyboard";

// Fast counter-side restock: add/remove units without opening the full
// product form. Useful when a delivery comes in or a shelf count is off.
export function StockAdjustModal({ product, onClose }: { product: Product; onClose: () => void }) {
  const [mode, setMode] = useState<"add" | "remove">("add");
  const [amount, setAmount] = useState("");
  // Variant products hold stock per size/color; a single-total adjust
  // would desync from what the POS sells, so edit each variant's stock.
  const variants = product.variants ?? [];
  const hasVariants = variants.length > 0;
  const [variantStocks, setVariantStocks] = useState<Record<number, string>>(() =>
    Object.fromEntries(variants.map((v) => [v.id, String(v.stock)]))
  );
  const updateProduct = useUpdateProduct();
  const qc = useQueryClient();
  const [damageQty, setDamageQty] = useState("");
  const [damageReason, setDamageReason] = useState("");
  const [damageVariantId, setDamageVariantId] = useState<number | null>(variants[0]?.id ?? null);
  const [damageBusy, setDamageBusy] = useState(false);
  const { show } = useToast();
  const { t } = useTranslation();

  const panelRef = useFocusTrap<HTMLDivElement>(onClose);

  const delta = (Number(amount) || 0) * (mode === "add" ? 1 : -1);
  const resultStock = Math.max(0, product.stock + delta);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (hasVariants) {
      const updated = variants.map((v) => ({ ...v, stock: Number(variantStocks[v.id]) }));
      if (updated.some((v) => !Number.isFinite(v.stock) || v.stock < 0)) {
        show(t("stockAdjust.errQty"), "error");
        return;
      }
      try {
        await updateProduct.mutateAsync({
          id: product.id,
          data: {
            variants: updated.map((v) => ({
              id: v.id,
              size: v.size ?? "",
              color: v.color ?? "",
              customName: v.customName ?? "",
              customValue: v.customValue ?? "",
              barcode: v.barcode ?? "",
              sellingPrice: v.sellingPrice,
              stock: v.stock,
            })),
          },
        });
        show(
          t("stockAdjust.updated", { name: product.name, count: updated.reduce((s, v) => s + v.stock, 0) }),
          "success"
        );
        onClose();
      } catch (err) {
        show(err instanceof ApiError ? err.message : t("stockAdjust.failed"), "error");
      }
      return;
    }
    const n = Number(amount);
    if (!Number.isFinite(n) || n <= 0) {
      show(t("stockAdjust.errQty"), "error");
      return;
    }
    try {
      await updateProduct.mutateAsync({ id: product.id, data: { stock: resultStock } });
      show(t("stockAdjust.updated", { name: product.name, count: resultStock }), "success");
      onClose();
    } catch (err) {
      show(err instanceof ApiError ? err.message : t("stockAdjust.failed"), "error");
    }
  }

  async function markDamaged() {
    const quantity = Number(damageQty);
    if (!Number.isFinite(quantity) || quantity <= 0 || !damageReason.trim()) {
      show(tx(t, "inventoryOps.damageInvalid", "Enter a quantity and a reason for the damaged stock."), "error");
      return;
    }
    setDamageBusy(true);
    try {
      await api.post(`/products/${product.id}/damage`, {
        action: "mark", quantity, reason: damageReason.trim(),
        variantId: hasVariants ? damageVariantId : undefined,
      });
      show(tx(t, "inventoryOps.damageMarked", "Marked {count} damaged — held aside from sellable stock.", { count: quantity }), "success");
      qc.invalidateQueries({ queryKey: ["products"] });
      qc.invalidateQueries({ queryKey: ["damaged-stock"] });
      qc.invalidateQueries({ queryKey: ["stock-movements"] });
      onClose();
    } catch (err) {
      show(err instanceof ApiError ? err.message : tx(t, "inventoryOps.failed", "Request failed."), "error");
    } finally {
      setDamageBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/50 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="stock-modal-title"
        className="w-full max-w-sm rounded-xl bg-surface p-6 shadow-xl"
      >
        <div className="mb-5 flex items-center justify-between">
          <h2 id="stock-modal-title" className="text-lg font-semibold text-foreground">
            {t("stockAdjust.title")}
          </h2>
          <button type="button" data-dialog-close aria-label={t("common.closeDialog")} onClick={onClose} className="text-foreground/40 hover:text-foreground">
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <p className="mb-4 text-sm text-foreground/70">
          {product.name} <span className="text-foreground/40">{t("stockAdjust.currentlyInStock", { count: product.stock })}</span>
        </p>

        <form onSubmit={submit} className="flex flex-col gap-4">
          {hasVariants ? (
            <>
              <p className="text-sm text-foreground/70">{t("stockAdjust.perVariant")}</p>
              {variants.map((v) => (
                <div key={v.id} className="flex items-center justify-between gap-3">
                  <label htmlFor={`variant-stock-${v.id}`} className="text-sm font-medium text-foreground">
                    {variantLabel(v) ?? `#${v.id}`}
                  </label>
                  <input
                    id={`variant-stock-${v.id}`}
                    type="number"
                    min={0}
                    step={1} inputMode="numeric"
                    value={variantStocks[v.id] ?? ""}
                    onChange={(e) => setVariantStocks((s) => ({ ...s, [v.id]: e.target.value }))}
                    className="w-28 rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-brand"
                  />
                </div>
              ))}
              <div className="rounded-lg bg-surface-muted px-3 py-2 text-sm text-foreground/70">
                {t("stockAdjust.newStockPre")}
                <span className="font-semibold text-foreground">
                  {variants.reduce((s, v) => s + (Number(variantStocks[v.id]) || 0), 0)}
                </span>
              </div>
            </>
          ) : (
            <>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              aria-pressed={mode === "add"}
              onClick={() => setMode("add")}
              className={`flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-sm font-medium transition-colors ${
                mode === "add" ? "border-brand bg-brand text-brand-foreground" : "border-border text-foreground/70 hover:bg-surface-muted"
              }`}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              {t("stockAdjust.addStock")}
            </button>
            <button
              type="button"
              aria-pressed={mode === "remove"}
              onClick={() => setMode("remove")}
              className={`flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-sm font-medium transition-colors ${
                mode === "remove" ? "border-danger bg-danger text-white" : "border-border text-foreground/70 hover:bg-surface-muted"
              }`}
            >
              <Minus className="h-4 w-4" aria-hidden="true" />
              {t("stockAdjust.removeStock")}
            </button>
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="stock-amount" className="text-sm font-medium text-foreground">
              {t(mode === "add" ? "stockAdjust.quantityToAdd" : "stockAdjust.quantityToRemove")}
            </label>
            <input
              id="stock-amount"
              type="number"
              min={1}
              autoFocus
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="rounded-lg border border-border bg-surface px-3 py-2.5 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-brand"
            />
          </div>

          <div className="rounded-lg bg-surface-muted px-3 py-2 text-sm text-foreground/70">
            {t("stockAdjust.newStockPre")}<span className="font-semibold text-foreground">{resultStock}</span>
          </div>
            </>
          )}

          <div className="flex justify-end gap-3">
            <Button type="button" variant="secondary" onClick={onClose}>
              {t("stockAdjust.cancel")}
            </Button>
            <Button type="submit" disabled={updateProduct.isPending}>
              {t("stockAdjust.save")}
            </Button>
          </div>
        </form>

        <div className="mt-5 border-t border-border pt-4">
          <p className="mb-2 text-sm font-medium text-foreground">
            {tx(t, "inventoryOps.markDamaged", "Mark damaged / unsellable")}
          </p>
          <div className="flex flex-col gap-2">
            {hasVariants && (
              <select
                aria-label={tx(t, "inventoryOps.damageVariant", "Damaged variant")}
                value={damageVariantId ?? ""}
                onChange={(e) => setDamageVariantId(Number(e.target.value))}
                className="rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground"
              >
                {variants.map((v) => (
                  <option key={v.id} value={v.id}>{variantLabel(v) ?? `#${v.id}`}</option>
                ))}
              </select>
            )}
            <input
              type="number" min={0} inputMode="decimal" value={damageQty}
              aria-label={tx(t, "inventoryOps.damageQty", "Quantity:")}
              placeholder={tx(t, "inventoryOps.damageQty", "Quantity:")}
              onChange={(e) => setDamageQty(e.target.value)}
              className="rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground"
            />
            <input
              type="text" value={damageReason}
              aria-label={tx(t, "inventoryOps.damageReason", "Reason (broken, expired, torn…):")}
              placeholder={tx(t, "inventoryOps.damageReason", "Reason (broken, expired, torn…):")}
              onChange={(e) => setDamageReason(e.target.value)}
              className="rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground"
            />
            <Button type="button" variant="danger" disabled={damageBusy} onClick={markDamaged}>
              {tx(t, "inventoryOps.markDamaged", "Mark damaged / unsellable")}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
