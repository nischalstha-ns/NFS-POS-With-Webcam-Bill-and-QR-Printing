import {
  BarChart3,
  LayoutDashboard,
  Network,
  Package,
  ReceiptText,
  ScanBarcode,
  Settings,
  ShieldCheck,
  ShoppingBag,
  Truck,
  UserCog,
  Users,
} from "lucide-react";
import { can, isAdmin, isFranchisor } from "./perm.ts";
import type { TranslationKey } from "./i18n";
import type { AuthUser, Permission, ShopSettings } from "./types";

export type NavItem = {
  href: string;
  labelKey: TranslationKey;
  shortKey?: TranslationKey;
  icon: typeof LayoutDashboard;
  adminOnly?: boolean;
  perm?: Permission;
  hubOnly?: boolean;
  staffOnly?: boolean;
  primary?: boolean;
  serialOnly?: boolean;
};

// staffOnly = hidden from read-only franchisor accounts (they get Reports +
// Branches only). perm = needs that granular right (admins always pass).
export const NAV_ITEMS: NavItem[] = [
  { href: "/dashboard", labelKey: "nav.dashboard", icon: LayoutDashboard, staffOnly: true, primary: true },
  { href: "/pos", labelKey: "nav.pos", shortKey: "nav.posShort", icon: ScanBarcode, staffOnly: true, primary: true },
  { href: "/orders", labelKey: "nav.orders", shortKey: "nav.ordersShort", icon: ShoppingBag, perm: "orders", primary: true },
  { href: "/inventory", labelKey: "nav.inventory", icon: Package, staffOnly: true, primary: true },
  { href: "/purchasing", labelKey: "nav.purchasing", icon: Truck, perm: "purchasing" },
  { href: "/customers", labelKey: "nav.customers", icon: Users, staffOnly: true },
  { href: "/sales", labelKey: "nav.sales", icon: ReceiptText, staffOnly: true },
  { href: "/warranty", labelKey: "nav.warranty", icon: ShieldCheck, staffOnly: true, serialOnly: true },
  { href: "/reports", labelKey: "nav.reports", icon: BarChart3, perm: "reports" },
  { href: "/team", labelKey: "nav.team", icon: UserCog, adminOnly: true },
  { href: "/codes", labelKey: "nav.codes", icon: ScanBarcode, adminOnly: true },
  { href: "/branches", labelKey: "nav.branches", icon: Network, hubOnly: true },
  { href: "/settings", labelKey: "nav.settings", icon: Settings, adminOnly: true },
];

// Single source of truth for "which sections may this user open" — the
// sidebar, bottom nav, Alt+number jumps and global-search shortcuts all
// filter through here so they can never disagree.
export function visibleNavItems(
  me: AuthUser | undefined,
  shop: ShopSettings | undefined
): NavItem[] {
  const isHub = shop?.syncRole === "hub";
  return NAV_ITEMS.filter((item) => {
    if (!me) return false;
    if (item.serialOnly && !shop?.serialTracking) return false;
    if (item.hubOnly) return isHub && (isAdmin(me) || isFranchisor(me));
    if (item.adminOnly) return isAdmin(me);
    if (item.staffOnly) return me.role !== "franchisor";
    if (item.perm) return can(me, item.perm);
    return true;
  });
}
