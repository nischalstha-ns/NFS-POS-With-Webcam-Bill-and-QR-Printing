"use client";

// Right checkout sidebar (audit 44): sticky full-height panel on desktop
// with a drag/keyboard resize handle and collapse rail; slide-in drawer
// with backdrop, Esc and focus trap below the lg breakpoint. Layout only —
// all checkout state/logic stays in the POS page and is passed as children.

import { useEffect, useRef, type ReactNode } from "react";
import { ChevronDown, PanelRightClose, PanelRightOpen, X } from "lucide-react";
import { clsx } from "clsx";
import { useTranslation } from "@/components/I18nProvider";
import {
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
  isDrawerViewport,
  widthFromDrag,
  widthFromKey,
} from "@/lib/posLayout";

interface CheckoutSidebarProps {
  width: number;
  onWidthChange: (width: number) => void;
  collapsed: boolean;
  onCollapsedChange: (collapsed: boolean) => void;
  drawerOpen: boolean;
  onDrawerClose: () => void;
  /** Compact total shown on the collapsed rail. */
  railTotal: string;
  children: ReactNode;
  footer: ReactNode;
}

export function CheckoutSidebar({
  width,
  onWidthChange,
  collapsed,
  onCollapsedChange,
  drawerOpen,
  onDrawerClose,
  railTotal,
  children,
  footer,
}: CheckoutSidebarProps) {
  const { t } = useTranslation();
  const asideRef = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const dragRef = useRef<{ startX: number; startWidth: number } | null>(null);

  // Drawer behaviour (small screens only): focus in on open, Esc closes,
  // Tab is trapped inside, focus returns to the opener on close.
  useEffect(() => {
    if (!drawerOpen || !isDrawerViewport(window.innerWidth)) return;
    const opener = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        onDrawerClose();
      } else if (e.key === "Tab" && asideRef.current) {
        const focusable = asideRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'
        );
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    }
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      opener?.focus?.();
    };
  }, [drawerOpen, onDrawerClose]);

  const onHandlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    dragRef.current = { startX: e.clientX, startWidth: width };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onHandlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    onWidthChange(widthFromDrag(dragRef.current.startWidth, e.clientX - dragRef.current.startX, window.innerWidth));
  };
  const onHandlePointerUp = () => {
    dragRef.current = null;
  };
  const onHandleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const next = widthFromKey(width, e.key, window.innerWidth);
    if (next !== null) {
      e.preventDefault();
      onWidthChange(next);
    }
  };

  return (
    <>
      {drawerOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/60 backdrop-blur-sm lg:hidden"
          onClick={onDrawerClose}
          aria-hidden="true"
        />
      )}
      <aside
        ref={asideRef}
        aria-label={t("pos.checkoutPanel")}
        data-collapsed={collapsed}
        style={{ "--pos-sidebar-width": `${width}px` } as React.CSSProperties}
        className={clsx(
          // Drawer (below lg): fixed slide-in, single DOM node.
          "fixed inset-y-0 right-0 z-50 flex w-[min(92vw,430px)] flex-col border-l border-border bg-surface shadow-2xl transition-transform duration-300",
          drawerOpen ? "translate-x-0" : "invisible translate-x-full lg:visible",
          // Desktop: sticky column, always in viewport, width from prefs.
          "lg:relative lg:z-auto lg:h-full lg:shrink-0 lg:translate-x-0 lg:shadow-none",
          collapsed ? "lg:w-14" : "lg:w-[min(var(--pos-sidebar-width),34vw)]"
        )}
      >
        {/* Resize handle (desktop, expanded only) */}
        {!collapsed && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label={t("pos.resizePanel")}
            aria-valuemin={SIDEBAR_MIN_WIDTH}
            aria-valuemax={SIDEBAR_MAX_WIDTH}
            aria-valuenow={width}
            tabIndex={0}
            onPointerDown={onHandlePointerDown}
            onPointerMove={onHandlePointerMove}
            onPointerUp={onHandlePointerUp}
            onKeyDown={onHandleKeyDown}
            className="absolute inset-y-0 left-0 z-10 hidden w-2 -translate-x-1/2 cursor-col-resize touch-none items-center justify-center lg:flex"
          >
            <span className="h-16 w-1 rounded-full bg-border transition-colors hover:bg-brand" aria-hidden="true" />
          </div>
        )}

        {/* Panel header */}
        <div className="flex shrink-0 items-center gap-2 border-b border-border-subtle px-4 py-3">
          <h2 className={clsx("flex-1 truncate text-sm font-semibold uppercase tracking-wide text-foreground", collapsed && "lg:hidden")}>
            {t("pos.checkoutPanel")}
          </h2>
          <button
            type="button"
            onClick={() => onCollapsedChange(!collapsed)}
            aria-expanded={!collapsed}
            aria-label={collapsed ? t("pos.expandPanel") : t("pos.collapsePanel")}
            title={collapsed ? t("pos.expandPanel") : t("pos.collapsePanel")}
            className="hidden h-8 w-8 items-center justify-center rounded-lg text-foreground-muted transition-colors hover:bg-surface-muted hover:text-foreground lg:flex"
          >
            {collapsed ? <PanelRightOpen className="h-4 w-4" aria-hidden="true" /> : <PanelRightClose className="h-4 w-4" aria-hidden="true" />}
          </button>
          <button
            type="button"
            ref={closeRef}
            onClick={onDrawerClose}
            aria-label={t("pos.closeCheckout")}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-foreground-muted transition-colors hover:bg-surface-muted hover:text-foreground lg:hidden"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {collapsed ? (
          <div className="hidden flex-1 flex-col items-center gap-3 px-1 py-4 lg:flex">
            <span className="tabular text-xs font-semibold text-foreground [writing-mode:vertical-rl]">{railTotal}</span>
          </div>
        ) : null}

        {/* Sections scroll internally; footer below never moves. On mobile
            drawer the panel is never collapsed, so content always shows. */}
        <div className={clsx("min-h-0 flex-1 overflow-y-auto overscroll-contain", collapsed && "lg:hidden")}>
          {children}
        </div>
        <div className={clsx("shrink-0 border-t border-border bg-surface", collapsed && "lg:hidden")}>{footer}</div>
      </aside>
    </>
  );
}

interface CheckoutSectionProps {
  id: string;
  title: ReactNode;
  badge?: ReactNode;
  open: boolean;
  onToggle: () => void;
  accent?: boolean;
  children: ReactNode;
}

/** Compact collapsible section with aria-expanded + keyboard-operable header. */
export function CheckoutSection({ id, title, badge, open, onToggle, accent, children }: CheckoutSectionProps) {
  const panelId = `pos-section-${id}`;
  return (
    <section className={clsx("border-b border-border-subtle", accent && "bg-brand/5")}>
      <h3>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={onToggle}
          className="flex w-full items-center gap-2 px-4 py-3 text-left transition-colors hover:bg-surface-muted focus-visible:bg-surface-muted"
        >
          <span className="flex flex-1 items-center gap-2 truncate text-sm font-semibold text-foreground">{title}</span>
          {badge}
          <ChevronDown
            className={clsx("h-4 w-4 shrink-0 text-foreground-muted transition-transform duration-200", open && "rotate-180")}
            aria-hidden="true"
          />
        </button>
      </h3>
      {open && (
        <div id={panelId} role="region" className="flex flex-col gap-3 px-4 pb-4">
          {children}
        </div>
      )}
    </section>
  );
}
