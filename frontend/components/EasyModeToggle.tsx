"use client";

// सजिलो मोड toggle: big, plainly labelled. Turning it on also switches the
// language to Nepali (the operator's language); turning it off leaves the
// language as chosen.
import { Hand } from "lucide-react";
import { useTranslation } from "@/components/I18nProvider";
import { useToast } from "@/components/Toast";
import { useEasyMode } from "@/hooks/useEasyMode";

export function EasyModeToggle() {
  const { t, setLanguage } = useTranslation();
  const { show } = useToast();
  const { easy, toggle } = useEasyMode();

  return (
    <button
      type="button"
      aria-pressed={easy}
      title={t("easy.toggle")}
      onClick={() => {
        const next = toggle();
        if (next) setLanguage("ne");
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
