"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Settings, LogOut, Menu, X, Search, Bell, ChevronDown, Cloud, CloudOff, CalendarRange, MoreHorizontal, Keyboard } from "lucide-react";
import { clsx } from "clsx";
import { api } from "@/lib/api";
import { useShopSettings } from "@/hooks/useShopSettings";
import { useMe } from "@/hooks/useAuth";
import { useLowStock } from "@/hooks/useProducts";
import { useSyncStatus } from "@/hooks/useSyncStatus";
import { BrandFooter } from "@/components/BrandFooter";
import { GlobalSearch } from "@/components/GlobalSearch";
import { ShortcutHelp } from "@/components/ShortcutHelp";
import { decideGlobalShortcut, isTypingTarget } from "@/lib/keyboard";
import { describeTarget, isModalOpen, useMenuKeyboard, useRovingNavigation } from "@/hooks/useKeyboard";
import { ThemeToggle } from "@/components/ThemeToggle";
import { UpdateBanner } from "@/components/UpdateBanner";
import { useUpdateStatus } from "@/hooks/useUpdate";
import { isAdmin } from "@/lib/perm";
import { visibleNavItems } from "@/lib/nav";
import { useEasyMode } from "@/hooks/useEasyMode";
import { tx } from "@/lib/advanced";
import { useQueryClient } from "@tanstack/react-query";
import { LanguageToggle } from "@/components/LanguageToggle";
import { EasyModeToggle } from "@/components/EasyModeToggle";
import { useTranslation } from "@/components/I18nProvider";
import { roleLabel } from "@/lib/enumLabels";
import { currencySymbolOf } from "@/lib/format";


export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { data: shop } = useShopSettings();
  const { data: me } = useMe();
  const { data: lowStock } = useLowStock();
  const { data: health } = useSyncStatus();
  const { data: update } = useUpdateStatus(isAdmin(me));
  const [navOpen, setNavOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const userMenuRef = useRef<HTMLDivElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const { triggerRef: userMenuTriggerRef, menuRef: userMenuRef2, menuOnKeyDown: userMenuKeyDown, triggerOnKeyDown: userMenuTriggerKeyDown } = useMenuKeyboard({ open: userMenuOpen, setOpen: setUserMenuOpen });
  const { ref: sidebarNavRef, onKeyDown: sidebarNavKeyDown } = useRovingNavigation({ itemSelector: "a[href]", orientation: "vertical", typeahead: true });
  const { ref: bottomNavRef, onKeyDown: bottomNavKeyDown } = useRovingNavigation({ itemSelector: "a[href],button", orientation: "horizontal", manageTabIndex: false });
  const { t } = useTranslation();

  const { easy } = useEasyMode();
  const visibleItems = visibleNavItems(me, shop, { easy });
  // Easy Mode: the whole list is already ~6-8 items; the phone bottom bar
  // shows the first four and the rest stay behind "More".
  const primaryItems = easy ? visibleItems.slice(0, 4) : visibleItems.filter((i) => i.primary);

  const queryClient = useQueryClient();
  async function handleLogout() {
    try {
      await api.post("/auth/logout");
    } catch {
      // Server unreachable: still drop the local session view below —
      // staying on a signed-in screen would be worse.
    }
    // Never let the next person on this device see the previous user's
    // cached shop/customer/sales data.
    queryClient.clear();
    router.replace("/login");
  }

  // Global shortcuts (lib/keyboard decides): Ctrl/Cmd+K search (allowed
  // while typing), "?" shortcut help and Alt+1-9 section jumps (never while
  // typing, never behind a modal — dialogs own the keyboard). POS F-keys and
  // scanner handling live on the POS page and are untouched by these.
  const visibleItemsRef = useRef(visibleItems);
  useEffect(() => {
    visibleItemsRef.current = visibleItems;
  });
  useEffect(() => {
    function handleKey(e: KeyboardEvent) {
      const decision = decideGlobalShortcut(e, {
        typing: isTypingTarget(describeTarget(e.target as Element)),
        modalOpen: isModalOpen(),
      });
      if (decision.action === "search") {
        e.preventDefault();
        setSearchOpen(true);
      } else if (decision.action === "help") {
        e.preventDefault();
        setHelpOpen(true);
      } else if (decision.action === "nav") {
        const item = visibleItemsRef.current[decision.index];
        if (!item) return;
        e.preventDefault();
        router.push(item.href);
        requestAnimationFrame(() => document.getElementById("main-content")?.focus());
      }
    }
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [router]);

  // Mobile drawer: focus moves in on open, Esc closes and returns focus to
  // the menu button. (On desktop the sidebar is static; navOpen stays false.)
  useEffect(() => {
    if (!navOpen) return;
    const first = document.querySelector<HTMLElement>("#app-sidebar nav a[href]");
    first?.focus();
    function handleKey(e: KeyboardEvent) {
      if (e.key === "Escape" && !isModalOpen()) {
        e.preventDefault();
        setNavOpen(false);
        menuButtonRef.current?.focus();
      }
    }
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [navOpen]);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) setUserMenuOpen(false);
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const isOnline = health?.status === "ok";
  const sym = currencySymbolOf(shop);

  // Subtle backend status dot (replaces the old blocking "Backend not
  // connected" banner). Tooltip/aria-label carry the meaning; admins can
  // click through to Settings > Backend to test/fix the connection.
  const backendDot = (
    <span
      className={clsx("h-2.5 w-2.5 shrink-0 rounded-full", isOnline ? "bg-success" : "bg-danger")}
      aria-hidden="true"
    />
  );
  const backendLabel = isOnline ? t("shell.backendConnected") : t("shell.backendDisconnected");
  const backendStatus = isAdmin(me) ? (
    <Link
      href="/settings?tab=Backend"
      title={backendLabel}
      aria-label={backendLabel}
      className="flex h-9 w-9 items-center justify-center rounded-lg text-foreground-muted transition-colors hover:bg-surface-muted"
    >
      {backendDot}
    </Link>
  ) : (
    <span title={backendLabel} aria-label={backendLabel} role="img" className="flex h-9 w-9 items-center justify-center">
      {backendDot}
    </span>
  );

  return (
    <div className="flex h-dvh flex-1 flex-col overflow-hidden lg:flex-row">
      <a href="#main-content" className="skip-link" onClick={() => document.getElementById("main-content")?.focus()}>
        {t("shell.skipToContent")}
      </a>
      <header className="sticky top-0 z-30 flex shrink-0 items-center justify-between border-b border-border-subtle bg-surface/95 px-4 py-3 backdrop-blur-md lg:hidden">
        <div className="flex items-center gap-2">
          <Image src="/logo.png" alt="" width={28} height={28} className="brand-logo h-7 w-7 shrink-0 object-contain" aria-hidden="true" />
          <span className="truncate font-semibold text-foreground">{shop?.shopName || "NFS-POS"}</span>
        </div>
        <div className="flex items-center gap-1">
          {backendStatus}
          <button
            type="button"
            aria-label={t("shell.search")}
            onClick={() => setSearchOpen(true)}
            className="flex h-9 w-9 items-center justify-center rounded-lg text-foreground-muted hover:bg-surface-muted"
          >
            <Search className="h-5 w-5" aria-hidden="true" />
          </button>
          <EasyModeToggle />
          <LanguageToggle />
          <ThemeToggle />
          <button
            type="button"
            ref={menuButtonRef}
            aria-label={navOpen ? t("shell.closeMenu") : t("shell.openMenu")}
            aria-expanded={navOpen}
            aria-controls="app-sidebar"
            onClick={() => setNavOpen((v) => !v)}
            className="flex h-9 w-9 items-center justify-center rounded-lg text-foreground-muted hover:bg-surface-muted"
          >
            {navOpen ? <X className="h-5 w-5" aria-hidden="true" /> : <Menu className="h-5 w-5" aria-hidden="true" />}
          </button>
        </div>
      </header>

      {navOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/60 backdrop-blur-sm lg:hidden"
          onClick={() => setNavOpen(false)}
          aria-hidden="true"
        />
      )}

      <aside
        id="app-sidebar"
        data-open={navOpen}
        className={clsx(
          "app-sidebar fixed inset-y-0 left-0 z-50 flex w-[232px] shrink-0 flex-col border-r border-border-subtle bg-surface lg:sticky lg:top-0 lg:z-auto lg:h-dvh lg:translate-x-0",
          navOpen ? "translate-x-0" : "invisible -translate-x-full lg:visible"
        )}
      >
        <div className="flex shrink-0 items-center gap-2.5 border-b border-border-subtle px-5 py-5">
          <span className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-soft">
            <Image src="/logo.png" alt="" width={22} height={22} className="brand-logo h-[22px] w-[22px] object-contain" aria-hidden="true" />
          </span>
          <span className="truncate font-semibold tracking-tight text-foreground">{shop?.shopName || "NFS-POS"}</span>
        </div>
        <nav ref={sidebarNavRef} onKeyDown={sidebarNavKeyDown} aria-label={t("shell.primaryNav")} className="min-h-0 flex-1 space-y-1 overflow-y-auto overscroll-contain px-3 py-4">
          {visibleItems.map((item, itemIndex) => {
            const active = pathname.startsWith(item.href);
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                aria-keyshortcuts={itemIndex < 9 ? `Alt+${itemIndex + 1}` : undefined}
                onClick={() => {
                  setNavOpen(false);
                  if (window.matchMedia("(max-width: 1023px)").matches) {
                    requestAnimationFrame(() => document.getElementById("main-content")?.focus());
                  }
                }}
                className={clsx(
                  "relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors duration-150",
                  active
                    ? "bg-brand text-brand-foreground shadow-sm"
                    : "text-foreground-muted hover:bg-surface-muted hover:text-foreground"
                )}
              >
                <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
                {tx(t, item.labelKey, item.fallbackLabel ?? item.labelKey)}
                {item.href === "/settings" && update?.updateAvailable && (
                  <span className="ml-auto h-2 w-2 rounded-full bg-brand shadow-[0_0_6px_var(--brand-glow)]" aria-label={t("shell.updateAvailable")} />
                )}
              </Link>
            );
          })}
        </nav>
        <div className="shrink-0 border-t border-border-subtle p-3">
          {me && (
            <div className="mb-2 px-3 py-1.5">
              <p className="truncate text-sm font-medium text-foreground">{me.name}</p>
              <p className="text-xs capitalize text-foreground-muted">{roleLabel(t, me.role)}</p>
            </div>
          )}
          <button
            type="button"
            onClick={() => setHelpOpen(true)}
            aria-keyshortcuts="?"
            className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium text-foreground-muted transition-colors hover:bg-surface-muted hover:text-foreground"
          >
            <Keyboard className="h-[18px] w-[18px]" aria-hidden="true" />
            {t("shell.shortcuts")}
            <kbd className="ml-auto rounded-md border border-border-subtle bg-surface px-1.5 py-0.5 text-[10px] font-medium">?</kbd>
          </button>
          <button
            onClick={handleLogout}
            className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium text-foreground-muted transition-colors hover:bg-surface-muted hover:text-foreground"
          >
            <LogOut className="h-[18px] w-[18px]" aria-hidden="true" />
            {t("shell.logout")}
          </button>
          <div className="mt-3 flex items-center gap-1.5 px-3 text-[11px] text-foreground-muted">
            {isOnline ? (
              <Cloud className="h-3.5 w-3.5 text-success" aria-hidden="true" />
            ) : (
              <CloudOff className="h-3.5 w-3.5 text-warning" aria-hidden="true" />
            )}
            {isOnline ? t("shell.synced") : t("shell.unreachable")}
          </div>
          <BrandFooter className="mt-2" />
        </div>
      </aside>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {/* Utility top bar (desktop) */}
        <header className="sticky top-0 z-30 hidden shrink-0 items-center gap-4 border-b border-border-subtle bg-surface/80 px-6 py-3 backdrop-blur-md lg:flex">
          <Link
            href={isAdmin(me) ? "/settings" : "#"}
            aria-label={t("nav.settings")}
            className={clsx(
              "flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm font-medium text-foreground transition-colors",
              isAdmin(me) && "hover:bg-surface-muted"
            )}
          >
            <Settings className="h-4 w-4 text-foreground-muted" aria-hidden="true" />
            {isAdmin(me) && <ChevronDown className="h-3.5 w-3.5 text-foreground-muted" aria-hidden="true" />}
          </Link>

          <button
            type="button"
            onClick={() => setSearchOpen(true)}
            aria-keyshortcuts="Control+K"
            className="flex flex-1 max-w-md items-center gap-2 rounded-lg border border-border-subtle bg-surface-muted/60 px-3 py-2 text-sm text-foreground-muted transition-colors hover:border-border hover:text-foreground"
          >
            <Search className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="flex-1 text-left">{t("shell.searchPlaceholder")}</span>
            <kbd className="rounded-md border border-border-subtle bg-surface px-1.5 py-0.5 text-[10px] font-medium">⌘K</kbd>
          </button>

          <div className="ml-auto flex items-center gap-2">
            <span className="tabular hidden items-center gap-1.5 rounded-lg border border-border-subtle px-3 py-1.5 text-xs font-medium text-foreground-muted xl:flex">
              <CalendarRange className="h-3.5 w-3.5" aria-hidden="true" />
              {new Date().toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })}
            </span>

            <Link
              href="/inventory"
              aria-label={t("shell.lowStockAlerts", { count: lowStock?.products.length ?? 0 })}
              className="relative flex h-9 w-9 items-center justify-center rounded-lg text-foreground-muted transition-colors hover:bg-surface-muted hover:text-foreground"
            >
              <Bell className="h-[18px] w-[18px]" aria-hidden="true" />
              {!!lowStock?.products.length && (
                <span className="absolute right-2 top-2 h-1.5 w-1.5 rounded-full bg-brand shadow-[0_0_6px_var(--brand-glow)]" />
              )}
            </Link>

            <button
              type="button"
              onClick={() => setHelpOpen(true)}
              aria-label={t("shell.shortcuts")}
              aria-keyshortcuts="?"
              title={t("shell.shortcuts")}
              className="flex h-9 w-9 items-center justify-center rounded-lg text-foreground-muted transition-colors hover:bg-surface-muted hover:text-foreground"
            >
              <Keyboard className="h-[18px] w-[18px]" aria-hidden="true" />
            </button>
            {backendStatus}
            <EasyModeToggle />
          <LanguageToggle />
            <ThemeToggle />

            <div className="relative" ref={userMenuRef}>
              <button
                type="button"
                ref={userMenuTriggerRef}
                onKeyDown={userMenuTriggerKeyDown}
                onClick={() => setUserMenuOpen((v) => !v)}
                aria-label={t("shell.accountMenu")}
                aria-haspopup="menu"
                aria-expanded={userMenuOpen}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-brand-soft text-sm font-semibold text-brand transition-transform hover:scale-105"
              >
                {me?.name?.trim()?.[0]?.toUpperCase() || "?"}
              </button>
              {userMenuOpen && (
                <div ref={userMenuRef2} onKeyDown={userMenuKeyDown} role="menu" aria-label={t("shell.accountMenu")} className="glass-panel absolute right-0 top-11 z-10 w-48 overflow-hidden rounded-xl bg-surface-elevated shadow-2xl">
                  <div className="border-b border-border-subtle px-3.5 py-3">
                    <p className="truncate text-sm font-medium text-foreground">{me?.name}</p>
                    <p className="text-xs capitalize text-foreground-muted">{roleLabel(t, me?.role ?? "")}</p>
                  </div>
                  {isAdmin(me) && (
                    <Link
                      href="/settings"
                      role="menuitem"
                      tabIndex={-1}
                      onClick={() => setUserMenuOpen(false)}
                      className="flex items-center gap-2.5 px-3.5 py-2.5 text-sm text-foreground transition-colors hover:bg-surface-muted"
                    >
                      <Settings className="h-4 w-4 text-foreground-muted" aria-hidden="true" />
                      {t("nav.settings")}
                    </Link>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    tabIndex={-1}
                    onClick={handleLogout}
                    className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-sm text-foreground transition-colors hover:bg-surface-muted"
                  >
                    <LogOut className="h-4 w-4 text-foreground-muted" aria-hidden="true" />
                    {t("shell.logout")}
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        <UpdateBanner isAdmin={isAdmin(me)} />

        <main id="main-content" tabIndex={-1} className="mx-auto min-h-0 w-full max-w-[1440px] flex-1 touch-pan-y overflow-y-auto bg-background p-4 pb-24 outline-none sm:p-6 sm:pb-24 lg:p-8">{children}</main>

        {/* Compact bottom navigation on phones/tablets — 44px+ touch targets. */}
        <nav ref={bottomNavRef} onKeyDown={bottomNavKeyDown} aria-label={t("shell.primaryNav")} className="fixed inset-x-0 bottom-0 z-30 flex border-t border-border bg-surface/95 pb-[env(safe-area-inset-bottom)] lg:hidden">
          {primaryItems.map((item) => {
            const Icon = item.icon;
            const active = pathname.startsWith(item.href);
            return (
              <Link key={item.href} href={item.href} aria-current={active ? "page" : undefined} className={clsx("flex min-h-[56px] flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-medium", active ? "text-brand" : "text-foreground-muted")}>
                <Icon className="h-5 w-5" aria-hidden="true" />
                {item.shortKey ? t(item.shortKey) : tx(t, item.labelKey, item.fallbackLabel ?? item.labelKey)}
              </Link>
            );
          })}
          <button type="button" aria-expanded={navOpen} aria-controls="app-sidebar" onClick={() => setNavOpen(true)} className="flex min-h-[56px] flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-foreground-muted">
            <MoreHorizontal className="h-5 w-5" aria-hidden="true" />
            {t("nav.more")}
          </button>
        </nav>
      </div>

      {searchOpen && <GlobalSearch onClose={() => setSearchOpen(false)} sym={sym} />}
      {helpOpen && <ShortcutHelp onClose={() => setHelpOpen(false)} />}
    </div>
  );
}
