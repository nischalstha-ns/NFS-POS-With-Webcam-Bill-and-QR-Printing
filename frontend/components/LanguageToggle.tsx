"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Globe } from "lucide-react";
import { clsx } from "clsx";
import { LANGUAGE_OPTIONS } from "@/lib/i18n";
import { useTranslation } from "@/components/I18nProvider";
import { useMenuKeyboard } from "@/hooks/useKeyboard";
import { useShopSettings } from "@/hooks/useShopSettings";
import { advancedEnabled, visibleLanguageOptions } from "@/lib/advanced";

export function LanguageToggle({ className }: { className?: string }) {
  const { language, setLanguage, t } = useTranslation();
  // Phase A: Spanish is upstream heritage — the locale file stays, but the
  // picker only offers it while Advanced features are ON.
  const { data: shop } = useShopSettings();
  const options = visibleLanguageOptions(LANGUAGE_OPTIONS, advancedEnabled(shop));
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const { triggerRef: menuTriggerRef, menuRef, menuOnKeyDown, triggerOnKeyDown } = useMenuKeyboard({ open, setOpen });

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        ref={menuTriggerRef}
        onKeyDown={triggerOnKeyDown}
        onClick={() => setOpen((v) => !v)}
        aria-label={t("language.change")}
        aria-haspopup="menu"
        aria-expanded={open}
        title={t("language.change")}
        className={clsx(
          "flex h-9 items-center gap-1.5 rounded-lg px-2 text-foreground-muted transition-colors hover:bg-surface-muted hover:text-foreground",
          className
        )}
      >
        <Globe className="h-[18px] w-[18px]" aria-hidden="true" />
        <span className="text-[11px] font-semibold uppercase tracking-wide">{language}</span>
      </button>
      {open && (
        <div
          ref={menuRef}
          onKeyDown={menuOnKeyDown}
          role="menu"
          aria-label={t("language.label")}
          className="glass-panel absolute right-0 top-11 z-20 w-44 overflow-hidden rounded-xl bg-surface-elevated py-1 shadow-2xl"
        >
          {options.map((option) => (
            <button
              key={option.code}
              type="button"
              role="menuitemradio"
              tabIndex={-1}
              aria-checked={language === option.code}
              onClick={() => {
                setLanguage(option.code);
                setOpen(false);
                menuTriggerRef.current?.focus();
              }}
              className={clsx(
                "flex w-full items-center justify-between gap-3 px-3.5 py-2 text-left text-sm transition-colors hover:bg-surface-muted",
                language === option.code ? "font-medium text-brand" : "text-foreground"
              )}
            >
              <span className="truncate">{option.native}</span>
              {language === option.code && <Check className="h-4 w-4 shrink-0" aria-hidden="true" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
