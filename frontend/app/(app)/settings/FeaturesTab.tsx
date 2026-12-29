"use client";

import { useState } from "react";
import { ShieldCheck, SlidersHorizontal } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Toggle } from "@/components/ui/Toggle";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { useToast } from "@/components/Toast";
import { usePasswordConfirm } from "@/components/PasswordConfirm";
import { useUpdateSettings } from "@/hooks/useShopSettings";
import { describeApiError } from "@/lib/api";
import type { ShopSettings } from "@/lib/types";
import { useTranslation } from "@/components/I18nProvider";
import {
  advancedEnabled,
  exchangeValidityDaysOf,
  tx,
  type SettingsPatchPhaseA,
} from "@/lib/advanced";
import { useSaver } from "./useSaver";

// Optional features: off by default so a shop only sees what it uses.
// Phase A adds the Advanced-features switch (hides upstream-heritage
// sections) and the exchange-validity window, both persisted through the
// settings API like every other setting here (admin + password confirm).
export function FeaturesTab({ settings }: { settings: ShopSettings }) {
  const save = useSaver();
  const update = useUpdateSettings();
  const { withPasswordConfirm } = usePasswordConfirm();
  const { show } = useToast();
  const { t } = useTranslation();
  const [serial, setSerial] = useState(settings.serialTracking);
  const [advanced, setAdvanced] = useState(advancedEnabled(settings));
  const [advancedBusy, setAdvancedBusy] = useState(false);
  const [exchangeDays, setExchangeDays] = useState(String(exchangeValidityDaysOf(settings)));
  const [exchangeBusy, setExchangeBusy] = useState(false);

  // Settings PUT is password-confirmed (see useSaver); this variant reports
  // success/failure so the Advanced switch can roll back its optimistic UI.
  async function savePatch(patch: SettingsPatchPhaseA): Promise<boolean> {
    try {
      const result = await withPasswordConfirm(
        t("settings.saver.passwordPrompt"),
        (confirmPassword) =>
          update.mutateAsync({
            ...(patch as Partial<ShopSettings>),
            confirmPassword,
          })
      );
      if (!result) return false;
      show(t("settings.saver.saved"), "success");
      return true;
    } catch (err) {
      show(describeApiError(err, t("settings.errors.couldNotLoad")), "error");
      return false;
    }
  }

  async function toggleAdvanced(next: boolean) {
    if (advancedBusy) return;
    setAdvanced(next); // optimistic
    setAdvancedBusy(true);
    const ok = await savePatch({ advancedFeaturesEnabled: next });
    if (!ok) setAdvanced(!next); // rollback on cancel/error
    setAdvancedBusy(false);
  }

  async function saveExchangeDays() {
    const days = Number(exchangeDays);
    if (!Number.isInteger(days) || days < 0 || days > 3650) {
      show(
        tx(t, "settings.exchange.invalid", "Enter whole days: 0 for no limit, or 1 or more."),
        "error"
      );
      return;
    }
    setExchangeBusy(true);
    await savePatch({ exchangeValidityDays: days });
    setExchangeBusy(false);
  }

  return (
    <div className="flex max-w-2xl flex-col gap-6">
      <Card className="flex flex-col gap-5 p-6">
        <div className="flex items-start gap-3">
          <SlidersHorizontal className="mt-0.5 h-5 w-5 shrink-0 text-brand" aria-hidden="true" />
          <div>
            <h2 className="text-base font-semibold">
              {tx(t, "settings.advanced.title", "Advanced features")}
            </h2>
            <p className="mt-1 text-sm text-foreground-muted">
              {tx(
                t,
                "settings.advanced.desc",
                "Off keeps the shop simple: online stores, integrations and API keys, reference data, e-mail reports, VERI*FACTU, Spanish language and the card-terminal widget stay hidden. Turn it on to bring them all back. Nothing is deleted."
              )}
            </p>
          </div>
        </div>
        <div aria-busy={advancedBusy}>
          <Toggle
            label={tx(t, "settings.advanced.toggleLabel", "Show advanced features")}
            description={
              advanced
                ? tx(t, "settings.advanced.descOn", "Advanced sections are visible in Settings.")
                : tx(t, "settings.advanced.descOff", "Advanced sections are hidden. Daily shop work is unchanged.")
            }
            checked={advanced}
            onChange={toggleAdvanced}
          />
        </div>
      </Card>

      <Card className="flex flex-col gap-4 p-6">
        <div>
          <h2 className="text-base font-semibold">
            {tx(t, "settings.exchange.title", "Exchange validity")}
          </h2>
          <p className="mt-1 text-sm text-foreground-muted">
            {tx(
              t,
              "settings.exchange.desc",
              "How many days after buying a customer can exchange an item. 0 means no limit. Example: 7 means exchange within 7 days only."
            )}
          </p>
        </div>
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            saveExchangeDays();
          }}
        >
          <div className="w-44">
            <Field
              label={tx(t, "settings.exchange.daysLabel", "Exchange within (days)")}
              type="number"
              min={0}
              max={3650}
              step={1}
              inputMode="numeric"
              value={exchangeDays}
              onChange={(e) => setExchangeDays(e.target.value)}
            />
          </div>
          <Button
            type="submit"
            disabled={
              exchangeBusy ||
              exchangeDays.trim() === String(exchangeValidityDaysOf(settings))
            }
          >
            {tx(t, "settings.exchange.save", "Save exchange days")}
          </Button>
        </form>
        <p className="text-xs text-foreground-muted" role="status">
          {exchangeValidityDaysOf(settings) === 0
            ? tx(t, "settings.exchange.currentUnlimited", "Now: exchange any time (no limit).")
            : tx(
                t,
                "settings.exchange.currentDays",
                "Now: exchange within {days} days.",
                { days: exchangeValidityDaysOf(settings) }
              )}
        </p>
      </Card>

      <Card className="flex flex-col gap-5 p-6">
        <div className="flex items-start gap-3">
          <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-brand" aria-hidden="true" />
          <div>
            <h2 className="text-base font-semibold">{t("settings.features.title")}</h2>
            <p className="mt-1 text-sm text-foreground-muted">{t("settings.features.desc1a")}<b>{t("settings.features.desc1b")}</b>{t("settings.features.desc1c")}<b>{t("settings.features.desc1d")}</b>{t("settings.features.desc1e")}</p>
            <p className="mt-2 text-sm text-foreground-muted">{t("settings.features.desc2")}</p>
          </div>
        </div>
        <Toggle label={t("settings.features.toggleLabel")} description={serial ? t("settings.features.descOn") : t("settings.features.descOff")} checked={serial} onChange={setSerial} />
        <div>
          <Button onClick={() => save({ serialTracking: serial })} disabled={serial === settings.serialTracking}>
            {t("settings.features.save")}
          </Button>
        </div>
      </Card>
    </div>
  );
}
