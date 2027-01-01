"use client";

import { useSyncExternalStore } from "react";
import { MonitorSmartphone } from "lucide-react";
import { isVercelShellHost } from "@/lib/vercelShell";

// Shown only on the Vercel-hosted shell (see lib/vercelShell.ts): that
// copy is for preview/info and has no shop database, so Sign in /
// Get started there cannot bill. Real billing is local to the shop.
export function VercelShellNotice({ serverDetected = false }: { serverDetected?: boolean }) {
  const show = useSyncExternalStore(
    () => () => undefined,
    () => serverDetected || isVercelShellHost(window.location.hostname),
    () => serverDetected
  );
  if (!show) return null;
  return (
    <div
      role="note"
      className="flex items-start gap-3 rounded-xl border border-warning/50 bg-warning-soft px-5 py-4 text-left"
    >
      <MonitorSmartphone className="mt-0.5 h-5 w-5 shrink-0 text-warning" aria-hidden="true" />
      <p className="text-sm text-foreground">
        <strong className="font-semibold">Preview shell only — do not bill here.</strong>{" "}
        This Vercel-hosted copy has no shop database and cannot take sales. Real billing runs
        locally on the shop computer at{" "}
        <span className="font-mono font-semibold">localhost:1994</span> — open NFS-POS there
        (or install it on the shop machine below) to sell, print bills and keep stock.
      </p>
    </div>
  );
}
