"use client";

import { useState } from "react";
import { Card } from "@/components/ui/Card";
import { Field } from "@/components/ui/Field";
import { Toggle } from "@/components/ui/Toggle";
import { Button } from "@/components/ui/Button";
import { useTranslation } from "@/components/I18nProvider";
import type { ShopSettings } from "@/lib/types";
import { adToBs, fiscalYearOf, formatBs, isValidNepalPan } from "@/lib/nepalBilling";
import { useSaver } from "./useSaver";

// Settings > Nepal Billing / PAN. PAN lives in the existing panNumber
// column; shop name/address/phone are read from Company settings (single
// source, shown here read-only). Saving goes through useSaver, which is
// admin + password-confirm, same as Payments/Backend.
export function NepalBillingTab({ settings }: { settings: ShopSettings }) {
  const save = useSaver();
  const { t } = useTranslation();
  const [pan, setPan] = useState(settings.panNumber ?? "");
  const [vatRegistered, setVatRegistered] = useState(Boolean(settings.vatRegistered));
  const [billPrefix, setBillPrefix] = useState(settings.billPrefix ?? "");
  const [billStart, setBillStart] = useState(
    settings.billStartNumber ? String(settings.billStartNumber) : ""
  );
  const [showBsDate, setShowBsDate] = useState(settings.showBsDate !== false);
  const [savedPan, setSavedPan] = useState<string | null>(null);

  const fy = fiscalYearOf(new Date());
  const todayBs = formatBs(adToBs(new Date()));
  const panOk = isValidNepalPan(pan);
  const startNum = billStart.trim() ? Number(billStart) : null;
  const previewSeq = startNum && startNum > 0 ? startNum : 1;
  const preview = `${billPrefix.trim() ? `${billPrefix.trim().toUpperCase()}-` : ""}${fy?.label ?? ""}-${String(previewSeq).padStart(4, "0")}`;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const saved = await save({
      panNumber: pan.trim(),
      vatRegistered,
      billPrefix: billPrefix.trim().toUpperCase(),
      billStartNumber: startNum && startNum > 0 ? Math.floor(startNum) : null,
      billStartFiscalYear: fy?.label ?? "",
      showBsDate,
    });
    // Confirm with the stored value so "did my PAN save?" is never a guess.
    if (saved && pan.trim()) setSavedPan((saved as ShopSettings).panNumber ?? pan.trim());
  }

  return (
    <div className="flex max-w-2xl flex-col gap-6">
      <Card className="p-6">
        <h2 className="mb-1 text-base font-semibold text-foreground">{t("settings.nepalBilling.title")}</h2>
        <p className="mb-4 text-sm text-foreground-muted">{t("settings.nepalBilling.intro")}</p>
        <form className="flex flex-col gap-4" onSubmit={submit}>
          <div>
            <Field
              label={t("settings.nepalBilling.pan")}
              value={pan}
              inputMode="numeric"
              maxLength={9}
              placeholder="123456789"
              onChange={(e) => setPan(e.target.value.replace(/\D/g, "").slice(0, 9))}
            />
            <p className="mt-1 text-xs text-foreground-muted">{t("settings.nepalBilling.panHint")}</p>
            {!pan.trim() && (
              <p role="alert" className="mt-2 rounded-lg bg-warning/10 px-3 py-2 text-sm font-medium text-foreground">
                {t("settings.nepalBilling.panNotSet")}
              </p>
            )}
            <div className="mt-3 rounded-lg border border-border p-3 text-sm">
              <p className="font-semibold">Setup checklist</p>
              <ul className="mt-1 list-disc pl-5 text-foreground-muted">
                <li>{panOk ? "✓" : "○"} 9-digit PAN saved above</li>
                <li>○ Shop name, address and phone saved in Company settings</li>
                <li>○ Print one real bill and check PAN shows on the receipt</li>
                <li>○ PAN/VAT here is format only — not IRD-approved, CBMS not connected</li>
              </ul>
            </div>
            {pan && (
              <p className={`mt-1 text-xs ${panOk ? "text-success" : "text-warning"}`}>
                {panOk ? t("settings.nepalBilling.panValid") : t("settings.nepalBilling.panInvalid")}
              </p>
            )}
          </div>

          <Toggle
            label={t("settings.nepalBilling.vatRegistered")}
            description={t("settings.nepalBilling.vatRegisteredDesc")}
            checked={vatRegistered}
            onChange={setVatRegistered}
          />
          {vatRegistered && (
            <p className="text-sm text-foreground-muted">
              {t("settings.nepalBilling.vatNumber")}: <span className="font-mono font-semibold text-foreground">{pan || "—"}</span>
            </p>
          )}

          <div className="rounded-lg bg-surface-muted px-3 py-2 text-sm">
            <p><span className="text-foreground-muted">{t("settings.nepalBilling.shopName")}:</span> <strong>{settings.shopName}</strong></p>
            <p><span className="text-foreground-muted">{t("settings.nepalBilling.shopAddress")}:</span> {[settings.address1, settings.address2, settings.city, settings.state].filter(Boolean).join(", ")}</p>
            <p><span className="text-foreground-muted">{t("settings.nepalBilling.shopPhone")}:</span> {settings.phone || "—"}</p>
            <p className="mt-1 text-xs text-foreground-muted">{t("settings.nepalBilling.shopFieldsNote")}</p>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <Field
                label={t("settings.nepalBilling.billPrefix")}
                value={billPrefix}
                maxLength={12}
                placeholder="NFS"
                onChange={(e) => setBillPrefix(e.target.value.replace(/[^A-Za-z0-9]/g, "").toUpperCase())}
              />
              <p className="mt-1 text-xs text-foreground-muted">{t("settings.nepalBilling.billPrefixHint")}</p>
            </div>
            <div>
              <Field
                label={t("settings.nepalBilling.billStart")}
                type="number"
                min={1}
                value={billStart}
                onChange={(e) => setBillStart(e.target.value)}
              />
              <p className="mt-1 text-xs text-foreground-muted">{t("settings.nepalBilling.billStartHint")}</p>
            </div>
          </div>

          <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
            <span><span className="text-foreground-muted">{t("settings.nepalBilling.fiscalYear")}:</span> <strong>{fy?.label}</strong></span>
            <span><span className="text-foreground-muted">{t("settings.nepalBilling.todayBs")}:</span> <strong>{todayBs} BS</strong></span>
            <span><span className="text-foreground-muted">{t("settings.nepalBilling.preview")}:</span> <strong className="font-mono">{preview}</strong></span>
          </div>

          <Toggle
            label={t("settings.nepalBilling.showBsDate")}
            description={t("settings.nepalBilling.showBsDateDesc")}
            checked={showBsDate}
            onChange={setShowBsDate}
          />

          <p role="note" className="rounded-lg bg-warning/10 px-3 py-2 text-xs leading-relaxed text-foreground">
            {t("settings.nepalBilling.irdNote")}
          </p>

          <div className="flex items-center gap-3">
            <Button type="submit" disabled={(vatRegistered || pan.trim().length > 0) && !panOk}>{t("settings.nepalBilling.save")}</Button>
            <span className="text-xs text-foreground-muted">{t("settings.nepalBilling.savedNote")}</span>
            {pan.trim() && !panOk && (
              <span role="alert" className="text-xs font-medium text-warning">{t("settings.nepalBilling.panInvalidSave")}</span>
            )}
            {savedPan && (
              <span role="status" className="text-xs font-medium text-success">{t("settings.nepalBilling.panSaved", { pan: savedPan })}</span>
            )}
          </div>
        </form>
      </Card>
    </div>
  );
}
