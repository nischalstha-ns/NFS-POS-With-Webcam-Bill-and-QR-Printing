"use client";

// Held / parked carts list (SALES-001) for the POS: multiple named holds,
// resume (server re-prices + re-checks stock), discard, expiry labels.
// Integrator: render in the POS page and load resumed items into the cart;
// use holdCart() from lib/heldCarts to park the current cart.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/Toast";
import { useTranslation } from "@/components/I18nProvider";
import { tx } from "@/lib/advanced";
import { describeApiError } from "@/lib/api";
import { formatMoney } from "@/lib/format";
import {
  discardHeldCart, expiryLabel, fetchHeldCarts, resumeHeldCart,
  type HeldCart, type ResumedLine,
} from "@/lib/heldCarts";

export function HeldCartsPanel({
  sym,
  onResume,
}: {
  sym: string;
  onResume: (hold: HeldCart, items: ResumedLine[]) => void;
}) {
  const { t } = useTranslation();
  const { show } = useToast();
  const qc = useQueryClient();
  const holds = useQuery({ queryKey: ["held-carts"], queryFn: fetchHeldCarts });

  const resume = useMutation({
    mutationFn: (id: number) => resumeHeldCart(id),
    onSuccess: ({ hold, items, allAvailable }) => {
      qc.invalidateQueries({ queryKey: ["held-carts"] });
      if (!allAvailable) {
        show(tx(t, "heldCarts.someUnavailable", "Some held items are short on stock — check the cart."), "error");
      }
      onResume(hold, items);
    },
    onError: (err) => show(describeApiError(err, tx(t, "heldCarts.resumeFailed", "Could not resume that cart.")), "error"),
  });
  const discard = useMutation({
    mutationFn: (id: number) => discardHeldCart(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["held-carts"] }),
    onError: (err) => show(describeApiError(err, tx(t, "heldCarts.discardFailed", "Could not discard that cart.")), "error"),
  });

  if (!holds.data || holds.data.count === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-sm font-semibold text-foreground">
        {tx(t, "heldCarts.title", "Held carts ({count})", { count: holds.data.count })}
      </h3>
      {holds.data.holds.map((hold) => (
        <div key={hold.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm">
          <span className="font-medium">{hold.name}</span>
          <span className="text-foreground/60">
            {tx(t, "heldCarts.summary", "{items} item(s) · {total} · {expiry}", {
              items: hold.itemCount,
              total: formatMoney(hold.estimatedTotal, sym),
              expiry: expiryLabel(hold.expiresAt),
            })}
          </span>
          <span className="ml-auto flex gap-2">
            <Button onClick={() => resume.mutate(hold.id)} disabled={resume.isPending || hold.expired}>
              {tx(t, "heldCarts.resume", "Resume")}
            </Button>
            <Button variant="secondary" onClick={() => discard.mutate(hold.id)} disabled={discard.isPending}>
              {tx(t, "heldCarts.discard", "Discard")}
            </Button>
          </span>
        </div>
      ))}
    </div>
  );
}
