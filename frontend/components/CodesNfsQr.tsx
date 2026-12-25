"use client";

import { useState } from "react";
import { QrCode, RefreshCw } from "lucide-react";
import { useTranslation } from "@/components/I18nProvider";
import { BarcodeCanvas } from "@/components/BarcodeCanvas";
import { Card } from "@/components/ui/Card";
import { api } from "@/lib/api";

// Admin-only dynamic NFS QR, on the Codes page (moved out of the sidebar
// at the owner's request). Every generation reserves a fresh,
// never-before-issued NFS-00x code (POST /api/codes/reserve); the code is
// consumed by the next product created with it (ProductModal's
// reserved-code picker), so a pre-printed label matches the product.
// The Codes page renders this only for admins; the API enforces it too.
export function CodesNfsQr() {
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
    <Card className="border-brand/30 bg-brand/5 p-5">
      <div className="flex flex-wrap items-start gap-5">
        <div className="min-w-56 flex-1">
          <p className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
            <QrCode className="h-4 w-4 text-brand" aria-hidden="true" />
            {t("codesQr.title")}
            {code && <span className="ml-2 font-mono text-base font-bold">{code}</span>}
          </p>
          <p className="mt-2 text-xs leading-snug text-foreground-muted">{t("codesQr.hint")}</p>
          {failed && <p className="mt-1 text-xs text-danger">{t("codesQr.failed")}</p>}
          <button
            type="button"
            onClick={generate}
            disabled={busy}
            className="mt-3 flex items-center justify-center gap-1.5 rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-brand-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${busy ? "animate-spin" : ""}`} aria-hidden="true" />
            {t("codesQr.generate")}
          </button>
        </div>
        {code && (
          <div className="flex justify-center rounded-lg bg-white p-3">
            <BarcodeCanvas value={code} format="QR" id="codes-nfs-qr" className="h-36 w-36" />
          </div>
        )}
      </div>
    </Card>
  );
}
