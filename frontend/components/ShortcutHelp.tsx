"use client";

import { Modal } from "@/components/ui/Modal";
import { useTranslation } from "@/components/I18nProvider";
import type { TranslationKey } from "@/lib/i18n";

// Opened with "?" (when not typing) or the keyboard button in the shell.
// Lists only shortcuts that actually exist — keep in sync with
// lib/keyboard.ts (global), hooks/useKeyboard.ts (lists/forms) and the POS
// page (search/cart/payment zones).
const GROUPS: { titleKey: TranslationKey; rows: [string, TranslationKey][] }[] = [
  {
    titleKey: "shortcuts.global",
    rows: [
      ["Ctrl/⌘ + K", "shortcuts.search"],
      ["?", "shortcuts.help"],
      ["Alt + 1–9", "shortcuts.nav"],
      ["Esc", "shortcuts.close"],
      ["Tab / Shift + Tab", "shortcuts.tab"],
    ],
  },
  {
    titleKey: "shortcuts.lists",
    rows: [
      ["↑ ↓ ← → · Home · End", "shortcuts.arrows"],
      ["Enter", "shortcuts.openRow"],
      ["Space", "shortcuts.toggleRow"],
      ["A–Z", "shortcuts.typeahead"],
    ],
  },
  {
    titleKey: "shortcuts.forms",
    rows: [
      ["Enter", "shortcuts.formEnter"],
      ["Shift + Enter", "shortcuts.formTextarea"],
      ["↑ ↓ · Enter · Esc", "shortcuts.dropdown"],
    ],
  },
  {
    titleKey: "shortcuts.pos",
    rows: [
      ["↑ ↓ · Enter", "shortcuts.posSearch"],
      ["↑ ↓ · + − · Delete", "shortcuts.posCart"],
      ["F2 · F3 · F4 · F5 · F6 · F7", "shortcuts.posPay"],
      ["Enter · Backspace", "shortcuts.posReview"],
    ],
  },
];

export function ShortcutHelp({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  return (
    <Modal title={t("shortcuts.title")} onClose={onClose} size="lg">
      <div className="grid gap-6 sm:grid-cols-2">
        {GROUPS.map((group) => (
          <section key={group.titleKey} aria-label={t(group.titleKey)}>
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-foreground-muted">
              {t(group.titleKey)}
            </h3>
            <dl className="flex flex-col gap-1.5">
              {group.rows.map(([keys, labelKey]) => (
                <div key={labelKey} className="flex items-center justify-between gap-4 text-sm">
                  <dd className="text-foreground/80">{t(labelKey)}</dd>
                  <dt className="shrink-0">
                    <kbd className="rounded-md border border-border bg-surface-muted px-1.5 py-0.5 font-mono text-[11px] font-medium text-foreground">
                      {keys}
                    </kbd>
                  </dt>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Modal>
  );
}
