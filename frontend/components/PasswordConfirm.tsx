"use client";

import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { Card } from "@/components/ui/Card";
import { useTranslation } from "@/components/I18nProvider";
import { api, ApiError } from "@/lib/api";
import { useFocusTrap } from "@/hooks/useKeyboard";

interface PendingConfirm {
  actionLabel: string;
  onSubmit: (password: string) => Promise<unknown>;
  resolve: (value: unknown) => void;
}

interface PasswordConfirmContextValue {
  // Opens a "confirm your password" prompt describing `actionLabel` (e.g.
  // "process this refund"). Calls `onSubmit` with the entered password only
  // once the shopkeeper submits; if it throws (wrong password, or any other
  // failure of the underlying action), the error shows inline and the
  // prompt stays open for another try. Resolves with onSubmit's return
  // value on success, or `undefined` if they cancel.
  withPasswordConfirm: <T,>(actionLabel: string, onSubmit: (password: string) => Promise<T>) => Promise<T | undefined>;
  // Settings changes: try the save first — inside the 1-hour unlock grace
  // it just saves, no prompt. Only when the server says the hour is over
  // (401 SETTINGS_UNLOCK_REQUIRED) does the password dialog appear; a
  // correct password unlocks settings for 1 hour and the save retries.
  withSettingsUnlock: <T,>(actionLabel: string, onSubmit: (password: string) => Promise<T>) => Promise<T | undefined>;
}

const PasswordConfirmContext = createContext<PasswordConfirmContextValue | null>(null);

export function PasswordConfirmProvider({ children }: { children: ReactNode }) {
  const [pending, setPending] = useState<PendingConfirm | null>(null);

  const withPasswordConfirm = useCallback(
    <T,>(actionLabel: string, onSubmit: (password: string) => Promise<T>) =>
      new Promise<T | undefined>((resolve) => {
        setPending({ actionLabel, onSubmit, resolve: resolve as (value: unknown) => void });
      }),
    []
  );

  const withSettingsUnlock = useCallback(
    async <T,>(actionLabel: string, onSubmit: (password: string) => Promise<T>): Promise<T | undefined> => {
      try {
        return await onSubmit("");
      } catch (err) {
        const code = err instanceof ApiError ? err.code : undefined;
        if (code !== "SETTINGS_UNLOCK_REQUIRED" && code !== "PASSWORD_CONFIRM_REQUIRED") throw err;
      }
      return withPasswordConfirm(actionLabel, async (password) => {
        await api.post("/settings/unlock", { password });
        return onSubmit("");
      });
    },
    [withPasswordConfirm]
  );

  return (
    <PasswordConfirmContext.Provider value={{ withPasswordConfirm, withSettingsUnlock }}>
      {children}
      {pending && <PasswordConfirmDialog pending={pending} onDone={() => setPending(null)} />}
    </PasswordConfirmContext.Provider>
  );
}

// Separate component so the focus trap mounts with the dialog (the provider
// itself is always mounted). Esc cancels — except while submitting, matching
// the disabled Cancel button — and focus returns to the invoking control.
function PasswordConfirmDialog({ pending, onDone }: { pending: PendingConfirm; onDone: () => void }) {
  const { t } = useTranslation();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  function cancel() {
    if (submitting) return;
    pending.resolve(undefined);
    onDone();
  }
  const panelRef = useFocusTrap<HTMLDivElement>(cancel);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!password) return;
    setSubmitting(true);
    setError(null);
    try {
      const result = await pending.onSubmit(password);
      pending.resolve(result);
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("passwordConfirm.error"));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      ref={panelRef}
      tabIndex={-1}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4 outline-none"
      role="dialog"
      aria-modal="true"
      aria-labelledby="password-confirm-title"
    >
      <Card className="w-full max-w-sm p-6">
        <h2 id="password-confirm-title" className="text-base font-semibold text-foreground">
          {t("passwordConfirm.title")}
        </h2>
        <p className="mt-1 text-sm text-foreground/60">{t("passwordConfirm.prompt", { action: pending.actionLabel })}</p>
        <form onSubmit={submit} className="mt-4 flex flex-col gap-3">
          <Field
            label={t("passwordConfirm.password")}
            type="password"
            autoFocus
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            error={error ?? undefined}
          />
          <div className="mt-1 flex gap-3">
            <Button type="button" variant="secondary" className="flex-1" onClick={cancel} disabled={submitting}>
              {t("passwordConfirm.cancel")}
            </Button>
            <Button type="submit" className="flex-1" disabled={submitting || !password}>
              {submitting ? t("passwordConfirm.confirming") : t("passwordConfirm.confirm")}
            </Button>
          </div>
        </form>
      </Card>
    </div>
  );
}

export function usePasswordConfirm() {
  const ctx = useContext(PasswordConfirmContext);
  if (!ctx) throw new Error("usePasswordConfirm must be used within a PasswordConfirmProvider");
  return ctx;
}
