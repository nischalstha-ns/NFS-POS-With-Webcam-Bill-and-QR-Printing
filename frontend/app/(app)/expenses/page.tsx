"use client";

// Expenses (audit 48 §2.2). Contract (parallel backend):
//   GET/POST /expenses, PATCH/DELETE /expenses/:id,
//   GET /expenses/summary?from&to, fields {id,category,amount,note,date}.
// List/summary shapes are normalized defensively in lib/phaseB; if the
// summary endpoint is missing the summary is computed from the list.
import { useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bus, Coffee, Home, MoreHorizontal, Package, Pencil, Trash2, Wallet, Zap } from "lucide-react";
import { api, describeApiError } from "@/lib/api";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Badge, StatCard } from "@/components/ui/Bits";
import { useToast } from "@/components/Toast";
import { useShopSettings } from "@/hooks/useShopSettings";
import { useMe } from "@/hooks/useAuth";
import { useEasyMode } from "@/hooks/useEasyMode";
import { currencySymbolOf, formatMoney } from "@/lib/format";
import { isAdmin } from "@/lib/perm";
import {
  EXPENSE_CATEGORIES,
  expenseCategoryLabel,
  normalizeExpenseSummary,
  normalizeExpenses,
  todayISO,
  type Expense,
  type ExpenseCategory,
} from "@/lib/phaseB";
import { ErrorState, LoadingState, MoneyField, NoteField, PageShell, PhaseBEmpty, isNotFound, usePhaseBT } from "@/components/phaseB/shared";

const CATEGORY_ICONS: Record<ExpenseCategory, typeof Home> = {
  rent: Home,
  tea: Coffee,
  transport: Bus,
  electricity: Zap,
  salary: Wallet,
  packaging: Package,
  other: MoreHorizontal,
};

export default function ExpensesPage() {
  const { tt, language } = usePhaseBT();
  const { easy } = useEasyMode();
  const { show } = useToast();
  const qc = useQueryClient();
  const { data: shop } = useShopSettings();
  const { data: me } = useMe();
  const sym = currencySymbolOf(shop);
  const admin = isAdmin(me);
  const today = todayISO();

  const [category, setCategory] = useState<ExpenseCategory>("tea");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [date, setDate] = useState(today);
  const [paidFromDrawer, setPaidFromDrawer] = useState(false);
  const [amountError, setAmountError] = useState<string | undefined>();
  const [editing, setEditing] = useState<Expense | null>(null);
  const amountRef = useRef<HTMLInputElement>(null);

  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);

  const listQ = useQuery({
    queryKey: ["phaseB", "expenses", from, to],
    queryFn: async () => normalizeExpenses(await api.get<unknown>(`/expenses?from=${from}&to=${to}`)),
  });
  const summaryQ = useQuery({
    queryKey: ["phaseB", "expenses-summary", from, to],
    queryFn: async () => {
      try {
        return await api.get<unknown>(`/expenses/summary?from=${from}&to=${to}`);
      } catch (err) {
        if (isNotFound(err)) return null;
        throw err;
      }
    },
  });
  const summary = useMemo(
    () => normalizeExpenseSummary(summaryQ.data, listQ.data ?? []),
    [summaryQ.data, listQ.data]
  );

  const invalidate = () => qc.invalidateQueries({ queryKey: ["phaseB"] });

  const saveMut = useMutation({
    mutationFn: async (payload: { category: ExpenseCategory; amount: number; note: string | null; date: string; paidFromDrawer: boolean }) =>
      editing ? api.patch(`/expenses/${editing.id}`, payload) : api.post("/expenses", payload),
    onSuccess: () => {
      show(editing ? tt("expenses.updated") : tt("expenses.saved"), "success");
      setEditing(null);
      setAmount("");
      setNote("");
      // Keep category + date: next expense is usually the same kind, today.
      // Enter-to-save flow: focus straight back to amount for the next one.
      requestAnimationFrame(() => amountRef.current?.focus());
      invalidate();
    },
    onError: (err) => show(describeApiError(err, tt("expenses.saveFailed")), "error"),
  });

  const deleteMut = useMutation({
    mutationFn: (id: number) => api.delete(`/expenses/${id}`),
    onSuccess: () => {
      show(tt("expenses.deleted"), "success");
      invalidate();
    },
    onError: (err) => show(describeApiError(err, tt("expenses.saveFailed")), "error"),
  });

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const n = Number(amount);
    if (!Number.isFinite(n) || n <= 0) {
      setAmountError(tt("phaseB.errAmountPositive"));
      amountRef.current?.focus();
      return;
    }
    if (!date) {
      show(tt("expenses.errDate"), "error");
      return;
    }
    setAmountError(undefined);
    saveMut.mutate({ category, amount: n, note: note.trim() || null, date, paidFromDrawer });
  }

  function startEdit(exp: Expense) {
    setEditing(exp);
    setCategory(exp.category);
    setAmount(String(exp.amount));
    setNote(exp.note ?? "");
    setDate(exp.date || today);
    requestAnimationFrame(() => amountRef.current?.focus());
  }

  function cancelEdit() {
    setEditing(null);
    setAmount("");
    setNote("");
    setDate(today);
  }

  const dateInputCls = `rounded-lg border border-border bg-surface px-3 text-foreground focus:outline-none focus:ring-2 focus:ring-brand ${
    easy ? "min-h-[56px] text-lg" : "min-h-[44px] text-sm"
  }`;
  const bigBtn = easy ? "min-h-[56px] px-6 text-lg" : undefined;

  return (
    <PageShell title={tt("expenses.title")} subtitle={tt("expenses.subtitle")}>
      <Card className="p-6">
        <form onSubmit={submit} noValidate className="flex flex-col gap-4">
          <fieldset>
            <legend className={`mb-2 font-medium text-foreground ${easy ? "text-lg" : "text-sm"}`}>
              {tt("expenses.category")}
            </legend>
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={tt("expenses.category")}>
              {EXPENSE_CATEGORIES.map((cat) => {
                const Icon = CATEGORY_ICONS[cat];
                const selected = category === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    aria-label={tt(`expenses.cat.${cat}`)}
                    onClick={() => {
                      setCategory(cat);
                      amountRef.current?.focus();
                    }}
                    className={`flex items-center gap-2 rounded-xl border font-semibold transition-colors focus:outline-none focus:ring-2 focus:ring-brand ${
                      easy ? "min-h-[60px] px-5 text-lg" : "min-h-[48px] px-4 text-sm"
                    } ${
                      selected
                        ? "border-brand bg-brand text-brand-foreground"
                        : "border-border bg-surface-muted text-foreground hover:border-brand/50"
                    }`}
                  >
                    <Icon className="h-5 w-5" aria-hidden="true" />
                    <span className="flex flex-col items-start leading-tight">
                      {tt(`expenses.cat.${cat}`)}
                      {language !== "ne" && (
                        <span className={`text-xs font-normal ${selected ? "text-brand-foreground/80" : "text-foreground/50"}`}>
                          {expenseCategoryLabel(cat, "ne")}
                        </span>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          </fieldset>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <MoneyField
              label={tt("phaseB.amount")}
              value={amount}
              onChange={setAmount}
              error={amountError}
              autoFocus
              inputRef={amountRef}
            />
            <NoteField label={tt("phaseB.note")} value={note} onChange={setNote} />
            <div className="flex flex-col gap-1.5">
              <label htmlFor="expense-date" className={`font-medium text-foreground ${easy ? "text-lg" : "text-sm"}`}>
                {tt("phaseB.date")}
              </label>
              <input
                id="expense-date"
                type="date"
                value={date}
                max={today}
                onChange={(e) => setDate(e.target.value)}
                aria-label={tt("phaseB.date")}
                className={dateInputCls}
              />
            </div>
          </div>

          <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-border bg-surface p-3">
            <input type="checkbox" checked={paidFromDrawer} onChange={(e) => setPaidFromDrawer(e.target.checked)} className="mt-1 h-5 w-5 shrink-0" />
            <span>
              <span className={`block font-medium text-foreground ${easy ? "text-lg" : "text-sm"}`}>{tt("expenses.paidFromDrawer")}</span>
              <span className="block text-xs text-foreground-muted">{tt("expenses.paidFromDrawerHint")}</span>
            </span>
          </label>

          <div className="flex flex-wrap gap-3">
            <Button type="submit" disabled={saveMut.isPending} className={bigBtn}>
              {editing ? tt("expenses.updateExpense") : tt("expenses.saveExpense")}
            </Button>
            {editing && (
              <Button type="button" variant="secondary" onClick={cancelEdit} className={bigBtn}>
                {tt("phaseB.cancel")}
              </Button>
            )}
          </div>
        </form>
      </Card>

      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="exp-from" className="text-sm font-medium text-foreground">
            {tt("expenses.from")}
          </label>
          <input id="exp-from" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} aria-label={tt("expenses.from")} className={dateInputCls} />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="exp-to" className="text-sm font-medium text-foreground">
            {tt("expenses.to")}
          </label>
          <input id="exp-to" type="date" value={to} min={from} max={today} onChange={(e) => setTo(e.target.value)} aria-label={tt("expenses.to")} className={dateInputCls} />
        </div>
        <Button
          type="button"
          variant="secondary"
          className={bigBtn}
          onClick={() => {
            setFrom(today);
            setTo(today);
          }}
        >
          {tt("expenses.today")}
        </Button>
      </div>

      <section aria-label={tt("expenses.rangeSummary")} className="flex flex-col gap-3">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <StatCard label={`${tt("phaseB.total")} (${from} → ${to})`} value={formatMoney(summary.total, sym)} accent />
        </div>
        {summary.byCategory.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {summary.byCategory.map((row) => (
              <Badge key={row.category} tone="brand" className={easy ? "px-4 py-2 text-base" : "px-3 py-1 text-sm"}>
                {tt(`expenses.cat.${row.category}`)}: {formatMoney(row.total, sym)}
              </Badge>
            ))}
          </div>
        )}
      </section>

      <section aria-label={tt("expenses.listTitle")}>
        <h2 className="mb-3 text-base font-semibold text-foreground">{tt("expenses.listTitle")}</h2>
        <Card className="p-5">
          {listQ.isLoading ? (
            <LoadingState />
          ) : listQ.isError ? (
            <ErrorState onRetry={() => listQ.refetch()} />
          ) : !listQ.data || listQ.data.length === 0 ? (
            <PhaseBEmpty title={tt("expenses.empty")} />
          ) : (
            <ul className="divide-y divide-border">
              {listQ.data.map((exp) => {
                const Icon = CATEGORY_ICONS[exp.category];
                return (
                  <li key={exp.id} className={`flex flex-wrap items-center gap-3 ${easy ? "py-4" : "py-3"}`}>
                    <Icon className="h-6 w-6 shrink-0 text-brand" aria-hidden="true" />
                    <div className="min-w-0 flex-1">
                      <p className={`font-medium text-foreground ${easy ? "text-lg" : "text-sm"}`}>
                        {tt(`expenses.cat.${exp.category}`)}
                        {exp.note ? <span className="font-normal text-foreground/60"> — {exp.note}</span> : null}
                      </p>
                      <p className="text-xs text-foreground/50">{exp.date}</p>
                    </div>
                    <p className={`font-semibold tabular-nums text-foreground ${easy ? "text-xl" : "text-base"}`}>
                      {formatMoney(exp.amount, sym)}
                    </p>
                    {admin && (
                      <div className="flex gap-2">
                        <Button
                          type="button"
                          variant="secondary"
                          aria-label={`${tt("expenses.edit")}: ${tt(`expenses.cat.${exp.category}`)} ${formatMoney(exp.amount, sym)}`}
                          onClick={() => startEdit(exp)}
                          className={easy ? "min-h-[52px] px-4" : undefined}
                        >
                          <Pencil className="h-4 w-4" aria-hidden="true" />
                          {tt("expenses.edit")}
                        </Button>
                        <Button
                          type="button"
                          variant="danger"
                          aria-label={`${tt("expenses.delete")}: ${tt(`expenses.cat.${exp.category}`)} ${formatMoney(exp.amount, sym)}`}
                          disabled={deleteMut.isPending}
                          onClick={() => {
                            if (
                              window.confirm(
                                tt("expenses.confirmDelete", {
                                  category: tt(`expenses.cat.${exp.category}`),
                                  amount: formatMoney(exp.amount, sym),
                                })
                              )
                            )
                              deleteMut.mutate(exp.id);
                          }}
                          className={easy ? "min-h-[52px] px-4" : undefined}
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                          {tt("expenses.delete")}
                        </Button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {!admin && <p className="mt-3 text-xs text-foreground/50">{tt("expenses.adminOnlyHint")}</p>}
        </Card>
      </section>
    </PageShell>
  );
}
