"use client";

import { Plus, Trash2 } from "lucide-react";
import { useTranslation } from "@/components/I18nProvider";
import { Button } from "@/components/ui/Button";
import type { ProductVariant } from "@/lib/types";

export interface VariantDraft {
  id?: number;
  size: string;
  color: string;
  customName: string;
  customValue: string;
  barcode: string;
  sellingPrice: string; // "" = product price
  stock: string;
}

export function variantDraftsFrom(product?: { variants?: ProductVariant[] }): VariantDraft[] {
  return (product?.variants ?? []).map((v) => ({
    id: v.id,
    size: v.size ?? "",
    color: v.color ?? "",
    customName: v.customName ?? "",
    customValue: v.customValue ?? "",
    barcode: v.barcode ?? "",
    sellingPrice: v.sellingPrice != null ? String(v.sellingPrice) : "",
    stock: String(v.stock ?? 0),
  }));
}

const emptyDraft = (): VariantDraft => ({
  size: "",
  color: "",
  customName: "",
  customValue: "",
  barcode: "",
  sellingPrice: "",
  stock: "0",
});

const CLOTH_SIZES = ["S", "M", "L", "XL", "XXL"];
const inputCls =
  "w-full rounded-lg border border-border bg-surface px-2.5 py-2 text-sm text-foreground placeholder:text-foreground/40 focus:outline-none focus:ring-2 focus:ring-brand";

// Optional size/color/custom variant editor for the product form. Empty
// list = plain product. When rows exist, each carries its own stock and
// the product total becomes the sum (server-enforced).
export function VariantEditor({
  value,
  onChange,
}: {
  value: VariantDraft[];
  onChange: (next: VariantDraft[]) => void;
}) {
  const { t } = useTranslation();

  const patch = (i: number, p: Partial<VariantDraft>) =>
    onChange(value.map((v, j) => (j === i ? { ...v, ...p } : v)));

  const quickAddSizes = () => {
    const have = new Set(value.map((v) => v.size.trim().toUpperCase()));
    const add = CLOTH_SIZES.filter((s) => !have.has(s)).map((size) => ({ ...emptyDraft(), size }));
    if (add.length) onChange([...value, ...add]);
  };

  return (
    <fieldset className="flex flex-col gap-3 rounded-xl border border-border p-4">
      <legend className="px-1 text-sm font-semibold">{t("variants.title")}</legend>
      <p className="-mt-1 text-xs text-foreground-muted">{t("variants.hint")}</p>

      {value.map((v, i) => (
        <div key={v.id ?? `new-${i}`} className="flex flex-col gap-2 rounded-lg border border-border-subtle p-3">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <label className="flex flex-col gap-1 text-xs font-medium">
              {t("variants.size")}
              <input
                className={inputCls}
                list="variant-size-options"
                value={v.size}
                onChange={(e) => patch(i, { size: e.target.value })}
                placeholder="L / 42"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs font-medium">
              {t("variants.color")}
              <input className={inputCls} value={v.color} onChange={(e) => patch(i, { color: e.target.value })} placeholder="Red" />
            </label>
            <label className="flex flex-col gap-1 text-xs font-medium">
              {t("variants.stock")}
              <input
                className={inputCls}
                type="number"
                min={0}
                step={1} inputMode="numeric"
                value={v.stock}
                onChange={(e) => patch(i, { stock: e.target.value })}
              />
            </label>
            <label className="flex flex-col gap-1 text-xs font-medium">
              {t("variants.price")}
              <input
                className={inputCls}
                type="number"
                min={0}
                step="0.01"
                value={v.sellingPrice}
                onChange={(e) => patch(i, { sellingPrice: e.target.value })}
              />
            </label>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-[1fr_1fr_1fr_auto]">
            <label className="flex flex-col gap-1 text-xs font-medium">
              {t("variants.customName")}
              <input className={inputCls} value={v.customName} onChange={(e) => patch(i, { customName: e.target.value })} placeholder="Fabric" />
            </label>
            <label className="flex flex-col gap-1 text-xs font-medium">
              {t("variants.customValue")}
              <input className={inputCls} value={v.customValue} onChange={(e) => patch(i, { customValue: e.target.value })} placeholder="Cotton" />
            </label>
            <label className="flex flex-col gap-1 text-xs font-medium">
              {t("variants.barcode")}
              <input className={inputCls} value={v.barcode} onChange={(e) => patch(i, { barcode: e.target.value })} />
            </label>
            <button
              type="button"
              aria-label={t("variants.remove")}
              onClick={() => onChange(value.filter((_, j) => j !== i))}
              className="self-end pb-2 text-foreground/40 hover:text-danger"
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      ))}
      <datalist id="variant-size-options">
        {[...CLOTH_SIZES, "XXXL", "38", "39", "40", "41", "42", "43", "44", "45"].map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>

      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" onClick={() => onChange([...value, emptyDraft()])}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          {t("variants.add")}
        </Button>
        <Button type="button" variant="secondary" onClick={quickAddSizes}>
          {t("variants.addSizes")}
        </Button>
      </div>
    </fieldset>
  );
}
