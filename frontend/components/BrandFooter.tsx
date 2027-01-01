"use client";

import { useTranslation } from "@/components/I18nProvider";

// NFS-POS branding with upstream attribution: NFS-POS is built on the
// open-source NodeDR POS by Raktim Ranjit (AGPL-3.0). The credit link must
// stay — it is part of the licence attribution, not marketing.
export function BrandFooter({ className }: { className?: string }) {
  const { t } = useTranslation();
  return (
    <p className={`text-center text-[11px] leading-tight text-foreground/60 ${className ?? ""}`}>
      NFS-POS · {t("brand.developedBy")}{" "}
      <a
        href="https://github.com/Raktim94/nodedr-pos"
        target="_blank"
        rel="noopener noreferrer"
        className="font-medium text-foreground/80 hover:text-brand hover:underline"
      >
        NodeDR POS (Raktim Ranjit)
      </a>{" "}
      · AGPL-3.0
    </p>
  );
}
