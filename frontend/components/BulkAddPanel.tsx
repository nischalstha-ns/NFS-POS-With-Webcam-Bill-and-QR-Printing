"use client";

// Fast Bulk Product Entry: spreadsheet-like grid for entering hundreds of
// fancy-store items in hand (no barcode/QR on them). Keyboard-first,
// size×color matrix helper, paste from Excel/Sheets, CSV into the grid.
// Saving posts one batch; NFS codes are allocated server-side.
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { Copy, FileUp, Plus, Save, Tag, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { useTranslation } from "@/components/I18nProvider";
import { useToast } from "@/components/Toast";
import { api, ApiError } from "@/lib/api";
import { queryKeys } from "@/lib/queryKeys";
import {
  BULK_COLUMNS,
  emptyBulkRow,
  isBlankRow,
  matrixRows,
  nextRowDefaults,
  parsePaste,
  rowsToPayload,
  validateRows,
  type BulkColumn,
  type BulkRow,
  type MatrixInput,
} from "@/lib/bulkEntry";
import type { Product } from "@/lib/types";
import type { TranslationKey } from "@/lib/i18n";
import { clearBulkDraft, loadBulkDraft, saveBulkDraft } from "@/lib/drafts";
import { COLOR_CHIPS, SIZE_CHIPS } from "@/lib/easyMode";
import { useEasyMode } from "@/hooks/useEasyMode";

interface BulkResult {
  created: number;
  products: { id: number; name: string; nfsCode?: string }[];
  errors: { row: number; error: string }[];
  warnings: { row: number; warning: string }[];
  nfsRange: { from: string; to: string } | null;
  replayed?: boolean;
}

const COL_LABEL: Record<BulkColumn, TranslationKey> = {
  name: "bulkAdd.colName",
  category: "bulkAdd.colCategory",
  supplier: "bulkAdd.colSupplier",
  size: "bulkAdd.colSize",
  color: "bulkAdd.colColor",
  purchasePrice: "bulkAdd.colPurchase",
  sellingPrice: "bulkAdd.colSelling",
  stock: "bulkAdd.colStock",
};
const NUMERIC: BulkColumn[] = ["purchasePrice", "sellingPrice", "stock"];
const ISSUE_KEY: Record<string, TranslationKey> = {
  name: "bulkAdd.errName",
  sellingPrice: "bulkAdd.errSelling",
  purchasePrice: "bulkAdd.errPurchase",
  stock: "bulkAdd.errStock",
  duplicateVariant: "bulkAdd.errDuplicateVariant",
  duplicateName: "bulkAdd.warnDuplicateName",
  existingName: "bulkAdd.warnExistingName",
};

const inputCls =
  "w-full min-w-0 rounded-md border border-border bg-transparent px-2 py-1.5 text-sm text-foreground outline-none focus:border-brand focus:ring-2 focus:ring-brand/40";

// Idempotency key for one bulk-save attempt; regenerated after a save
// creates rows, kept across retries of the same attempt.
const newBatchKey = () => `bulk-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

export function BulkAddPanel({ products, onClose }: { products: Product[]; onClose: () => void }) {
  const { t } = useTranslation();
  const { show } = useToast();
  const qc = useQueryClient();
  const { easy } = useEasyMode();
  const [rows, setRows] = useState<BulkRow[]>(() => Array.from({ length: 10 }, () => emptyBulkRow()));
  const [draftFound, setDraftFound] = useState<BulkRow[] | null>(() => loadBulkDraft()?.rows ?? null);
  const [autosaveState, setAutosaveState] = useState<"saved" | "saving">("saved");
  const [focusRow, setFocusRow] = useState(0);
  const restoredRef = useRef(false);

  // Auto-save: restore an unfinished entry (refresh / power cut) once, then
  // keep every keystroke saved. Typed rows are never lost.
  useEffect(() => {
    restoredRef.current = true;
  }, []);
  useEffect(() => {
    if (!restoredRef.current || draftFound) return;
    setAutosaveState("saving");
    const id = setTimeout(() => {
      saveBulkDraft(rows);
      setAutosaveState("saved");
    }, 400);
    return () => clearTimeout(id);
  }, [rows, draftFound]);
  const [matrix, setMatrix] = useState<MatrixInput>({
    name: "", category: "", supplier: "", sizes: "S, M, L", colors: "", purchasePrice: "", sellingPrice: "", stockEach: "1",
  });
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<BulkResult | null>(null);
  const [csvNote, setCsvNote] = useState("");
  const [batchKey, setBatchKey] = useState(newBatchKey);
  const gridRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // Recent/old choices on top: categories/suppliers already in inventory,
  // most recently used product first.
  const categories = useMemo(() => {
    const seen = new Set<string>();
    return [...products].sort((a, b) => b.id - a.id).flatMap((p) => {
      const c = p.category?.trim();
      if (!c || seen.has(c.toLowerCase())) return [];
      seen.add(c.toLowerCase());
      return [c];
    });
  }, [products]);
  const existingNames = useMemo(() => new Set(products.map((p) => p.name.trim().toLowerCase())), [products]);
  const issues = useMemo(() => validateRows(rows, existingNames), [rows, existingNames]);
  const issueByRow = useMemo(() => {
    const m = new Map<number, typeof issues>();
    for (const i of issues) m.set(i.row, [...(m.get(i.row) ?? []), i]);
    return m;
  }, [issues]);
  const filled = rows.filter((r) => !isBlankRow(r)).length;
  const errorCount = issues.filter((i) => i.kind === "error").length;
  const matrixPreview = useMemo(() => (matrix.name.trim() ? matrixRows(matrix) : []), [matrix]);

  function setCell(r: number, col: BulkColumn, value: string) {
    setRows((prev) => prev.map((row, i) => (i === r ? { ...row, [col]: value } : row)));
  }
  function focusCell(r: number, c: number) {
    gridRef.current?.querySelector<HTMLInputElement>(`[data-cell="${r}-${c}"]`)?.focus();
  }
  function appendRows(newRows: BulkRow[], focusFirst = true) {
    setRows((prev) => {
      const kept = prev.filter((r) => !isBlankRow(r));
      return [...kept, ...newRows, emptyBulkRow(newRows.length ? nextRowDefaults(newRows[newRows.length - 1]) : {})];
    });
    if (focusFirst) setTimeout(() => focusCell(rows.filter((r) => !isBlankRow(r)).length, 0), 0);
  }

  function onCellKeyDown(e: React.KeyboardEvent<HTMLInputElement>, r: number, c: number) {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      void save();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d") {
      e.preventDefault();
      setRows((prev) => [...prev.slice(0, r + 1), { ...prev[r] }, ...prev.slice(r + 1)]);
      setTimeout(() => focusCell(r + 1, c), 0);
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      if (c < BULK_COLUMNS.length - 1) focusCell(r, c + 1);
      else {
        // Row end: next row with category/supplier/prices carried.
        setRows((prev) => {
          if (r === prev.length - 1) return [...prev, nextRowDefaults(prev[r])];
          const next = [...prev];
          if (isBlankRow(next[r + 1])) next[r + 1] = { ...nextRowDefaults(prev[r]), ...Object.fromEntries(Object.entries(next[r + 1]).filter(([, v]) => v && v !== "1")) };
          return next;
        });
        setTimeout(() => focusCell(r + 1, 0), 0);
      }
      return;
    }
    if (e.key === "ArrowDown" && r < rows.length - 1) { e.preventDefault(); focusCell(r + 1, c); }
    if (e.key === "ArrowUp" && r > 0) { e.preventDefault(); focusCell(r - 1, c); }
    if (e.key === "Escape") {
      e.preventDefault();
      requestClose();
    }
  }

  function onPaste(e: React.ClipboardEvent) {
    const text = e.clipboardData.getData("text");
    if (!text.includes("\n") && !text.includes("\t")) return; // single cell paste stays native
    e.preventDefault();
    const parsed = parsePaste(text);
    if (parsed.rows.length) appendRows(parsed.rows);
  }

  async function onCsvFile(file: File) {
    const text = await file.text();
    const parsed = parsePaste(text);
    if (!parsed.rows.length) return;
    appendRows(parsed.rows);
    setCsvNote(
      parsed.hadHeader
        ? t("bulkAdd.csvMapping", { mapping: parsed.mapping.map((m) => `${m.header}→${t(COL_LABEL[m.column])}`).join(", ") })
        : t("bulkAdd.csvPositional")
    );
  }

  async function save() {
    if (busy || filled === 0) return;
    setBusy(true);
    try {
      const res = await api.post<BulkResult>("/products/bulk", {
        rows: rowsToPayload(rows),
        batchKey,
      });
      setResult(res);
      qc.invalidateQueries({ queryKey: queryKeys.products });
      if (res.created > 0) {
        show(t("bulkAdd.resultCreated", { count: res.created }), "success");
        // Saved rows leave the grid; only error rows stay for fixing.
        const errorRows = new Set(res.errors.map((e) => e.row));
        const payloadRows = rows.filter((r) => !isBlankRow(r));
        const kept = payloadRows.filter((_, i) => errorRows.has(i + 1));
        setRows(kept.length ? [...kept, emptyBulkRow()] : Array.from({ length: 10 }, () => emptyBulkRow()));
        if (kept.length === 0) clearBulkDraft();
        setBatchKey(newBatchKey());
      }
    } catch (err) {
      show(err instanceof ApiError ? err.message : t("common.loadFailed"), "error");
    } finally {
      setBusy(false);
    }
  }

  function requestClose() {
    if (filled > 0 && !window.confirm(t("bulkAdd.confirmClose"))) return;
    onClose();
  }

  return (
    <Card className="p-5" >
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold text-foreground">{t("bulkAdd.title")}</h2>
        <Button variant="secondary" onClick={requestClose}>
          <X className="h-4 w-4" aria-hidden="true" /> {t("bulkAdd.close")}
        </Button>
      </div>
      <p className="mb-2 text-sm text-foreground/60">{t("bulkAdd.hint")}</p>
      <p className="mb-4 text-xs font-medium text-success" role="status" aria-live="polite">
        {autosaveState === "saving" ? t("easy.saving") : t("easy.saved")}
      </p>
      {draftFound && (
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-warning/50 bg-warning/10 p-3 text-sm" role="alert">
          <span className="font-medium text-foreground">{t("easy.draftFound")}</span>
          <Button
            onClick={() => {
              setRows([...draftFound, emptyBulkRow()]);
              setDraftFound(null);
            }}
          >
            {t("easy.draftContinue")}
          </Button>
          <Button
            variant="secondary"
            onClick={() => {
              clearBulkDraft();
              setDraftFound(null);
            }}
          >
            {t("easy.draftDiscard")}
          </Button>
        </div>
      )}
      {easy && (
        <div className="mb-4 flex flex-col gap-3 rounded-lg border border-success/40 bg-success/5 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold text-foreground">{t("easy.tapCategory")}:</span>
            {categories.slice(0, 12).map((c) => (
              <button key={c} type="button" onClick={() => setCell(focusRow, "category", c)}
                className="rounded-full border border-border bg-surface px-4 py-2 text-base font-medium text-foreground hover:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand">
                {c}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold text-foreground">{t("easy.tapSize")}:</span>
            {SIZE_CHIPS.map((sz) => (
              <button key={sz} type="button" onClick={() => setCell(focusRow, "size", sz)}
                className="min-w-12 rounded-lg border border-border bg-surface px-3 py-2 text-base font-bold text-foreground hover:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand">
                {sz}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold text-foreground">{t("easy.tapColor")}:</span>
            {COLOR_CHIPS.map((c) => (
              <button key={c.name} type="button" onClick={() => setCell(focusRow, "color", c.name)}
                className="flex items-center gap-2 rounded-full border border-border bg-surface px-3 py-2 text-base font-medium text-foreground hover:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand">
                <span className="h-5 w-5 rounded-full border border-border" style={{ backgroundColor: c.dot }} aria-hidden="true" />
                {c.name}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-3">
            <span className="text-sm font-semibold text-foreground">{t("easy.qty")}:</span>
            <button type="button" aria-label="-" className="h-12 w-12 rounded-full bg-danger/10 text-2xl font-bold text-danger"
              onClick={() => setCell(focusRow, "stock", String(Math.max(0, (Number(rows[focusRow]?.stock) || 0) - 1)))}>−</button>
            <span className="min-w-10 text-center text-2xl font-bold text-foreground">{rows[focusRow]?.stock || 0}</span>
            <button type="button" aria-label="+" className="h-12 w-12 rounded-full bg-success/15 text-2xl font-bold text-success"
              onClick={() => setCell(focusRow, "stock", String((Number(rows[focusRow]?.stock) || 0) + 1))}>+</button>
          </div>
        </div>
      )}

      {/* Size × color matrix helper */}
      <div className="mb-4 rounded-lg border border-border p-3">
        <p className="mb-2 text-sm font-medium text-foreground">{t("bulkAdd.matrixTitle")}</p>
        <div className="flex flex-wrap items-end gap-2">
          {(
            [
              ["name", "bulkAdd.colName", "w-44"],
              ["category", "bulkAdd.colCategory", "w-32"],
              ["supplier", "bulkAdd.colSupplier", "w-36"],
              ["sizes", "bulkAdd.matrixSizes", "w-32"],
              ["colors", "bulkAdd.matrixColors", "w-36"],
              ["purchasePrice", "bulkAdd.colPurchase", "w-28"],
              ["sellingPrice", "bulkAdd.colSelling", "w-32"],
              ["stockEach", "bulkAdd.matrixStockEach", "w-20"],
            ] as [keyof MatrixInput, TranslationKey, string][]
          ).map(([field, label, w]) => (
            <label key={field} className={`flex flex-col gap-1 text-xs text-foreground/60 ${w}`}>
              {t(label)}
              <input
                className={inputCls}
                value={matrix[field]}
                list={field === "category" ? "bulk-categories" : undefined}
                inputMode={field.includes("Price") || field === "stockEach" ? "decimal" : undefined}
                onChange={(e) => setMatrix((m) => ({ ...m, [field]: e.target.value }))}
              />
            </label>
          ))}
          <Button
            variant="secondary"
            disabled={matrixPreview.length === 0}
            onClick={() => appendRows(matrixPreview)}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            {t("bulkAdd.matrixAdd", { count: matrixPreview.length })}
          </Button>
        </div>
      </div>

      <datalist id="bulk-categories">
        {categories.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>

      {/* Grid */}
      <div ref={gridRef} className="overflow-x-auto" onPaste={onPaste}>
        <table className="w-full min-w-[900px] text-left text-sm">
          <thead>
            <tr className="text-xs uppercase text-foreground/50">
              <th className="py-2 pr-2">#</th>
              {BULK_COLUMNS.map((col) => (
                <th key={col} className="py-2 pr-2">{t(COL_LABEL[col])}</th>
              ))}
              <th className="py-2" />
            </tr>
          </thead>
          <tbody>
            {rows.map((row, r) => {
              const rowIssues = issueByRow.get(r + 1) ?? [];
              const hasError = rowIssues.some((i) => i.kind === "error");
              return (
                <tr key={r} className={hasError ? "bg-danger/5" : undefined}>
                  <td className="py-1 pr-2 text-xs text-foreground/40">{r + 1}</td>
                  {BULK_COLUMNS.map((col, c) => (
                    <td key={col} className="py-1 pr-2">
                      <input
                        data-cell={`${r}-${c}`}
                        aria-label={`${t(COL_LABEL[col])} ${r + 1}`}
                        className={`${inputCls} ${rowIssues.some((i) => i.message === col) ? "border-danger" : ""}`}
                        value={row[col]}
                        list={col === "category" ? "bulk-categories" : undefined}
                        inputMode={NUMERIC.includes(col) ? "decimal" : undefined}
                        onFocus={() => setFocusRow(r)}
                        onChange={(e) => setCell(r, col, e.target.value)}
                        onKeyDown={(e) => onCellKeyDown(e, r, c)}
                      />
                    </td>
                  ))}
                  <td className="py-1">
                    <div className="flex gap-1">
                      <button
                        type="button"
                        aria-label={t("bulkAdd.duplicateRow")}
                        title={t("bulkAdd.duplicateRow")}
                        className="rounded-md p-1.5 text-foreground/40 hover:bg-surface-muted hover:text-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                        onClick={() => setRows((prev) => [...prev.slice(0, r + 1), { ...prev[r] }, ...prev.slice(r + 1)])}
                      >
                        <Copy className="h-4 w-4" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        aria-label={t("bulkAdd.removeRow")}
                        title={t("bulkAdd.removeRow")}
                        className="rounded-md p-1.5 text-foreground/40 hover:bg-danger/10 hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger"
                        onClick={() => setRows((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== r) : [emptyBulkRow()]))}
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                    {rowIssues.length > 0 && (
                      <p className={`mt-0.5 text-[11px] ${hasError ? "text-danger" : "text-warning"}`} role={hasError ? "alert" : undefined}>
                        {rowIssues.map((i) => t(ISSUE_KEY[i.message] ?? "bulkAdd.errName")).join(" · ")}
                      </p>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-foreground/50">{t("bulkAdd.pasteHint")}</p>
      {csvNote && <p className="mt-1 text-xs text-brand">{csvNote}</p>}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button variant="secondary" onClick={() => setRows((p) => [...p, emptyBulkRow()])}>
          <Plus className="h-4 w-4" aria-hidden="true" /> {t("bulkAdd.addRow")}
        </Button>
        <Button variant="secondary" onClick={() => setRows((p) => [...p, ...Array.from({ length: 10 }, () => emptyBulkRow())])}>
          {t("bulkAdd.add10")}
        </Button>
        <Button variant="secondary" onClick={() => fileRef.current?.click()}>
          <FileUp className="h-4 w-4" aria-hidden="true" /> {t("bulkAdd.csvFile")}
        </Button>
        <input
          ref={fileRef}
          type="file"
          accept=".csv,text/csv"
          className="hidden"
          aria-label={t("bulkAdd.csvFile")}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void onCsvFile(f);
            e.target.value = "";
          }}
        />
        <Button onClick={() => void save()} disabled={busy || filled === 0}>
          <Save className="h-4 w-4" aria-hidden="true" />
          {busy ? t("bulkAdd.saving") : t("bulkAdd.saveAll", { count: filled })}
        </Button>
        {errorCount > 0 && <span className="text-sm text-danger">{t("bulkAdd.resultErrors", { count: errorCount })}</span>}
      </div>

      {result && result.created > 0 && (
        <div className="mt-4 rounded-lg border border-success/40 bg-success/5 p-3 text-sm" role="status">
          <p className="font-medium text-foreground">
            {t("bulkAdd.resultCreated", { count: result.created })}
            {result.nfsRange && <> · {t("bulkAdd.resultCodes", { from: result.nfsRange.from, to: result.nfsRange.to })}</>}
          </p>
          {result.errors.length > 0 && <p className="text-danger">{t("bulkAdd.resultErrors", { count: result.errors.length })}</p>}
          {result.warnings.map((w, i) => (
            <p key={i} className="text-warning">{w.warning}</p>
          ))}
          <Link href="/codes" className="mt-2 inline-flex items-center gap-1.5 font-medium text-brand hover:underline">
            <Tag className="h-4 w-4" aria-hidden="true" /> {t("bulkAdd.printLabels")}
          </Link>
        </div>
      )}
    </Card>
  );
}
