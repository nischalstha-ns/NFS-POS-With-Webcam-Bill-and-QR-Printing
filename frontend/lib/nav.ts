import {
  BarChart3,
  CalendarCheck,
  HandCoins,
  LayoutDashboard,
  Network,
  Package,
  ReceiptText,
  Wallet,
  BookOpen,
  ScanBarcode,
  Settings,
  ShieldCheck,
  ShoppingBag,
  Truck,
  Users,
} from "lucide-react";
import { can, isAdmin, isFranchisor } from "./perm.ts";
import { EASY_NAV_HREFS } from "./easyMode.ts";
import type { TranslationKey } from "./i18n";
import type { AuthUser, Permission, ShopSettings } from "./types";

export type NavItem = {
  href: string;
  labelKey: TranslationKey;
  shortKey?: TranslationKey;
  /** English label shown until the integrator adds labelKey to locales. */
  fallbackLabel?: string;
  icon: typeof LayoutDashboard;
  adminOnly?: boolean;
  perm?: Permission;
  hubOnly?: boolean;
  staffOnly?: boolean;
  primary?: boolean;
  serialOnly?: boolean;
  /** Only listed in Easy Mode (Phase B pages: /udharo, /day-end). */
  easyOnly?: boolean;
};

// staffOnly = hidden from read-only franchisor accounts (they get Reports +
// Branches only). perm = needs that granular right (admins always pass).
// Team is not a nav item any more (Phase A): staff management lives in
// Settings > Staff, and /team redirects there.
export const NAV_ITEMS: NavItem[] = [
  { href: "/dashboard", labelKey: "nav.dashboard", icon: LayoutDashboard, staffOnly: true, primary: true },
  { href: "/pos", labelKey: "nav.pos", shortKey: "nav.posShort", icon: ScanBarcode, staffOnly: true, primary: true },
  { href: "/orders", labelKey: "nav.orders", shortKey: "nav.ordersShort", icon: ShoppingBag, perm: "orders", primary: true },
  { href: "/inventory", labelKey: "nav.inventory", icon: Package, staffOnly: true, primary: true },
  { href: "/purchasing", labelKey: "nav.purchasing", icon: Truck, perm: "purchasing" },
  { href: "/customers", labelKey: "nav.customers", icon: Users, staffOnly: true },
  { href: "/udharo", labelKey: "nav.udharo", icon: HandCoins, staffOnly: true },
  { href: "/sales", labelKey: "nav.sales", icon: ReceiptText, staffOnly: true },
  { href: "/warranty", labelKey: "nav.warranty", icon: ShieldCheck, staffOnly: true, serialOnly: true },
  { href: "/reports", labelKey: "nav.reports", icon: BarChart3, perm: "reports" },
  { href: "/day-end", labelKey: "nav.dayEnd", icon: CalendarCheck, staffOnly: true },
  { href: "/expenses", labelKey: "nav.expenses", icon: Wallet, staffOnly: true },
  { href: "/suppliers", labelKey: "nav.suppliersPayable", icon: BookOpen, perm: "purchasing" },
  { href: "/codes", labelKey: "nav.codes", icon: ScanBarcode, adminOnly: true },
  { href: "/branches", labelKey: "nav.branches", icon: Network, hubOnly: true },
  { href: "/settings", labelKey: "nav.settings", icon: Settings, adminOnly: true },
];

// Single source of truth for "which sections may this user open" — the
// sidebar, bottom nav, Alt+number jumps and global-search shortcuts all
// filter through here so they can never disagree. Easy Mode narrows the
// list to EASY_NAV_HREFS (same permission rules, Easy order).
function allowed(item: NavItem, me: AuthUser, shop: ShopSettings | undefined): boolean {
  const isHub = shop?.syncRole === "hub";
  if (item.serialOnly && !shop?.serialTracking) return false;
  if (item.hubOnly) return isHub && (isAdmin(me) || isFranchisor(me));
  if (item.adminOnly) return isAdmin(me);
  if (item.staffOnly) return me.role !== "franchisor";
  if (item.perm) return can(me, item.perm);
  return true;
}

export function visibleNavItems(
  me: AuthUser | undefined,
  shop: ShopSettings | undefined,
  opts?: { easy?: boolean }
): NavItem[] {
  if (!me) return [];
  if (opts?.easy) {
    const byHref = new Map(NAV_ITEMS.map((i) => [i.href, i]));
    return EASY_NAV_HREFS.map((href) => byHref.get(href)).filter(
      (item): item is NavItem => Boolean(item && allowed(item, me, shop))
    );
  }
  return NAV_ITEMS.filter((item) => !item.easyOnly && allowed(item, me, shop));
}
