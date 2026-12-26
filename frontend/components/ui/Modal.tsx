"use client";

import { X } from "lucide-react";
import { clsx } from "clsx";
import { useTranslation } from "@/components/I18nProvider";
import { useFocusTrap } from "@/hooks/useKeyboard";

// Shared overlay for dialogs and right-hand drawers: dimmed backdrop, focus
// moves in and is trapped, Escape closes, focus returns to whatever opened
// it (see useFocusTrap — traps stack for nested dialogs, and the trap does
// not re-run when an inline onClose changes identity). `variant="drawer"`
// slides 24px in from the right (full width on phones).
export function Modal({
  title,
  onClose,
  children,
  variant = "dialog",
  size = "md",
  closeOnBackdrop = true,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  variant?: "dialog" | "drawer";
  size?: "sm" | "md" | "lg";
  closeOnBackdrop?: boolean;
}) {
  const { t } = useTranslation();
  const panelRef = useFocusTrap<HTMLDivElement>(onClose);

  const drawer = variant === "drawer";
  return (
    <div
      className={clsx("backdrop-in fixed inset-0 z-50 bg-[rgb(8_28_18/0.32)]", drawer ? "flex justify-end" : "flex items-center justify-center p-4")}
      onMouseDown={(e) => {
        if (closeOnBackdrop && e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={clsx(
          "flex max-h-full flex-col overflow-hidden bg-surface text-foreground outline-none",
          drawer
            ? "drawer-in h-full w-full border-l border-border shadow-[var(--shadow-float)] sm:max-w-md"
            : clsx("dialog-in w-full rounded-2xl border border-border shadow-[var(--shadow-float)]", size === "sm" ? "max-w-sm" : size === "lg" ? "max-w-3xl" : "max-w-lg")
        )}
      >
        <div className="flex items-center justify-between gap-3 border-b border-border-subtle px-5 py-4">
          <h2 className="text-base font-semibold tracking-tight">{title}</h2>
          <button type="button" data-dialog-close aria-label={t("common.close")} onClick={onClose} className="flex h-9 w-9 items-center justify-center rounded-lg text-foreground-muted hover:bg-surface-muted hover:text-foreground">
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-5">{children}</div>
      </div>
    </div>
  );
}
