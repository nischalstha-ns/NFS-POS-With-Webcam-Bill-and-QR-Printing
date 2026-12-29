"use client";

import { useState } from "react";
import { Download, Printer, Usb } from "lucide-react";
import { Button, buttonClasses } from "@/components/ui/Button";
import { useToast } from "@/components/Toast";
import { useTranslation } from "@/components/I18nProvider";
import { openReceiptPrint } from "@/lib/print";
import { api, ApiError } from "@/lib/api";

// Two printing paths, deliberately kept side by side rather than one
// replacing the other:
//   - Print / Download PDF go through the browser's own print dialog or a
//     generated PDF file — no USB device, no driver bundled with the app,
//     works with whatever printer the OS/CUPS has configured.
//   - Print via USB sends raw ESC/POS bytes straight to a USB thermal
//     printer (see backend/src/lib/escposUsb.js) — no print dialog, no
//     "Save as PDF" detour, just the receipt cutting off the roll. Requires
//     the backend's USB device passthrough (see docker-compose.yml).
export function ReceiptActions({ invoiceId, className, copy = false }: { invoiceId: number; className?: string; copy?: boolean }) {
  const { show } = useToast();
  const { t } = useTranslation();
  const [printingUsb, setPrintingUsb] = useState(false);

  async function printViaUsb() {
    setPrintingUsb(true);
    try {
      await api.post(`/print/${invoiceId}/usb`, { copy });
      show(t("receipt.sentUsb"), "success");
    } catch (err) {
      show(
        err instanceof ApiError
          ? err.message
          : t("receipt.usbFailed"),
        "error"
      );
    } finally {
      setPrintingUsb(false);
    }
  }

  return (
    <div className={`flex flex-wrap gap-2 ${className || ""}`}>
      <Button type="button" variant="secondary" onClick={() => openReceiptPrint(invoiceId, copy)}>
        <Printer className="h-4 w-4" aria-hidden="true" />
        {t("receipt.print")}
      </Button>
      <a href={`/api/print/${invoiceId}/pdf${copy ? "?copy=1" : ""}`} download className={buttonClasses("secondary")}>
        <Download className="h-4 w-4" aria-hidden="true" />
        {t("receipt.downloadPdf")}
      </a>
      <Button type="button" variant="secondary" onClick={printViaUsb} disabled={printingUsb}>
        <Usb className="h-4 w-4" aria-hidden="true" />
        {printingUsb ? t("receipt.printing") : t("receipt.printUsb")}
      </Button>
    </div>
  );
}
