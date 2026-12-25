"use client";

import { useState } from "react";
import { QrCode, RefreshCw } from "lucide-react";
import { useTranslation } from "@/components/I18nProvider";
import { BarcodeCanvas } from "@/components/BarcodeCanvas";
import { api } from "@/lib/api";

// Admin-only dynamic NFS QR in the sidebar. Every generation reserves a
// fresh, never-before-issued NFS-00x code (POST /api/codes/reserve); the
// code is consumed by the next product created with it (ProductModal's
// reserved-code picker), so a pre-printed label matches the product.
// Rendered only for admins by AppShell; the API enforces admin-only too.
export function SidebarNfsQr() {
  const { t } = useTranslation();
  const [code, setCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function generate() {
    setBusy(true);
    setFailed(false);
    try {
      const res = await api.post<{ nfsCode: string }>("/codes/reserve", {});
      setCode(res.nfsCode);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-3 mb-2 rounded-xl border border-brand/30 bg-brand/5 p-3">
      <p className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
        <QrCode className="h-3.5 w-3.5 text-brand" aria-hidden="true" />
        {t("sidebarQr.title")}
        {code && <span className="ml-auto font-mono text-sm font-bold">{code}</span>}
      </p>
      {code && (
        <div className="mt-2 flex justify-center rounded-lg bg-white p-2">
          <BarcodeCanvas value={code} format="QR" id="sidebar-nfs-qr" className="h-28 w-28" />
        </div>
      )}
      <p className="mt-2 text-[11px] leading-snug text-foreground-muted">{t("sidebarQr.hint")}</p>
      {failed && <p className="mt-1 text-[11px] text-danger">{t("sidebarQr.failed")}</p>}
      <button
        type="button"
        onClick={generate}
        disabled={busy}
        className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg bg-brand px-3 py-2 text-xs font-semibold text-brand-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
      >
        <RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} aria-hidden="true" />
        {t("sidebarQr.generate")}
      </button>
    </div>
  );
}
