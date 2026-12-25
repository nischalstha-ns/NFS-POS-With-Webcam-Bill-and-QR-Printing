"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import {
  LayoutDashboard,
  ScanBarcode,
  Package,
  Users,
  ReceiptText,
  Settings,
  Search,
  CornerDownLeft,
  ShoppingBag,
  Truck,
  BarChart3,
  UserCog,
  Network,
  ShieldCheck,
} from "lucide-react";
import { useTranslation } from "@/components/I18nProvider";
import { effectivePrice } from "@/lib/quote";
import { formatMoney } from "@/lib/format";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { api } from "@/lib/api";
import type { Product } from "@/lib/types";

// Every app section is searchable by name (not only the sidebar favourites).
const SHORTCUTS = [
  { href: "/dashboard", labelKey: "globalSearch.navDashboard", icon: LayoutDashboard },
  { href: "/pos", labelKey: "globalSearch.navPos", icon: ScanBarcode },
  { href: "/orders", labelKey: "nav.orders", icon: ShoppingBag },
  { href: "/inventory", labelKey: "globalSearch.navInventory", icon: Package },
  { href: "/purchasing", labelKey: "nav.purchasing", icon: Truck },
  { href: "/customers", labelKey: "globalSearch.navCustomers", icon: Users },
  { href: "/sales", labelKey: "globalSearch.navSales", icon: ReceiptText },
  { href: "/warranty", labelKey: "nav.warranty", icon: ShieldCheck },
  { href: "/reports", labelKey: "nav.reports", icon: BarChart3 },
  { href: "/team", labelKey: "nav.team", icon: UserCog },
  { href: "/codes", labelKey: "nav.codes", icon: ScanBarcode },
  { href: "/branches", labelKey: "nav.branches", icon: Network },
  { href: "/settings", labelKey: "globalSearch.navSettings", icon: Settings },
] as const;

interface SearchResults {
  products: (Product & { matchedVariants?: { id: number; label: string | null; stock: number }[] })[];
  customers: { id: number; name: string; phone: string; totalDue: number }[];
  invoices: { id: number; invoiceNumber: string; customerName: string; totalAmount: number }[];
  suppliers: { id: number; name: string; phone: string | null }[];
}

// Mount this component only while it should be visible (e.g.
// `{searchOpen && <GlobalSearch ... />}`) rather than keeping it always
// mounted and toggling an `open` prop — a fresh mount starts from a clean
// query with no reset-on-open effect needed.
//
// Searches EVERYTHING via GET /api/search (products incl. size/color/NFS
// code, customers, invoices, suppliers) with multi-word matching, grouped
// by type. Opened with Ctrl/Cmd+K from AppShell.
export function GlobalSearch({ onClose, sym }: { onClose: () => void; sym: string }) {
  const router = useRouter();
  const { t } = useTranslation();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const committed = useDebouncedValue(query.trim(), 200);

  const { data: results, isFetching } = useQuery({
    queryKey: ["global-search", committed],
    queryFn: () => api.get<SearchResults>(`/search?q=${encodeURIComponent(committed)}`),
    enabled: committed.length >= 2,
  });

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    function handleKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [onClose]);

  const go = (href: string) => {
    router.push(href);
    onClose();
  };

  const shortcuts = SHORTCUTS.filter((s) =>
    t(s.labelKey).toLowerCase().includes(query.trim().toLowerCase())
  );
  const hasResults =
    !!results &&
    (results.products.length > 0 ||
      results.customers.length > 0 ||
      results.invoices.length > 0 ||
      results.suppliers.length > 0);

  const groupTitle = (label: string) => (
    <p className="px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-foreground-muted">{label}</p>
  );
  const rowCls =
    "flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left text-sm transition-colors hover:bg-brand-soft";

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 p-4 pt-[12vh] backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={t("globalSearch.aria")}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="glass-panel w-full max-w-xl overflow-hidden rounded-2xl bg-surface-elevated shadow-2xl">
        <div className="flex items-center gap-3 border-b border-border-subtle px-4 py-3.5">
          <Search className="h-4 w-4 shrink-0 text-foreground-muted" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("globalSearch.placeholderAll")}
            aria-label={t("globalSearch.aria")}
            className="w-full bg-transparent text-sm text-foreground outline-none placeholder:text-foreground-muted"
          />
          <kbd className="hidden shrink-0 rounded-md border border-border-subtle px-1.5 py-0.5 text-[10px] font-medium text-foreground-muted sm:block">
            Esc
          </kbd>
        </div>

        <div className="max-h-[60vh] overflow-y-auto p-2">
          {shortcuts.length > 0 && (
            <div className="mb-1">
              {groupTitle(t("globalSearch.goTo"))}
              {shortcuts.map((s) => {
                const Icon = s.icon;
                return (
                  <button
                    key={s.href}
                    type="button"
                    onClick={() => go(s.href)}
                    className="group flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left text-sm text-foreground transition-colors hover:bg-brand-soft"
                  >
                    <Icon className="h-4 w-4 shrink-0 text-foreground-muted" aria-hidden="true" />
                    {t(s.labelKey)}
                    <CornerDownLeft className="ml-auto h-3.5 w-3.5 shrink-0 text-foreground-muted opacity-0 group-hover:opacity-100" aria-hidden="true" />
                  </button>
                );
              })}
            </div>
          )}

          {committed.length >= 2 && (
            <div>
              {isFetching && !results ? (
                <p className="px-2.5 py-2 text-sm text-foreground-muted">{t("globalSearch.searching")}</p>
              ) : !hasResults ? (
                <p className="px-2.5 py-2 text-sm text-foreground-muted">
                  {t("globalSearch.noMatchAll", { query: committed })}
                </p>
              ) : (
                <>
                  {results!.products.length > 0 && (
                    <div>
                      {groupTitle(t("globalSearch.products"))}
                      {results!.products.map((p) => (
                        <button key={p.id} type="button" onClick={() => go("/inventory")} className={rowCls}>
                          <span className="min-w-0 flex-1 truncate font-medium text-foreground">
                            {p.name}
                            {p.nfsCode && <span className="ml-1.5 font-mono text-xs font-normal text-brand">{p.nfsCode}</span>}
                            {p.barcode && <span className="ml-1.5 font-normal text-foreground-muted">· {p.barcode}</span>}
                            {(p.matchedVariants ?? []).map((v) => (
                              <span key={v.id} className="ml-1.5 rounded-full bg-brand-soft px-1.5 py-0.5 text-[11px] font-medium text-brand">
                                {v.label}
                              </span>
                            ))}
                          </span>
                          <span className="shrink-0 text-foreground-muted">{formatMoney(effectivePrice(p), sym)}</span>
                        </button>
                      ))}
                    </div>
                  )}
                  {results!.customers.length > 0 && (
                    <div>
                      {groupTitle(t("globalSearch.customers"))}
                      {results!.customers.map((c) => (
                        <button key={c.id} type="button" onClick={() => go("/customers")} className={rowCls}>
                          <span className="min-w-0 flex-1 truncate font-medium text-foreground">
                            {c.name}
                            <span className="ml-1.5 font-normal text-foreground-muted">· {c.phone}</span>
                          </span>
                          {c.totalDue > 0 && (
                            <span className="shrink-0 text-xs text-warning">{formatMoney(c.totalDue, sym)}</span>
                          )}
                        </button>
                      ))}
                    </div>
                  )}
                  {results!.invoices.length > 0 && (
                    <div>
                      {groupTitle(t("globalSearch.invoices"))}
                      {results!.invoices.map((inv) => (
                        <button key={inv.id} type="button" onClick={() => go("/sales")} className={rowCls}>
                          <span className="min-w-0 flex-1 truncate font-medium text-foreground">
                            {inv.invoiceNumber}
                            <span className="ml-1.5 font-normal text-foreground-muted">· {inv.customerName}</span>
                          </span>
                          <span className="shrink-0 text-foreground-muted">{formatMoney(inv.totalAmount, sym)}</span>
                        </button>
                      ))}
                    </div>
                  )}
                  {results!.suppliers.length > 0 && (
                    <div>
                      {groupTitle(t("globalSearch.suppliers"))}
                      {results!.suppliers.map((s) => (
                        <button key={s.id} type="button" onClick={() => go("/purchasing")} className={rowCls}>
                          <span className="min-w-0 flex-1 truncate font-medium text-foreground">
                            {s.name}
                            {s.phone && <span className="ml-1.5 font-normal text-foreground-muted">· {s.phone}</span>}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
