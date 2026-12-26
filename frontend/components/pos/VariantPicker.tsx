"use client";

import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { useTranslation } from "@/components/I18nProvider";
import { effectivePrice } from "@/lib/quote";
import { formatMoney } from "@/lib/format";
import { variantLabel } from "@/lib/variants";
import type { Product, ProductVariant } from "@/lib/types";
import { useRovingNavigation } from "@/hooks/useKeyboard";

// Size/color picker shown when a product with variants is added to the
// bill (scan, search or tap). Out-of-stock variants are disabled unless
// the shop allows negative stock.
export function VariantPicker({
  product,
  sym,
  allowNegativeStock,
  onPick,
  onClose,
}: {
  product: Product;
  sym: string;
  allowNegativeStock?: boolean;
  onPick: (variant: ProductVariant) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const variants = product.variants ?? [];
  const { ref: listNavRef, onKeyDown: listNavKeyDown } = useRovingNavigation({ itemSelector: "button", orientation: "vertical", manageTabIndex: false });
  return (
    <Modal title={t("variants.pickTitle")} onClose={onClose} size="md">
      <p className="mb-3 text-sm text-foreground-muted">{t("variants.pickHint", { name: product.name })}</p>
      <div ref={listNavRef} onKeyDown={listNavKeyDown} className="flex flex-col gap-2">
        {variants.map((v) => {
          const out = v.stock <= 0 && !allowNegativeStock;
          return (
            <button
              key={v.id}
              type="button"
              disabled={out}
              onClick={() => onPick(v)}
              className="flex items-center justify-between gap-3 rounded-xl border border-border px-4 py-3 text-left text-sm transition-colors hover:border-brand hover:bg-brand-soft focus-visible:border-brand focus-visible:bg-brand-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:cursor-not-allowed disabled:opacity-50"
            >
              <span className="min-w-0 flex-1 truncate font-medium text-foreground">{variantLabel(v)}</span>
              <span className="shrink-0 text-foreground-muted">{formatMoney(effectivePrice(product, v), sym)}</span>
              <span className={`shrink-0 text-xs ${out ? "text-danger" : "text-foreground-muted"}`}>
                {out ? t("variants.outOfStock") : t("variants.inStock", { count: v.stock })}
              </span>
            </button>
          );
        })}
      </div>
      <div className="mt-4 flex justify-end">
        <Button type="button" variant="secondary" onClick={onClose}>
          {t("variants.cancel")}
        </Button>
      </div>
    </Modal>
  );
}
