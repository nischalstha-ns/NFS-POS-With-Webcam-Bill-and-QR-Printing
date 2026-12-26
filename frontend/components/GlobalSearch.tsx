"use client";

import { useEffect, useMemo, useState } from "react";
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
import { moveIndex } from "@/lib/keyboard";
import { useFocusTrap } from "@/hooks/useKeyboard";
import { useMe } from "@/hooks/useAuth";
import { useShopSettings } from "@/hooks/useShopSettings";
import { visibleNavItems } from "@/lib/nav";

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
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const committed = useDebouncedValue(query.trim(), 200);
  // Focus trap + Esc + focus restore to the search button that opened us.
  const panelRef = useFocusTrap<HTMLDivElement>(onClose, { initialFocus: "input" });

  const { data: me } = useMe();
  const { data: shop } = useShopSettings();
  const { data: results, isFetching, isError } = useQuery({
    queryKey: ["global-search", committed],
    queryFn: () => api.get<SearchResults>(`/search?q=${encodeURIComponent(committed)}`),
    enabled: committed.length >= 2,
  });

  const go = (href: string) => {
    router.push(href);
    onClose();
    // Land keyboard focus on the new page content, not back on the shell.
    setTimeout(() => document.getElementById("main-content")?.focus(), 60);
  };

  // Same visibility rules as the sidebar: never offer a section this
  // user cannot open (Settings/Team/Codes for a cashier, etc.).
  const allowedHrefs = new Set(visibleNavItems(me, shop).map((i) => i.href));
  const shortcuts = SHORTCUTS.filter(
    (s) =>
      allowedHrefs.has(s.href) &&
      t(s.labelKey).toLowerCase().includes(query.trim().toLowerCase())
  );
  const hasResults =
    !!results &&
    (results.products.length > 0 ||
      results.customers.length > 0 ||
      results.invoices.length > 0 ||
      results.suppliers.length > 0);

  // One flat, arrow-navigable list across groups (combobox pattern: focus
  // stays in the input, aria-activedescendant tracks the highlight, Enter
  // opens it). Mouse hover and keyboard share the same highlight.
  interface Entry { key: string; href: string; group: string; shortcut?: boolean; content: React.ReactNode }
  const entries = useMemo<Entry[]>(() => {
    const list: Entry[] = shortcuts.map((s) => {
      const Icon = s.icon;
      return {
        key: `nav-${s.href}`,
        href: s.href,
        group: t("globalSearch.goTo"),
        shortcut: true,
        content: (
          <>
            <Icon className="h-4 w-4 shrink-0 text-foreground-muted" aria-hidden="true" />
            {t(s.labelKey)}
            <CornerDownLeft className="ml-auto h-3.5 w-3.5 shrink-0 text-foreground-muted opacity-0 group-hover:opacity-100" aria-hidden="true" />
          </>
        ),
      };
    });
    if (committed.length >= 2 && results) {
      for (const p of results.products) {
        list.push({
          key: `product-${p.id}`, href: "/inventory", group: t("globalSearch.products"),
          content: (
            <>
              <span className="min-w-0 flex-1 truncate font-medium text-foreground">
                {p.name}
                {p.nfsCode && <span className="ml-1.5 font-mono text-xs font-normal text-brand">{p.nfsCode}</span>}
                {p.barcode && <span className="ml-1.5 font-normal text-foreground-muted">· {p.barcode}</span>}
                {(p.matchedVariants ?? []).map((v) => (
                  <span key={v.id} className="ml-1.5 rounded-full bg-brand-soft px-1.5 py-0.5 text-[11px] font-medium text-brand">{v.label}</span>
                ))}
              </span>
              <span className="shrink-0 text-foreground-muted">{formatMoney(effectivePrice(p), sym)}</span>
            </>
          ),
        });
      }
      for (const c of results.customers) {
        list.push({
          key: `customer-${c.id}`, href: "/customers", group: t("globalSearch.customers"),
          content: (
            <>
              <span className="min-w-0 flex-1 truncate font-medium text-foreground">
                {c.name}
                <span className="ml-1.5 font-normal text-foreground-muted">· {c.phone}</span>
              </span>
              {c.totalDue > 0 && <span className="shrink-0 text-xs text-warning">{formatMoney(c.totalDue, sym)}</span>}
            </>
          ),
        });
      }
      for (const inv of results.invoices) {
        list.push({
          key: `invoice-${inv.id}`, href: "/sales", group: t("globalSearch.invoices"),
          content: (
            <>
              <span className="min-w-0 flex-1 truncate font-medium text-foreground">
                {inv.invoiceNumber}
                <span className="ml-1.5 font-normal text-foreground-muted">· {inv.customerName}</span>
              </span>
              <span className="shrink-0 text-foreground-muted">{formatMoney(inv.totalAmount, sym)}</span>
            </>
          ),
        });
      }
      for (const s of results.suppliers) {
        list.push({
          key: `supplier-${s.id}`, href: "/purchasing", group: t("globalSearch.suppliers"),
          content: (
            <span className="min-w-0 flex-1 truncate font-medium text-foreground">
              {s.name}
              {s.phone && <span className="ml-1.5 font-normal text-foreground-muted">· {s.phone}</span>}
            </span>
          ),
        });
      }
    }
    return list;
  }, [shortcuts, committed, results, sym, t]);

  const activeIndex = entries.length === 0 ? -1 : Math.min(active, entries.length - 1);

  useEffect(() => {
    panelRef.current
      ?.querySelector('[data-active="true"]')
      ?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, panelRef]);

  function onInputKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => moveIndex(Math.min(a, entries.length - 1), e.key === "ArrowDown" ? 1 : -1, entries.length));
    } else if (e.key === "PageDown" || e.key === "PageUp") {
      e.preventDefault();
      setActive((a) => Math.max(0, Math.min(entries.length - 1, a + (e.key === "PageDown" ? 5 : -5))));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const entry = entries[activeIndex];
      if (entry) go(entry.href);
    }
  }

  const groupTitle = (label: string) => (
    <p aria-hidden="true" className="px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-foreground-muted">{label}</p>
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 p-4 pt-[12vh] backdrop-blur-sm"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={t("globalSearch.aria")}
        className="glass-panel w-full max-w-xl overflow-hidden rounded-2xl bg-surface-elevated shadow-2xl outline-none"
      >
        <div className="flex items-center gap-3 border-b border-border-subtle px-4 py-3.5">
          <Search className="h-4 w-4 shrink-0 text-foreground-muted" aria-hidden="true" />
          <input
            type="text"
            role="combobox"
            aria-expanded={entries.length > 0}
            aria-controls="global-search-results"
            aria-activedescendant={activeIndex >= 0 ? `global-search-option-${activeIndex}` : undefined}
            aria-autocomplete="list"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            onKeyDown={onInputKeyDown}
            placeholder={t("globalSearch.placeholderAll")}
            aria-label={t("globalSearch.aria")}
            className="w-full bg-transparent text-sm text-foreground outline-none placeholder:text-foreground-muted"
          />
          <kbd className="hidden shrink-0 rounded-md border border-border-subtle px-1.5 py-0.5 text-[10px] font-medium text-foreground-muted sm:block">
            Esc
          </kbd>
        </div>

        <div id="global-search-results" role="listbox" aria-label={t("globalSearch.aria")} className="max-h-[60vh] overflow-y-auto p-2">
          {entries.map((entry, i) => (
            <div key={entry.key}>
              {(i === 0 || entries[i - 1].group !== entry.group) && groupTitle(entry.group)}
              <button
                id={`global-search-option-${i}`}
                type="button"
                role="option"
                tabIndex={-1}
                aria-selected={i === activeIndex}
                data-active={i === activeIndex || undefined}
                onClick={() => go(entry.href)}
                onMouseEnter={() => setActive(i)}
                className={
                  entry.shortcut
                    ? `group flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left text-sm text-foreground transition-colors ${i === activeIndex ? "bg-brand-soft" : "hover:bg-brand-soft"}`
                    : `flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left text-sm transition-colors ${i === activeIndex ? "bg-brand-soft" : "hover:bg-brand-soft"}`
                }
              >
                {entry.content}
              </button>
            </div>
          ))}
          {committed.length >= 2 && isFetching && !results && (
            <p className="px-2.5 py-2 text-sm text-foreground-muted">{t("globalSearch.searching")}</p>
          )}
          {committed.length >= 2 && isError && !isFetching && (
            <p role="alert" className="px-2.5 py-2 text-sm text-danger">
              {t("common.loadFailed")}
            </p>
          )}
          {committed.length >= 2 && !isFetching && !isError && !hasResults && shortcuts.length === 0 && (
            <p className="px-2.5 py-2 text-sm text-foreground-muted">
              {t("globalSearch.noMatchAll", { query: committed })}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
