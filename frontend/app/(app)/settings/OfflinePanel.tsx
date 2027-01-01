"use client";

// OFFLINE-001..005 honest status + backup/restore, rendered under the
// Sync/Branches settings tab. No fake sync: this shop's data lives in the
// local database; there is no cloud copy and no pending queue. Restore is
// staged and applies on next restart (server-side, lib/offline.js).
// i18n keys under offline.* are pending the integrator.
import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Bits";
import { useToast } from "@/components/Toast";
import { usePasswordConfirm } from "@/components/PasswordConfirm";
import { useTranslation } from "@/components/I18nProvider";
import { api, describeApiError } from "@/lib/api";
import type { TranslationKey } from "@/lib/i18n";

const k = (key: string) => key as TranslationKey;

interface OfflineStatus {
  mode: string;
  syncQueue: string;
  pendingSync: number;
  branchSync: { role: string; lastSyncAt: string | null; model: string };
  database: { file: string; bytes: number | null; integrity: string | null };
  lastBackup: { name: string; at: string } | null;
  restoreStaged: boolean;
  system?: {
    cpuCount: number | null; totalMemMb: number; freeMemMb: number;
    diskFreeMb: number | null; lowResource: boolean; recommendations: string[];
    hardware: { printerMethod: string; printerWidthMm: number };
  };
}
interface Summary { shopName: string | null; users: number; products: number; invoices: number; customers: number }

async function downloadBackup(confirmPassword: string) {
  const res = await fetch("/api/offline/backup", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ confirmPassword }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || "Backup failed");
  }
  const blob = await res.blob();
  const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") || "")?.[1] || "nfs-pos-backup.zip";
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

export function OfflinePanel() {
  const { show } = useToast();
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { withPasswordConfirm } = usePasswordConfirm();
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const { data } = useQuery({
    queryKey: ["offline-status"],
    queryFn: () => api.get<OfflineStatus>("/offline/status"),
    staleTime: 15_000,
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ["offline-status"] });

  const backup = useMutation({
    mutationFn: () => withPasswordConfirm(t(k("offline.backupConfirm")), async (pw) => { await downloadBackup(pw); return true; }),
    onSuccess: (r) => { if (r) { show(t(k("offline.backupDone")), "success"); refresh(); } },
    onError: (e) => show(describeApiError(e, t(k("offline.backupFailed"))), "error"),
  });

  const validate = useMutation({
    // Validate inflates the archive server-side, so it takes the same
    // password confirm as restore (header, body is the raw file).
    mutationFn: () => withPasswordConfirm(t(k("offline.restoreConfirm")), async (pw) => {
      const res = await fetch("/api/offline/restore/validate", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/octet-stream", "X-Confirm-Password": pw },
        body: file!,
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Validate failed");
      return body as { ok: boolean; summary: Summary };
    }),
    onSuccess: (r) => { if (r) setSummary(r.summary); },
    onError: (e) => { setSummary(null); show(describeApiError(e, t(k("offline.validateFailed"))), "error"); },
  });

  const restore = useMutation({
    mutationFn: () => withPasswordConfirm(t(k("offline.restoreConfirm")), async (pw) => {
      const res = await fetch("/api/offline/restore", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/octet-stream", "X-Confirm-Password": pw },
        body: file!,
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Restore failed");
      return body as { staged: boolean };
    }),
    onSuccess: (r) => { if (r) { show(t(k("offline.restoreStaged")), "success"); setFile(null); setSummary(null); refresh(); } },
    onError: (e) => show(describeApiError(e, t(k("offline.restoreFailed"))), "error"),
  });

  const cancelStaged = useMutation({
    mutationFn: () => withPasswordConfirm(t(k("offline.cancelRestoreConfirm")), (confirmPassword) =>
      api.delete<{ cancelled: boolean }>("/offline/restore/staged", { confirmPassword })),
    onSuccess: (r) => { if (r) { show(t(k("offline.restoreCancelled")), "success"); refresh(); } },
    onError: (e) => show(describeApiError(e, t(k("offline.restoreFailed"))), "error"),
  });

  return (
    <Card className="mt-4 max-w-2xl p-6">
      <h2 className="text-base font-semibold">{t(k("offline.title"))}</h2>
      <p className="mt-1 text-sm text-foreground-muted">{t(k("offline.desc"))}</p>
      {data && (
        <div className="mt-3 flex flex-wrap gap-2 text-sm">
          <Badge tone="good">{t(k("offline.localMode"))}</Badge>
          <Badge>{t(k("offline.pendingSync"))}: {data.pendingSync}</Badge>
          <Badge tone={data.database.integrity === "ok" ? "good" : "warn"}>
            {t(k("offline.database"))}: {data.database.file}
            {data.database.bytes != null ? ` · ${(data.database.bytes / 1024 / 1024).toFixed(1)} MB` : ""}
          </Badge>
          <Badge tone={data.lastBackup ? "neutral" : "warn"}>
            {t(k("offline.lastBackup"))}: {data.lastBackup ? new Date(data.lastBackup.at).toLocaleString() : t(k("offline.never"))}
          </Badge>
          {data.branchSync.role === "branch" && (
            <Badge>{t(k("offline.branchSync"))}: {data.branchSync.lastSyncAt ? new Date(data.branchSync.lastSyncAt).toLocaleString() : t(k("offline.never"))}</Badge>
          )}
        </div>
      )}
      <p className="mt-3 text-xs text-foreground-muted">{t(k("offline.conflictNote"))}</p>
      {data?.system && (
        <div className="mt-3 flex flex-wrap gap-2 text-sm">
          <Badge tone={data.system.lowResource ? "warn" : "good"}>
            {t(k("offline.system"))}: {data.system.cpuCount ?? "?"} CPU · {Math.round(data.system.totalMemMb / 1024 * 10) / 10} GB RAM
            {data.system.diskFreeMb != null ? ` · ${Math.round(data.system.diskFreeMb / 1024 * 10) / 10} GB free` : ""}
          </Badge>
          <Badge>{data.system.hardware.printerMethod} · {data.system.hardware.printerWidthMm}mm</Badge>
          {data.system.lowResource && <Badge tone="warn">{t(k("offline.lowResource"))}</Badge>}
        </div>
      )}
      {data?.system && <p className="mt-2 text-xs text-foreground-muted">{t(k("offline.hardwareNote"))}</p>}
      <div className="mt-4 rounded-lg border border-border p-3 text-sm">
        <p className="font-semibold">Hardware check — test on the shop device</p>
        <ul className="mt-1 list-disc pl-5 text-foreground-muted">
          <li>Printer: print a test bill + one label — NOT TESTED until done on shop printer</li>
          <li>USB/Bluetooth scanner: scan a barcode into POS — NOT TESTED until done</li>
          <li>Camera/webcam + mobile scanner: pair phone, scan bill QR — NOT TESTED until done</li>
          <li>Network/storage: shown above from the server; keep data/ folder backed up</li>
        </ul>
      </div>

      {data?.restoreStaged && (
        <div className="mt-4 rounded-lg bg-brand-soft px-3 py-2 text-sm text-brand">
          {t(k("offline.restoreStaged"))}
          <Button variant="secondary" className="ml-3" onClick={() => cancelStaged.mutate()} disabled={cancelStaged.isPending}>
            {t(k("offline.cancelRestore"))}
          </Button>
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button onClick={() => backup.mutate()} disabled={backup.isPending}>{t(k("offline.downloadBackup"))}</Button>
        <input
          ref={fileRef}
          type="file"
          accept=".zip,.db"
          className="hidden"
          aria-label={t(k("offline.chooseBackupFile"))}
          onChange={(e) => { setFile(e.target.files?.[0] ?? null); setSummary(null); }}
        />
        <Button variant="secondary" onClick={() => fileRef.current?.click()}>{t(k("offline.chooseBackupFile"))}</Button>
        {file && <span className="text-sm text-foreground-muted">{file.name}</span>}
        {file && !summary && (
          <Button variant="secondary" onClick={() => validate.mutate()} disabled={validate.isPending}>{t(k("offline.validate"))}</Button>
        )}
      </div>

      {summary && (
        <div className="mt-4 rounded-lg border border-border p-3 text-sm">
          <p className="font-medium">{t(k("offline.validBackup"))}{summary.shopName ? `: ${summary.shopName}` : ""}</p>
          <p className="text-foreground-muted">
            {summary.products} {t(k("offline.products"))} · {summary.invoices} {t(k("offline.invoices"))} · {summary.customers} {t(k("offline.customers"))} · {summary.users} {t(k("offline.users"))}
          </p>
          <p className="mt-1 text-xs text-foreground-muted">{t(k("offline.restoreHint"))}</p>
          <Button className="mt-2" onClick={() => restore.mutate()} disabled={restore.isPending}>{t(k("offline.restore"))}</Button>
        </div>
      )}
    </Card>
  );
}
