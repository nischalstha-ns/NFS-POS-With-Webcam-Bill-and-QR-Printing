"use client";

// Day-end closing (audit 48 §2.1) on the existing shifts API.
// Actual shapes in tree (backend/src/routes/shifts.js):
//   GET  /shifts/current -> null | shift + {bills, salesByMethod, cashSales,
//                           cashRefunds, cashIn, cashOut, expectedCash, movements}
//   POST /shifts/open {openingFloat}          (contract said openingCash)
//   POST /shifts/close {closingCounted,note}  (contract said /:id/close {countedCash})
//   GET  /shifts -> shift[] {id,userName,openedAt,closedAt,openingFloat,
//                           closingCounted,expectedCash,variance,note}
// Parallel backend may add GET /shifts/day-summary?date= (contract) and the
// /:id/close form; both are tried first / accepted, with safe fallbacks.
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Banknote, CreditCard, MessageCircle, Printer, QrCode, Smartphone, Split, Wallet } from "lucide-react";
import { api, describeApiError } from "@/lib/api";
import { Card } from "@/components/ui/Card";
import { Button, buttonClasses } from "@/components/ui/Button";
import { Badge, StatCard } from "@/components/ui/Bits";
import { useToast } from "@/components/Toast";
import { useShopSettings } from "@/hooks/useShopSettings";
import { useEasyMode } from "@/hooks/useEasyMode";
import { currencySymbolOf, formatMoney } from "@/lib/format";
import {
  COUNTED_DRAFT_KEY,
  asArray,
  breakdownTotal,
  cashDifference,
  daySummaryText,
  differenceTone,
  normalizeBreakdown,
  normalizeExpenseSummary,
  num,
  parseCountedDraft,
  serializeCountedDraft,
  todayISO,
  whatsappShareLink,
  type PaymentBreakdown,
} from "@/lib/phaseB";
import { ErrorState, LoadingState, MoneyField, NoteField, PageShell, isNotFound, usePhaseBT } from "@/components/phaseB/shared";

interface ShiftMovementRow {
  id: number;
  type: "IN" | "OUT" | string;
  amount: number;
  note?: string | null;
  createdAt?: string | null;
}

interface ShiftRow {
  id: number;
  userName?: string | null;
  openedAt?: string | null;
  closedAt?: string | null;
  openingFloat?: number;
  openingCash?: number;
  closingCounted?: number | null;
  countedCash?: number | null;
  expectedCash?: number | null;
  variance?: number | null;
  note?: string | null;
  // live totals on /current
  bills?: number;
  salesByMethod?: Record<string, number>;
  cashIn?: number;
  cashOut?: number;
  movements?: ShiftMovementRow[];
}

interface DaySummary {
  expectedCash: number | null;
  unshiftedIncluded: boolean;
  unshiftedCashNet: number;
  breakdown: PaymentBreakdown;
  splitIsSubset: boolean;
  expensesTotal: number | null;
  salesTotal: number | null;
  invoiceCount: number | null;
}

async function fetchDaySummary(date: string): Promise<DaySummary | null> {
  try {
    const raw = await api.get<Record<string, unknown>>(`/shifts/day-summary?date=${date}`);
    if (!raw || typeof raw !== "object") return null;
    const { breakdown, splitIsSubset } = normalizeBreakdown(raw.breakdown ?? raw.salesByMethod);
    return {
      expectedCash: raw.expectedCash != null ? num(raw.expectedCash) : null,
      unshiftedIncluded: raw.unshiftedIncluded === true,
      unshiftedCashNet: num(raw.unshiftedCashNet),
      breakdown,
      splitIsSubset,
      expensesTotal: raw.expensesTotal != null ? num(raw.expensesTotal) : null,
      salesTotal: raw.salesTotal != null ? num(raw.salesTotal) : null,
      invoiceCount: raw.invoiceCount != null ? num(raw.invoiceCount) : raw.bills != null ? num(raw.bills) : null,
    };
  } catch (err) {
    if (isNotFound(err)) return null; // not built yet — derive from /current
    throw err;
  }
}

async function fetchExpensesTotal(date: string): Promise<number | null> {
  try {
    const raw = await api.get<unknown>(`/expenses/summary?from=${date}&to=${date}`);
    return normalizeExpenseSummary(raw).total;
  } catch (err) {
    if (isNotFound(err)) return null;
    return null; // day-end must still work if expenses are unavailable
  }
}

export default function DayEndPage() {
  const { tt } = usePhaseBT();
  const { easy } = useEasyMode();
  const { show } = useToast();
  const qc = useQueryClient();
  const { data: shop } = useShopSettings();
  const sym = currencySymbolOf(shop);
  const today = todayISO();

  const currentQ = useQuery({
    queryKey: ["phaseB", "shift-current"],
    queryFn: () => api.get<ShiftRow | null>("/shifts/current"),
  });
  const summaryQ = useQuery({
    queryKey: ["phaseB", "day-summary", today],
    queryFn: () => fetchDaySummary(today),
  });
  const expensesQ = useQuery({
    queryKey: ["phaseB", "expenses-today", today],
    queryFn: () => fetchExpensesTotal(today),
  });
  const historyQ = useQuery({
    queryKey: ["phaseB", "shift-history"],
    queryFn: async () => asArray<ShiftRow>(await api.get<unknown>("/shifts"), "shifts"),
  });

  const shift = currentQ.data ?? null;
  const summary = summaryQ.data ?? null;

  const derived = useMemo(() => {
    const fromCurrent = normalizeBreakdown(shift?.salesByMethod);
    const breakdown = summary ? summary.breakdown : fromCurrent.breakdown;
    const splitIsSubset = summary ? summary.splitIsSubset : fromCurrent.splitIsSubset;
    const expectedCash = summary?.expectedCash ?? (shift?.expectedCash != null ? num(shift.expectedCash) : 0);
    const salesTotal = summary?.salesTotal ?? breakdownTotal(breakdown, splitIsSubset);
    const invoiceCount = summary?.invoiceCount ?? shift?.bills ?? 0;
    const expensesTotal = summary?.expensesTotal ?? expensesQ.data ?? null;
    return { breakdown, splitIsSubset, expectedCash, salesTotal, invoiceCount, expensesTotal };
  }, [shift, summary, expensesQ.data]);

  // ---- opening -------------------------------------------------------------
  const [opening, setOpening] = useState("");
  const [openingError, setOpeningError] = useState<string | undefined>();
  const openingRef = useRef<HTMLInputElement>(null);

  const openMut = useMutation({
    mutationFn: (amount: number) =>
      // Both field names: existing backend reads openingFloat, contract
      // backend reads openingCash; zod strips the unknown one.
      api.post("/shifts/open", { openingFloat: amount, openingCash: amount }),
    onSuccess: () => {
      show(tt("dayEnd.shiftOpened"), "success");
      setOpening("");
      qc.invalidateQueries({ queryKey: ["phaseB"] });
    },
    onError: (err) => show(describeApiError(err), "error"),
  });

  function submitOpen(e: React.FormEvent) {
    e.preventDefault();
    const n = Number(opening);
    if (opening.trim() === "" || !Number.isFinite(n) || n < 0) {
      setOpeningError(tt("phaseB.errAmountPositive"));
      openingRef.current?.focus();
      return;
    }
    setOpeningError(undefined);
    openMut.mutate(n);
  }

  // ---- cash in / cash out (POST /shifts/movement) ---------------------------
  const [movementType, setMovementType] = useState<"IN" | "OUT">("IN");
  const [movementAmount, setMovementAmount] = useState("");
  const [movementNote, setMovementNote] = useState("");
  const [movementError, setMovementError] = useState<string | undefined>();
  const movementRef = useRef<HTMLInputElement>(null);

  const movementMut = useMutation({
    mutationFn: (body: { type: "IN" | "OUT"; amount: number; note?: string }) =>
      api.post("/shifts/movement", body),
    onSuccess: () => {
      show(tt("dayEnd.movementSaved"), "success");
      setMovementAmount("");
      setMovementNote("");
      qc.invalidateQueries({ queryKey: ["phaseB"] });
      movementRef.current?.focus();
    },
    onError: (err) => show(describeApiError(err), "error"),
  });

  function submitMovement(e: React.FormEvent) {
    e.preventDefault();
    const n = Number(movementAmount);
    if (movementAmount.trim() === "" || !Number.isFinite(n) || n <= 0) {
      setMovementError(tt("phaseB.errAmountPositive"));
      movementRef.current?.focus();
      return;
    }
    setMovementError(undefined);
    movementMut.mutate({
      type: movementType,
      amount: n,
      note: movementNote.trim() || undefined,
    });
  }

  // ---- counted cash draft (auto-save, survives refresh/power cut) ----------
  const [counted, setCounted] = useState("");
  const [closeNote, setCloseNote] = useState("");
  const [draftRestored, setDraftRestored] = useState(false);
  const countedRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    try {
      const draft = parseCountedDraft(localStorage.getItem(COUNTED_DRAFT_KEY), today);
      if (draft && draft.counted) {
        // Restoring a localStorage draft after mount (same pattern as
        // BulkAddPanel/ProductModal drafts) — must not run during SSR.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setCounted(draft.counted);
        setCloseNote(draft.note);
        setDraftRestored(true);
      }
    } catch {
      /* storage unavailable — typing still works */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!shift) return;
    try {
      if (counted.trim() === "" && !closeNote.trim()) localStorage.removeItem(COUNTED_DRAFT_KEY);
      else
        localStorage.setItem(
          COUNTED_DRAFT_KEY,
          serializeCountedDraft({ date: today, shiftId: shift.id, counted, note: closeNote })
        );
    } catch {
      /* non-fatal */
    }
  }, [counted, closeNote, shift, today]);

  const countedNum = counted.trim() === "" ? null : Number(counted);
  const diff = countedNum !== null && Number.isFinite(countedNum) ? cashDifference(countedNum, derived.expectedCash) : null;
  const tone = diff !== null ? differenceTone(diff) : null;

  const closeMut = useMutation({
    mutationFn: async (amount: number) => {
      const body = { closingCounted: amount, countedCash: amount, note: closeNote.trim() || undefined };
      try {
        // Contract form first; existing backend only has POST /shifts/close.
        return await api.post(`/shifts/${shift?.id}/close`, body);
      } catch (err) {
        if (isNotFound(err)) return api.post("/shifts/close", body);
        throw err;
      }
    },
    onSuccess: () => {
      show(tt("dayEnd.shiftClosed"), "success");
      try {
        localStorage.removeItem(COUNTED_DRAFT_KEY);
      } catch {
        /* ignore */
      }
      setCounted("");
      setCloseNote("");
      setDraftRestored(false);
      qc.invalidateQueries({ queryKey: ["phaseB"] });
    },
    onError: (err) => show(describeApiError(err), "error"),
  });

  function submitClose(e: React.FormEvent) {
    e.preventDefault();
    if (countedNum === null || !Number.isFinite(countedNum) || countedNum < 0) {
      show(tt("phaseB.errAmountPositive"), "error");
      countedRef.current?.focus();
      return;
    }
    if (!window.confirm(tt("dayEnd.confirmClose", { amount: formatMoney(countedNum, sym) }))) return;
    closeMut.mutate(countedNum);
  }

  const shareText = daySummaryText({
    date: today,
    shopName: shop?.shopName,
    salesTotal: derived.salesTotal,
    invoiceCount: derived.invoiceCount,
    breakdown: derived.breakdown,
    expensesTotal: derived.expensesTotal,
    expectedCash: derived.expectedCash,
    countedCash: countedNum !== null && Number.isFinite(countedNum) ? countedNum : null,
    symbol: sym,
  });

  const breakdownCards = [
    { key: "cash", label: tt("dayEnd.cash"), value: derived.breakdown.cash, icon: Banknote },
    { key: "esewa", label: tt("dayEnd.esewa"), value: derived.breakdown.esewa, icon: Smartphone },
    { key: "fonepay", label: tt("dayEnd.fonepay"), value: derived.breakdown.fonepay, icon: Smartphone },
    { key: "qr", label: tt("dayEnd.qr"), value: derived.breakdown.qr, icon: QrCode },
    { key: "card", label: tt("dayEnd.card"), value: derived.breakdown.card, icon: CreditCard },
    { key: "splitCash", label: tt("dayEnd.splitCash"), value: derived.breakdown.splitCash, icon: Split },
  ];

  const bigBtn = easy ? "min-h-[56px] px-6 text-lg" : undefined;

  return (
    <PageShell title={tt("dayEnd.title")} subtitle={tt("dayEnd.subtitle")}>
      {currentQ.isLoading ? (
        <LoadingState />
      ) : currentQ.isError ? (
        <ErrorState onRetry={() => currentQ.refetch()} />
      ) : !shift ? (
        <Card className="p-6">
          <h2 className={`font-semibold text-foreground ${easy ? "text-xl" : "text-lg"}`}>{tt("dayEnd.noShift")}</h2>
          <p className="mt-1 max-w-xl text-sm text-foreground/60">{tt("dayEnd.noShiftHint")}</p>
          {summary?.unshiftedIncluded && (
            <p role="status" className="mt-3 max-w-xl rounded-xl border border-warning/40 bg-warning-soft p-3 text-sm text-warning">
              {tt("dayEnd.unshiftedNote", { amount: formatMoney(Math.abs(summary.unshiftedCashNet), sym) })}
              {" "}{tt("dayEnd.expectedCash")}: {formatMoney(summary.expectedCash ?? 0, sym)}
            </p>
          )}
          <form onSubmit={submitOpen} noValidate className="mt-5 flex max-w-md flex-col gap-4">
            <MoneyField
              label={tt("dayEnd.openingCash")}
              hint={tt("dayEnd.openingCashHint")}
              value={opening}
              onChange={setOpening}
              error={openingError}
              autoFocus
              inputRef={openingRef}
            />
            <Button type="submit" disabled={openMut.isPending} className={bigBtn}>
              <Wallet className="h-5 w-5" aria-hidden="true" />
              {tt("dayEnd.openShift")}
            </Button>
          </form>
        </Card>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2" role="status">
            <Badge tone="good">{tt("dayEnd.shiftOpenSince", { time: shift.openedAt ? new Date(shift.openedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "—" })}</Badge>
            {shift.userName && <Badge>{tt("dayEnd.openedBy", { name: shift.userName })}</Badge>}
          </div>

          <section aria-label={tt("dayEnd.todaySummary")} className="flex flex-col gap-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <StatCard label={tt("dayEnd.salesTotal")} value={formatMoney(derived.salesTotal, sym)} accent />
              <StatCard label={tt("dayEnd.invoiceCount")} value={derived.invoiceCount} />
              <StatCard
                label={tt("dayEnd.expensesTotal")}
                value={derived.expensesTotal !== null ? formatMoney(derived.expensesTotal, sym) : "—"}
              />
            </div>
            <h2 className="text-base font-semibold text-foreground">{tt("dayEnd.breakdown")}</h2>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
              {breakdownCards.map(({ key, label, value, icon: Icon }) => (
                <Card key={key} className="flex items-center gap-3 p-4">
                  <Icon className="h-6 w-6 shrink-0 text-brand" aria-hidden="true" />
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-foreground-muted">{label}</p>
                    <p className={`font-semibold tabular-nums text-foreground ${easy ? "text-xl" : "text-lg"}`}>
                      {formatMoney(value, sym)}
                    </p>
                  </div>
                </Card>
              ))}
            </div>
          </section>

          <Card className="p-6">
            <h2 className={`font-semibold text-foreground ${easy ? "text-xl" : "text-lg"}`}>
              {tt("dayEnd.cashMovement")}
            </h2>
            <p className="mt-1 max-w-xl text-sm text-foreground/60">{tt("dayEnd.cashMovementHint")}</p>
            <div className="mt-4 grid grid-cols-2 gap-3">
              <StatCard label={tt("dayEnd.cashIn")} value={formatMoney(num(shift.cashIn), sym)} />
              <StatCard label={tt("dayEnd.cashOut")} value={formatMoney(num(shift.cashOut), sym)} />
            </div>
            <form onSubmit={submitMovement} noValidate className="mt-5 flex flex-col gap-4">
              <div className="flex flex-wrap gap-3" role="group" aria-label={tt("dayEnd.cashMovement")}>
                <Button
                  type="button"
                  variant={movementType === "IN" ? "primary" : "secondary"}
                  aria-pressed={movementType === "IN"}
                  onClick={() => setMovementType("IN")}
                  className={bigBtn}
                >
                  {tt("dayEnd.cashIn")}
                </Button>
                <Button
                  type="button"
                  variant={movementType === "OUT" ? "primary" : "secondary"}
                  aria-pressed={movementType === "OUT"}
                  onClick={() => setMovementType("OUT")}
                  className={bigBtn}
                >
                  {tt("dayEnd.cashOut")}
                </Button>
              </div>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <MoneyField
                  label={tt("dayEnd.movementAmount")}
                  value={movementAmount}
                  onChange={setMovementAmount}
                  error={movementError}
                  inputRef={movementRef}
                />
                <NoteField label={tt("dayEnd.movementNote")} value={movementNote} onChange={setMovementNote} />
              </div>
              <div>
                <Button type="submit" disabled={movementMut.isPending} className={bigBtn}>
                  {tt("dayEnd.movementSave")}
                </Button>
              </div>
            </form>
            <h3 className="mt-6 text-base font-semibold text-foreground">{tt("dayEnd.movements")}</h3>
            {!shift.movements || shift.movements.length === 0 ? (
              <p className="py-4 text-sm text-foreground/50">{tt("dayEnd.movementsEmpty")}</p>
            ) : (
              <ul className="mt-2 divide-y divide-border">
                {[...shift.movements].reverse().map((m) => (
                  <li key={m.id} className="flex flex-wrap items-center gap-2 py-2.5 text-sm">
                    <Badge tone={m.type === "IN" ? "good" : "warn"}>
                      {m.type === "IN" ? tt("dayEnd.cashIn") : tt("dayEnd.cashOut")}
                    </Badge>
                    <span className="text-foreground/60">
                      {m.createdAt
                        ? new Date(m.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
                        : "—"}
                    </span>
                    {m.note && <span className="min-w-0 flex-1 truncate text-foreground/70">{m.note}</span>}
                    <span
                      className={`ml-auto font-semibold tabular-nums ${m.type === "IN" ? "text-success" : "text-warning"}`}
                    >
                      {m.type === "IN" ? "+" : "−"}
                      {formatMoney(num(m.amount), sym)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card className="p-6">
            <form onSubmit={submitClose} noValidate className="flex flex-col gap-4">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div>
                  <p className="text-sm font-medium text-foreground">{tt("dayEnd.expectedCash")}</p>
                  <p className="mt-1 text-3xl font-bold tabular-nums text-foreground">
                    {formatMoney(derived.expectedCash, sym)}
                  </p>
                  {summary?.unshiftedIncluded && (
                    <p role="status" className="mt-2 max-w-md rounded-xl border border-warning/40 bg-warning-soft p-3 text-sm text-warning">
                      {tt("dayEnd.unshiftedNote", { amount: formatMoney(Math.abs(summary.unshiftedCashNet), sym) })}
                    </p>
                  )}
                </div>
                <MoneyField
                  label={tt("dayEnd.countedCash")}
                  hint={tt("dayEnd.countedHint")}
                  value={counted}
                  onChange={setCounted}
                  inputRef={countedRef}
                />
              </div>
              {draftRestored && counted && (
                <p role="status" className="text-sm text-foreground/60">
                  {tt("dayEnd.draftSaved")}
                </p>
              )}
              {diff !== null && tone && (
                <div
                  role="status"
                  aria-live="polite"
                  className={`rounded-xl border p-4 ${
                    tone === "exact"
                      ? "border-success/40 bg-success-soft text-success"
                      : tone === "short"
                        ? "border-danger/40 bg-danger-soft text-danger"
                        : "border-warning/40 bg-warning-soft text-warning"
                  }`}
                >
                  <p className={`font-semibold ${easy ? "text-xl" : "text-base"}`}>
                    {tt("dayEnd.difference")}: {diff > 0 ? "+" : diff < 0 ? "−" : ""}
                    {formatMoney(Math.abs(diff), sym)}
                  </p>
                  <p className={easy ? "text-lg" : "text-sm"}>
                    {tone === "exact"
                      ? tt("dayEnd.diffExact")
                      : tone === "short"
                        ? tt("dayEnd.diffShort", { amount: formatMoney(Math.abs(diff), sym) })
                        : tt("dayEnd.diffOver", { amount: formatMoney(Math.abs(diff), sym) })}
                  </p>
                </div>
              )}
              <NoteField label={tt("dayEnd.closeNote")} value={closeNote} onChange={setCloseNote} />
              <div className="flex flex-wrap gap-3">
                <Button type="submit" disabled={closeMut.isPending} className={bigBtn}>
                  {tt("dayEnd.closeShift")}
                </Button>
                <Button type="button" variant="secondary" onClick={() => window.print()} className={bigBtn}>
                  <Printer className="h-5 w-5" aria-hidden="true" />
                  {tt("dayEnd.printSummary")}
                </Button>
                <a
                  href={whatsappShareLink(shareText)}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={tt("dayEnd.shareWhatsApp")}
                  className={buttonClasses("secondary", bigBtn)}
                >
                  <MessageCircle className="h-5 w-5" aria-hidden="true" />
                  {tt("dayEnd.shareWhatsApp")}
                </a>
              </div>
            </form>
          </Card>
        </>
      )}

      <section aria-label={tt("dayEnd.history")}>
        <h2 className="mb-3 text-base font-semibold text-foreground">{tt("dayEnd.history")}</h2>
        <Card className="p-5">
          {historyQ.isLoading ? (
            <LoadingState />
          ) : historyQ.isError ? (
            <ErrorState onRetry={() => historyQ.refetch()} />
          ) : !historyQ.data || historyQ.data.length === 0 ? (
            <p className="py-6 text-center text-sm text-foreground/50">{tt("dayEnd.historyEmpty")}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-max text-left text-sm">
                <thead>
                  <tr className="text-xs uppercase text-foreground/50">
                    <th className="py-2 pr-4">{tt("dayEnd.colDate")}</th>
                    <th className="py-2 pr-4">{tt("phaseB.name")}</th>
                    <th className="py-2 pr-4 text-right">{tt("dayEnd.colOpening")}</th>
                    <th className="py-2 pr-4 text-right">{tt("dayEnd.colExpected")}</th>
                    <th className="py-2 pr-4 text-right">{tt("dayEnd.colCounted")}</th>
                    <th className="py-2 text-right">{tt("dayEnd.colDifference")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {historyQ.data.map((s) => {
                    const countedH = s.closingCounted ?? s.countedCash ?? null;
                    const variance =
                      s.variance ?? (countedH !== null && s.expectedCash != null ? cashDifference(countedH, s.expectedCash) : null);
                    return (
                      <tr key={s.id}>
                        <td className="py-2.5 pr-4 text-foreground">
                          {s.openedAt ? new Date(s.openedAt).toLocaleDateString() : "—"}
                          {!s.closedAt && (
                            <Badge tone="good" className="ml-2">
                              {tt("dayEnd.stillOpen")}
                            </Badge>
                          )}
                        </td>
                        <td className="py-2.5 pr-4 text-foreground/70">{s.userName ?? "—"}</td>
                        <td className="py-2.5 pr-4 text-right tabular-nums">{formatMoney(num(s.openingFloat ?? s.openingCash), sym)}</td>
                        <td className="py-2.5 pr-4 text-right tabular-nums">
                          {s.expectedCash != null ? formatMoney(s.expectedCash, sym) : "—"}
                        </td>
                        <td className="py-2.5 pr-4 text-right tabular-nums">
                          {countedH !== null ? formatMoney(countedH, sym) : "—"}
                        </td>
                        <td
                          className={`py-2.5 text-right font-semibold tabular-nums ${
                            variance === null ? "text-foreground/50" : variance < 0 ? "text-danger" : variance > 0 ? "text-warning" : "text-success"
                          }`}
                        >
                          {variance === null ? "—" : `${variance > 0 ? "+" : variance < 0 ? "−" : ""}${formatMoney(Math.abs(variance), sym)}`}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </section>

      {/* Print-only summary sheet (same pattern as codes PrintCenterTab). */}
      <div id="dayend-print-area" aria-hidden="true">
        <style>{`
          #dayend-print-area { display: none; }
          @media print {
            body * { visibility: hidden; }
            #dayend-print-area, #dayend-print-area * { visibility: visible; }
            #dayend-print-area { display: block; position: absolute; inset: 0; padding: 24px; font-family: monospace; white-space: pre-wrap; }
          }
        `}</style>
        {shareText}
      </div>
    </PageShell>
  );
}
