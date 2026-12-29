"use client";

// सजिलो मोड toggle: big, plainly labelled. Easy Mode and language are
// independent: toggling Easy Mode never changes the selected language
// (EN/NE stays exactly as the user chose it in the language toggle).
import { Hand } from "lucide-react";
import { useTranslation } from "@/components/I18nProvider";
import { useToast } from "@/components/Toast";
import { useEasyMode } from "@/hooks/useEasyMode";

export function EasyModeToggle() {
  const { t } = useTranslation();
  const { show } = useToast();
  const { easy, toggle } = useEasyMode();

  return (
    <button
      type="button"
      aria-pressed={easy}
      title={t("easy.toggle")}
      onClick={() => {
        const next = toggle();
        show(next ? t("easy.on") : t("easy.off"), "success");
      }}
      className={`flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${
        easy ? "bg-success/15 text-success" : "text-foreground-muted hover:bg-surface-muted hover:text-foreground"
      }`}
    >
      <Hand className="h-5 w-5" aria-hidden="true" />
      <span>{t("easy.toggle")}</span>
    </button>
  );
}
