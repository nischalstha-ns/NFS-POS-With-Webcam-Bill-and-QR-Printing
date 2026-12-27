"use client";

import { useEffect, useRef, useState } from "react";
import { Download, RefreshCw, X } from "lucide-react";
import { useTranslation } from "@/components/I18nProvider";

// PWA shell manager: registers the service worker everywhere (not just the
// customer portal), offers install where the browser supports it, and
// prompts before activating a new version. Backend connectivity is NOT a
// banner here (removed at the owner's request — it blocked the POS screen);
// AppShell shows a subtle status dot instead, actions that need the backend
// fail with a toast, and Settings > Backend owns connection setup/testing.
//
// Backend model: the backend installs/runs ONLY on the local shop device;
// this frontend is the installable counter screen and talks to it through
// the same-origin /api proxy. Nothing here caches API data.

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

const INSTALL_DISMISSED_KEY = "nfs-pos-install-dismissed";

export function PwaManager() {
  const { t } = useTranslation();
  const [installEvent, setInstallEvent] = useState<BeforeInstallPromptEvent | null>(null);
  const [installDismissed, setInstallDismissed] = useState(() => {
    try {
      return window.localStorage.getItem(INSTALL_DISMISSED_KEY) === "1";
    } catch {
      return false;
    }
  });
  const [updateWaiting, setUpdateWaiting] = useState<ServiceWorker | null>(null);
  const reloading = useRef(false);

  // Service worker registration + update detection.
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    let registration: ServiceWorkerRegistration | undefined;
    navigator.serviceWorker
      .register("/sw.js", { scope: "/" })
      .then((reg) => {
        registration = reg;
        if (reg.waiting && navigator.serviceWorker.controller) setUpdateWaiting(reg.waiting);
        reg.addEventListener("updatefound", () => {
          const worker = reg.installing;
          if (!worker) return;
          worker.addEventListener("statechange", () => {
            if (worker.state === "installed" && navigator.serviceWorker.controller) {
              setUpdateWaiting(worker);
            }
          });
        });
      })
      .catch(() => {});
    const onControllerChange = () => {
      if (reloading.current) return;
      reloading.current = true;
      window.location.reload();
    };
    navigator.serviceWorker.addEventListener("controllerchange", onControllerChange);
    return () => {
      navigator.serviceWorker.removeEventListener("controllerchange", onControllerChange);
      void registration;
    };
  }, []);

  // Install prompt (Chromium). iOS Safari has no such event — README covers
  // Share → Add to Home Screen there.
  useEffect(() => {
    const standalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      (window.navigator as { standalone?: boolean }).standalone === true;
    if (standalone) return;
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setInstallEvent(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => setInstallEvent(null);
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  const dismissInstall = () => {
    setInstallDismissed(true);
    try {
      window.localStorage.setItem(INSTALL_DISMISSED_KEY, "1");
    } catch {}
  };

  const banner =
    "fixed inset-x-3 bottom-3 z-50 mx-auto flex max-w-xl items-center gap-3 rounded-2xl border px-4 py-3 text-sm shadow-float sm:inset-x-6";
  const primaryBtn =
    "shrink-0 rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-brand-foreground transition-opacity hover:opacity-90";
  const closeBtn =
    "shrink-0 rounded-md p-1 text-foreground-muted hover:bg-surface-muted hover:text-foreground";

  if (updateWaiting) {
    return (
      <div role="status" className={`${banner} border-brand/30 bg-surface text-foreground`}>
        <RefreshCw className="h-5 w-5 shrink-0 text-brand" aria-hidden="true" />
        <p className="min-w-0 flex-1 font-medium">{t("pwa.updateTitle")}</p>
        <button
          type="button"
          className={primaryBtn}
          onClick={() => updateWaiting.postMessage({ type: "SKIP_WAITING" })}
        >
          {t("pwa.update")}
        </button>
      </div>
    );
  }

  if (installEvent && !installDismissed) {
    return (
      <div role="status" className={`${banner} border-border bg-surface text-foreground`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/icon-192.png" alt="" className="h-10 w-10 shrink-0 rounded-lg object-contain" />
        <div className="min-w-0 flex-1">
          <p className="font-medium">{t("pwa.installTitle")}</p>
          <p className="text-foreground-muted">{t("pwa.installHint")}</p>
        </div>
        <button
          type="button"
          className={primaryBtn}
          onClick={async () => {
            await installEvent.prompt();
            const choice = await installEvent.userChoice.catch(() => null);
            if (choice?.outcome === "accepted") setInstallEvent(null);
            else dismissInstall();
          }}
        >
          <span className="inline-flex items-center gap-1">
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            {t("pwa.install")}
          </span>
        </button>
        <button type="button" className={closeBtn} aria-label={t("pwa.dismiss")} onClick={dismissInstall}>
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    );
  }

  return null;
}
