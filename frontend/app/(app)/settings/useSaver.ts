"use client";

import { useToast } from "@/components/Toast";
import { usePasswordConfirm } from "@/components/PasswordConfirm";
import { useTranslation } from "@/components/I18nProvider";
import { useUpdateSettings } from "@/hooks/useShopSettings";
import { describeApiError } from "@/lib/api";
import type { ShopSettings } from "@/lib/types";

// Saves settings through the 1-hour unlock: inside the hour no password
// prompt; after it, one password dialog, then the save retries. A failed
// or cancelled save now says so — silently not saving is how a typed PAN
// never reached the receipt (owner report 2026-12-29).
export function useSaver() {
  const update = useUpdateSettings();
  const { show } = useToast();
  const { t } = useTranslation();
  const { withSettingsUnlock } = usePasswordConfirm();
  return async (patch: Partial<ShopSettings>) => {
    try {
      const result = await withSettingsUnlock(t("settings.saver.passwordPrompt"), (confirmPassword) =>
        update.mutateAsync({ ...patch, confirmPassword })
      );
      if (result) show(t("settings.saver.saved"), "success");
      return result;
    } catch (err) {
      show(describeApiError(err, t("passwordConfirm.error")), "error");
      return undefined;
    }
  };
}
