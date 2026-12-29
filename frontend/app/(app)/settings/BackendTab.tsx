"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Cloud, Database, Flame, Server, XCircle } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Field } from "@/components/ui/Field";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/Toast";
import { usePasswordConfirm } from "@/components/PasswordConfirm";
import { useTranslation } from "@/components/I18nProvider";
import type { TranslationKey } from "@/lib/locales/en";
import { api, ApiError } from "@/lib/api";

// Settings > Backend: choose the backend service this shop connects to
// (Local Shop Device / Supabase / Firebase / Custom Server), save it
// (admin + password confirm, keys stored encrypted server-side and only
// ever shown masked), and run a real connection test.
//
// Honest scope, also stated in the UI: the billing database always stays
// on the shop device (offline-first). Saving a cloud provider records and
// verifies the connection; it does not move shop data to the cloud.

type Provider = "local" | "supabase" | "firebase" | "custom";

interface BackendView {
  provider: Provider;
  config: {
    supabaseUrl?: string;
    supabaseAnonKeyMasked?: string;
    hasSupabaseAnonKey?: boolean;
    firebaseProjectId?: string;
    firebaseApiKeyMasked?: string;
    hasFirebaseApiKey?: boolean;
    firebaseRtdbUrl?: string;
    customUrl?: string;
  };
  lastTest: { at: string; ok: boolean; detail: string } | null;
}

interface TestResult {
  provider: Provider;
  ok: boolean;
  reachable: boolean;
  status: number | null;
  latencyMs: number;
  detail: string;
  testedAt: string;
}

const PROVIDERS: { id: Provider; labelKey: TranslationKey; descKey: TranslationKey; Icon: typeof Server }[] = [
  { id: "local", labelKey: "settings.backend.providerLocal", descKey: "settings.backend.providerLocalDesc", Icon: Database },
  { id: "supabase", labelKey: "settings.backend.providerSupabase", descKey: "settings.backend.providerSupabaseDesc", Icon: Cloud },
  { id: "firebase", labelKey: "settings.backend.providerFirebase", descKey: "settings.backend.providerFirebaseDesc", Icon: Flame },
  { id: "custom", labelKey: "settings.backend.providerCustom", descKey: "settings.backend.providerCustomDesc", Icon: Server },
];

export function BackendTab() {
  const { t } = useTranslation();
  const { show } = useToast();
  const { withSettingsUnlock, withPasswordConfirm } = usePasswordConfirm();
  const queryClient = useQueryClient();
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["backend-connection"],
    queryFn: () => api.get<BackendView>("/settings/backend-connection"),
    retry: false,
  });

  const [provider, setProvider] = useState<Provider>("local");
  const [supabaseUrl, setSupabaseUrl] = useState("");
  const [supabaseKey, setSupabaseKey] = useState("");
  const [firebaseProjectId, setFirebaseProjectId] = useState("");
  const [firebaseApiKey, setFirebaseApiKey] = useState("");
  const [firebaseRtdbUrl, setFirebaseRtdbUrl] = useState("");
  const [customUrl, setCustomUrl] = useState("");
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<TestResult | null>(null);

  // Seed the form from the saved config (keys stay blank: the server only
  // sends them masked, and blank means "keep the saved key"). Adjusting
  // state during render on a changed seed key is the React-recommended
  // alternative to a setState effect.
  const seedKey = data ? JSON.stringify([data.provider, data.config]) : "";
  const [seededKey, setSeededKey] = useState("");
  if (data && seedKey !== seededKey) {
    setSeededKey(seedKey);
    setProvider(data.provider);
    setSupabaseUrl(data.config.supabaseUrl ?? "");
    setFirebaseProjectId(data.config.firebaseProjectId ?? "");
    setFirebaseRtdbUrl(data.config.firebaseRtdbUrl ?? "");
    setCustomUrl(data.config.customUrl ?? "");
  }

  if (isLoading) return <p className="text-sm text-foreground/50">{t("settings.loading")}</p>;
  if (isError || !data) {
    return (
      <div className="flex flex-col items-start gap-3">
        <p className="text-sm text-danger">{t("settings.backend.loadFailed")}</p>
        <Button variant="secondary" onClick={() => refetch()}>
          {t("settings.backend.retry")}
        </Button>
      </div>
    );
  }

  const formConfig = () => {
    switch (provider) {
      case "supabase":
        return { supabaseUrl: supabaseUrl.trim(), supabaseAnonKey: supabaseKey.trim() };
      case "firebase":
        return {
          firebaseProjectId: firebaseProjectId.trim(),
          firebaseApiKey: firebaseApiKey.trim(),
          firebaseRtdbUrl: firebaseRtdbUrl.trim(),
        };
      case "custom":
        return { customUrl: customUrl.trim() };
      default:
        return {};
    }
  };

  async function testConnection() {
    setTesting(true);
    setResult(null);
    try {
      const attempt = (confirmPassword?: string) =>
        api.post<TestResult>("/settings/backend-connection/test", {
          provider,
          config: formConfig(),
          ...(confirmPassword ? { confirmPassword } : {}),
        });
      let r: TestResult | undefined;
      try {
        r = await attempt();
      } catch (err) {
        // Saved key + changed address: server demands password confirm
        // (or re-entering the key) before it sends the stored key there.
        if (!(err instanceof ApiError) || err.code !== "PASSWORD_CONFIRM_REQUIRED") throw err;
        r = await withPasswordConfirm(t("settings.backend.confirmSave"), attempt);
        if (!r) return;
      }
      setResult(r);
      void queryClient.invalidateQueries({ queryKey: ["backend-connection"] });
    } catch (err) {
      show(err instanceof ApiError ? err.message : t("settings.backend.resultFail"), "error");
    } finally {
      setTesting(false);
    }
  }

  async function saveConnection() {
    setSaving(true);
    try {
      const saved = await withSettingsUnlock(t("settings.backend.confirmSave"), (confirmPassword) =>
        api.put<BackendView>("/settings/backend-connection", {
          provider,
          config: formConfig(),
          confirmPassword,
        })
      );
      if (saved) {
        show(t("settings.backend.saved"), "success");
        setSupabaseKey("");
        setFirebaseApiKey("");
        setResult(null);
        void queryClient.invalidateQueries({ queryKey: ["backend-connection"] });
      }
    } catch (err) {
      show(err instanceof ApiError ? err.message : t("settings.backend.resultFail"), "error");
    } finally {
      setSaving(false);
    }
  }

  const providerLabel = (p: Provider) => t(PROVIDERS.find((x) => x.id === p)?.labelKey ?? "settings.backend.providerLocal");

  return (
    <div className="flex max-w-2xl flex-col gap-6">
      {/* Status card: saved provider + last recorded test. */}
      <Card className="p-6">
        <h2 className="text-base font-semibold text-foreground">{t("settings.backend.statusTitle")}</h2>
        <dl className="mt-3 grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-foreground-muted">{t("settings.backend.currentProvider")}</dt>
            <dd className="font-medium text-foreground">{providerLabel(data.provider)}</dd>
          </div>
          <div>
            <dt className="text-foreground-muted">{t("settings.backend.lastTest")}</dt>
            <dd className="font-medium text-foreground">
              {data.lastTest ? (
                <span className={data.lastTest.ok ? "text-success" : "text-danger"}>
                  {data.lastTest.ok ? t("settings.backend.testOk") : t("settings.backend.testFailed")}
                  {" · "}
                  {new Date(data.lastTest.at).toLocaleString()}
                </span>
              ) : (
                t("settings.backend.neverTested")
              )}
            </dd>
          </div>
        </dl>
        {data.lastTest?.detail && <p className="mt-2 text-xs text-foreground-muted">{data.lastTest.detail}</p>}
      </Card>

      <Card className="p-6">
        <h2 className="text-base font-semibold text-foreground">{t("settings.backend.title")}</h2>
        <p className="mt-1 text-sm text-foreground-muted">{t("settings.backend.desc")}</p>
        <p className="mt-3 rounded-lg border border-border-subtle bg-surface-muted/60 px-3 py-2.5 text-xs text-foreground-muted">
          {t("settings.backend.honestNote")}
        </p>

        <fieldset className="mt-5">
          <legend className="text-sm font-medium text-foreground">{t("settings.backend.currentProvider")}</legend>
          <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2" role="radiogroup" aria-label={t("settings.backend.title")}>
            {PROVIDERS.map(({ id, labelKey, descKey, Icon }) => {
              const selected = provider === id;
              return (
                <label
                  key={id}
                  className={`flex cursor-pointer items-start gap-3 rounded-xl border px-3.5 py-3 transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand ${
                    selected ? "border-brand bg-brand-soft/40" : "border-border-subtle hover:bg-surface-muted"
                  }`}
                >
                  <input
                    type="radio"
                    name="backend-provider"
                    value={id}
                    checked={selected}
                    onChange={() => {
                      setProvider(id);
                      setResult(null);
                    }}
                    className="mt-1 h-4 w-4 shrink-0 accent-[var(--brand)]"
                  />
                  <span className="min-w-0">
                    <span className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                      <Icon className="h-4 w-4 shrink-0 text-brand" aria-hidden="true" />
                      {t(labelKey)}
                    </span>
                    <span className="mt-0.5 block text-xs text-foreground-muted">{t(descKey)}</span>
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>

        <div className="mt-5 flex flex-col gap-4">
          {provider === "supabase" && (
            <>
              <div>
                <Field
                  label={t("settings.backend.supabaseUrl")}
                  value={supabaseUrl}
                  onChange={(e) => setSupabaseUrl(e.target.value)}
                  placeholder={t("settings.backend.supabaseUrlHint")}
                  inputMode="url"
                  autoComplete="off"
                />
              </div>
              <div>
                <Field
                  label={t("settings.backend.supabaseKey")}
                  type="password"
                  value={supabaseKey}
                  onChange={(e) => setSupabaseKey(e.target.value)}
                  placeholder={
                    data.config.hasSupabaseAnonKey
                      ? t("settings.backend.keySavedPlaceholder", { masked: data.config.supabaseAnonKeyMasked ?? "" })
                      : ""
                  }
                  autoComplete="off"
                />
                <p className="mt-1 text-xs text-foreground-muted">
                  {data.config.hasSupabaseAnonKey ? t("settings.backend.keyKeepHint") : t("settings.backend.supabaseKeyHint")}
                </p>
              </div>
            </>
          )}

          {provider === "firebase" && (
            <>
              <Field
                label={t("settings.backend.firebaseProjectId")}
                value={firebaseProjectId}
                onChange={(e) => setFirebaseProjectId(e.target.value)}
                autoComplete="off"
              />
              <div>
                <Field
                  label={t("settings.backend.firebaseApiKey")}
                  type="password"
                  value={firebaseApiKey}
                  onChange={(e) => setFirebaseApiKey(e.target.value)}
                  placeholder={
                    data.config.hasFirebaseApiKey
                      ? t("settings.backend.keySavedPlaceholder", { masked: data.config.firebaseApiKeyMasked ?? "" })
                      : ""
                  }
                  autoComplete="off"
                />
                {data.config.hasFirebaseApiKey && (
                  <p className="mt-1 text-xs text-foreground-muted">{t("settings.backend.keyKeepHint")}</p>
                )}
              </div>
              <div>
                <Field
                  label={t("settings.backend.firebaseRtdbUrl")}
                  value={firebaseRtdbUrl}
                  onChange={(e) => setFirebaseRtdbUrl(e.target.value)}
                  placeholder={t("settings.backend.firebaseRtdbHint")}
                  inputMode="url"
                  autoComplete="off"
                />
              </div>
            </>
          )}

          {provider === "custom" && (
            <div>
              <Field
                label={t("settings.backend.customUrl")}
                value={customUrl}
                onChange={(e) => setCustomUrl(e.target.value)}
                placeholder={t("settings.backend.customUrlHint")}
                inputMode="url"
                autoComplete="off"
              />
              <p className="mt-1 text-xs text-foreground-muted">{t("settings.backend.customUrlHint")}</p>
            </div>
          )}
        </div>

        <div className="mt-6 flex flex-wrap gap-2">
          <Button type="button" variant="secondary" onClick={testConnection} disabled={testing || saving}>
            {testing ? t("settings.backend.testing") : t("settings.backend.test")}
          </Button>
          <Button type="button" onClick={saveConnection} disabled={testing || saving}>
            {t("settings.backend.save")}
          </Button>
        </div>

        {result && (
          <div
            role="status"
            className={`mt-4 flex items-start gap-3 rounded-lg border p-3.5 text-sm ${
              result.ok
                ? "border-success/30 bg-success/10 text-foreground"
                : "border-danger/30 bg-danger/10 text-foreground"
            }`}
          >
            {result.ok ? (
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-success" aria-hidden="true" />
            ) : (
              <XCircle className="mt-0.5 h-5 w-5 shrink-0 text-danger" aria-hidden="true" />
            )}
            <div className="min-w-0">
              <p className="font-semibold">
                {result.ok ? t("settings.backend.resultOk") : t("settings.backend.resultFail")}
                {" · "}
                {providerLabel(result.provider)}
                {" · "}
                {t("settings.backend.latency", { ms: result.latencyMs })}
                {result.status ? ` · HTTP ${result.status}` : ""}
              </p>
              <p className="mt-0.5 text-foreground-muted">{result.detail}</p>
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}
