"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Barcode, Download, Printer, RefreshCw, ScanBarcode, Tag } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/Toast";
import { useMe } from "@/hooks/useAuth";
import { isAdmin } from "@/lib/perm";
import { api, ApiError } from "@/lib/api";
import { useTranslation } from "@/components/I18nProvider";
import { CodesNfsQr } from "@/components/CodesNfsQr";

interface CodeRow {
  id: number;
  nfsCode: string;
  barcode: string;
  name: string;
  sku: string | null;
}

export default function CodesPage() {
  const { t } = useTranslation();
  const { data: me } = useMe();
  const { show } = useToast();
  const admin = isAdmin(me);
  const [rows, setRows] = useState<{ products: CodeRow[] } | null>(null);
  const [loading, setLoading] = useState(false);
  const [generating, setGenerating] = useState(false);

  async function load() {
    setLoading(true);
    try {
      setRows(await api.get<{ products: CodeRow[] }>("/codes"));
    } catch (err) {
      show(err instanceof ApiError ? err.message : t("codes.errors.load"), "error");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function generate() {
    setGenerating(true);
    try {
      const { nfsCode } = await api.post<{ nfsCode: string }>("/codes/generate");
      show(t("codes.generated", { code: nfsCode }), "success");
      await load();
    } catch (err) {
      show(err instanceof ApiError ? err.message : t("codes.errors.generate"), "error");
    } finally {
      setGenerating(false);
    }
  }

  if (!admin) {
    return <p className="text-sm text-danger">{t("codes.nfsHidden")}</p>;
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">{t("codes.title")}</h1>
          <p className="mt-1 flex items-center gap-1.5 text-sm text-foreground/60">
            <ScanBarcode className="h-4 w-4 shrink-0" aria-hidden="true" />
            {t("codes.subtitle")}
          </p>
        </div>
        <Button onClick={generate} disabled={generating}>
          <Tag className="h-4 w-4" aria-hidden="true" />
          {generating ? t("codes.printing") : t("codes.new")}
        </Button>
      </div>

      <CodesNfsQr />

      <Card className="p-5">
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <Button variant="secondary" onClick={load} disabled={loading}>
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
            {t("codes.print")}
          </Button>
          {rows && <span className="text-xs text-foreground-muted">{t("codes.count", { count: rows.products.length })}</span>}
        </div>

        {loading && !rows ? (
          <p className="py-10 text-center text-sm text-foreground/50">{t("codes.printing")}</p>
        ) : !rows || rows.products.length === 0 ? (
          <p className="py-10 text-center text-sm text-foreground/50">{t("codes.empty")}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-max text-left text-sm">
              <thead>
                <tr className="text-xs uppercase text-foreground/50">
                  <th className="py-2 pr-4">{t("codes.colNfs")}</th>
                  <th className="py-2 pr-4">{t("codes.colName")}</th>
                  <th className="py-2 pr-4">{t("codes.colBarcode")}</th>
                  <th className="py-2 pr-4">{t("codes.colSku")}</th>
                  <th className="py-2 text-right">{t("codes.colActions")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rows.products.map((p) => (
                  <tr key={p.id}>
                    <td className="py-2.5 pr-4 font-mono text-sm font-semibold text-foreground">{p.nfsCode}</td>
                    <td className="py-2.5 pr-4 text-foreground/80">{p.name}</td>
                    <td className="py-2.5 pr-4 font-mono text-xs text-foreground/60">{p.barcode}</td>
                    <td className="py-2.5 pr-4 text-xs text-foreground/60">{p.sku ?? "—"}</td>
                    <td className="py-2.5 text-right">
                      <div className="flex items-center justify-end gap-3">
                        <Link
                          href={`/api/codes/${p.id}/label`}
                          target="_blank"
                          rel="noopener"
                          aria-label={`${t("codes.print")} — ${p.nfsCode}`}
                          title={t("codes.print")}
                          className="text-foreground/40 hover:text-brand"
                        >
                          <Printer className="h-4 w-4" aria-hidden="true" />
                        </Link>
                        <a
                          href={`/api/codes/${p.id}/zpl?language=zpl`}
                          download
                          aria-label={`${t("codes.downloadZpl")} — ${p.nfsCode}`}
                          title={t("codes.downloadZpl")}
                          className="text-foreground/40 hover:text-brand"
                        >
                          <Download className="h-4 w-4" aria-hidden="true" />
                        </a>
                        <a
                          href={`/api/codes/${p.id}/zpl?language=epl`}
                          download
                          aria-label={`${t("codes.download")} — ${p.nfsCode}`}
                          title={t("codes.download")}
                          className="text-foreground/40 hover:text-brand"
                        >
                          <Barcode className="h-4 w-4" aria-hidden="true" />
                        </a>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
