"use client";

import { useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Check, CreditCard, History, MessageCircle, Pencil, Plus, Search, Star, X } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { api, describeApiError } from "@/lib/api";
import { useQueryClient } from "@tanstack/react-query";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { SettleDueModal } from "@/components/SettleDueModal";
import { useToast } from "@/components/Toast";
import { useCustomers, useCreateCustomer, useSettleDue } from "@/hooks/useCustomers";
import { flattenPages } from "@/lib/pagination";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useShopSettings } from "@/hooks/useShopSettings";
import { formatMoney, currencySymbolOf } from "@/lib/format";
import { ApiError } from "@/lib/api";
import { can } from "@/lib/perm";
import { useMe } from "@/hooks/useAuth";
import { useTranslation } from "@/components/I18nProvider";
import type { Customer } from "@/lib/types";
import { queryKeys } from "@/lib/queryKeys";
import { focusFirstKeyboardRow, useRovingNavigation } from "@/hooks/useKeyboard";
import { tx } from "@/lib/advanced";
import { EntityAvatar, customerPhotoSrc } from "@/components/EntityAvatar";
import { ProductImageField } from "@/components/ProductImageField";
import {
  CustomerEditModal,
  CustomerHistoryDrawer,
  type CustomerWithAddress,
} from "./CustomerPanels";

type Form = { name: string; phone: string; email?: string; gstin?: string; panNumber?: string; address?: string };

export default function CustomersPage() {
  const [search, setSearch] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [settleTarget, setSettleTarget] = useState<Customer | null>(null);
  const { ref: tableNavRef, onKeyDown: tableNavKeyDown } = useRovingNavigation({ itemSelector: "[data-kb-row]", orientation: "rows" });
  // Server search + pagination (audit 66): debounced q, Load more,
  // "Showing X of Y" — customer 501+ is reachable, never silently hidden.
  const debouncedSearch = useDebouncedValue(search.trim(), 250);
  const customersQ = useCustomers(debouncedSearch, { pageSize: 100 });
  const { isLoading, isError, refetch } = customersQ;
  const customers = flattenPages(customersQ.data?.pages);
  const customersTotal = customersQ.data?.pages[customersQ.data.pages.length - 1]?.total ?? 0;
  const { data: shop } = useShopSettings();
  const createCustomer = useCreateCustomer();
  const settleDue = useSettleDue();
  const { show } = useToast();
  const { t } = useTranslation();
  const schema = useMemo(
    () =>
      z.object({
        name: z.string().trim().min(1, t("customers.errNameRequired")),
        phone: z.string().trim().min(3, t("customers.errPhoneRequired")),
        email: z.string().trim().optional(),
        gstin: z.string().trim().toUpperCase().optional(),
        panNumber: z.string().trim().regex(/^(|[0-9]{9})$/, t("pos.buyerErrorPanInvalid")).optional(),
        address: z.string().trim().max(300).optional(),
      }),
    [t]
  );
  const sym = currencySymbolOf(shop);
  const { data: me } = useMe();
  const canEdit = can(me, "customers");
  const qc = useQueryClient();
  const [cardTarget, setCardTarget] = useState<Customer | null>(null);
  const [editTarget, setEditTarget] = useState<CustomerWithAddress | null>(null);
  const [historyTarget, setHistoryTarget] = useState<CustomerWithAddress | null>(null);
  const [photo, setPhoto] = useState<string | null>(null);

  async function shareLink(c: Customer) {
    try {
      const r = await api.get<{ whatsappUrl: string }>(`/customers/${c.id}/portal-link`);
      window.open(r.whatsappUrl, "_blank", "noopener,noreferrer");
    } catch (err) {
      show(describeApiError(err, t("customers.linkFailed")), "error");
    }
  }

  async function linkCard(uid: string) {
    if (!cardTarget) return;
    try {
      await api.put(`/customers/${cardTarget.id}/card`, { cardUid: uid || null });
      show(uid ? t("customers.cardLinked") : t("customers.cardUnlinked"), "success");
      qc.invalidateQueries({ queryKey: queryKeys.customers });
      setCardTarget(null);
    } catch (err) {
      show(describeApiError(err, t("customers.cardLinkFailed")), "error");
    }
  }

  async function clearDue(c: Customer) {
    if (!window.confirm(t("customers.confirmClearDue", { amount: formatMoney(c.totalDue, sym), name: c.name }))) return;
    try {
      await settleDue.mutateAsync({ id: c.id, amount: c.totalDue });
      show(t("customers.dueCleared", { name: c.name }), "success");
    } catch (err) {
      show(err instanceof ApiError ? err.message : t("customers.clearDueFailed"), "error");
    }
  }

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<Form>({ resolver: zodResolver(schema) });

  async function onCreate(values: Form) {
    try {
      await createCustomer.mutateAsync({ ...values, ...(photo ? { image: photo } : {}) });
      show(t("customers.added"), "success");
      reset();
      setPhoto(null);
      setShowForm(false);
    } catch (err) {
      show(err instanceof ApiError ? err.message : t("customers.addFailed"), "error");
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">{t("customers.title")}</h1>
          <p className="text-sm text-foreground/60">
            {shop?.loyaltyEnabled ? t("customers.subtitleLoyalty") : t("customers.subtitle")}
          </p>
        </div>
        {canEdit && (
          <Button aria-expanded={showForm} onClick={() => setShowForm((s) => !s)}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            {t("customers.add")}
          </Button>
        )}
      </div>

      {showForm && canEdit && (
        <Card className="p-6">
          <form onSubmit={handleSubmit(onCreate)} noValidate className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Field label={t("customers.name")} error={errors.name?.message} {...register("name")} />
            <Field label={t("customers.phone")} error={errors.phone?.message} {...register("phone")} />
            <Field label={t("customers.emailOptional")} {...register("email")} />
            {shop?.gstEnabled && !shop?.vatRegistered && <Field label={t("customers.gstinOptional")} {...register("gstin")} />}
            {(shop?.vatRegistered || shop?.panNumber) && <Field label={t("customers.panOptional")} inputMode="numeric" maxLength={9} error={errors.panNumber?.message} {...register("panNumber")} />}
            {(shop?.vatRegistered || shop?.panNumber) && <Field label={t("customers.addressOptional")} {...register("address")} />}
            <div className="sm:col-span-3">
              <p className="mb-1.5 text-sm font-medium text-foreground">{tx(t, "entityPhoto.customer", "Customer photo (optional)")}</p>
              <ProductImageField src={photo} onChange={setPhoto} />
            </div>
            <div className="flex items-end gap-2 sm:col-span-3">
              <Button type="submit" disabled={isSubmitting}>{t("customers.saveCustomer")}</Button>
              <Button type="button" variant="ghost" onClick={() => setShowForm(false)}>
                <X className="h-4 w-4" aria-hidden="true" /> {t("customers.cancel")}
              </Button>
            </div>
          </form>
        </Card>
      )}

      <Card className="p-5">
        <div className="mb-4 flex items-center gap-2 rounded-lg border border-border px-3 py-2">
          <Search className="h-4 w-4 text-foreground/40" aria-hidden="true" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("customers.searchPlaceholder")}
            aria-label={t("customers.searchAria")}
            onKeyDown={(e) => { if (e.key === "ArrowDown" && focusFirstKeyboardRow()) e.preventDefault(); }}
            className="w-full bg-transparent text-sm text-foreground outline-none placeholder:text-foreground/40"
          />
        </div>

        {isLoading ? (
          <p className="py-10 text-center text-sm text-foreground/50">{t("customers.loading")}</p>
        ) : isError ? (
          <div className="py-10 text-center">
            <p role="alert" className="text-sm text-danger">{t("common.loadFailed")}</p>
            <Button variant="secondary" className="mt-3" onClick={() => refetch()}>{t("common.retry")}</Button>
          </div>
        ) : customers.length === 0 ? (
          <p className="py-10 text-center text-sm text-foreground/50">{t("customers.empty")}</p>
        ) : (
          <div className="overflow-x-auto">
            <table ref={tableNavRef} onKeyDown={tableNavKeyDown} className="w-full min-w-max text-left text-sm">
              <thead>
                <tr className="text-xs uppercase text-foreground/50">
                  <th className="py-2 pr-4">{t("customers.colName")}</th>
                  <th className="py-2 pr-4">{t("customers.colPhone")}</th>
                  <th className="py-2 pr-4 text-right">{t("customers.colVisits")}</th>
                  <th className="py-2 pr-4 text-right">{t("customers.colSpent")}</th>
                  <th className="py-2 pr-4 text-right">{t("customers.colDue")}</th>
                  <th className="py-2 pr-4 text-right">{t("customers.colCredit")}</th>
                  {shop?.loyaltyEnabled && <th className="py-2 pr-4 text-right">{t("customers.colPoints")}</th>}
                  <th className="py-2 text-right"><span className="sr-only">{t("customers.actions")}</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {customers.map((c) => (
                  <tr key={c.id} data-kb-row tabIndex={-1}>
                    <td className="py-2.5 pr-4 font-medium text-foreground"><span className="flex items-center gap-2.5"><EntityAvatar name={c.name} src={customerPhotoSrc(c.imageFile)} />{c.name}</span></td>
                    <td className="py-2.5 pr-4 text-foreground/70">{c.phone}</td>
                    <td className="py-2.5 pr-4 text-right text-foreground/70">{c.visits}</td>
                    <td className="py-2.5 pr-4 text-right text-foreground/70">{formatMoney(c.totalSpent, sym)}</td>
                    <td className="py-2.5 pr-4 text-right">
                      {c.totalDue >= 0.01 && !canEdit ? (
                        <span className="rounded-full bg-danger/10 px-2.5 py-1 text-xs font-semibold text-danger">{formatMoney(c.totalDue, sym)}</span>
                      ) : c.totalDue >= 0.01 ? (
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            data-kb-open
                            onClick={() => setSettleTarget(c)}
                            className="rounded-full bg-danger/10 px-2.5 py-1 text-xs font-semibold text-danger hover:bg-danger/20"
                            title={t("customers.recordPayment")}
                          >
                            {formatMoney(c.totalDue, sym)}
                          </button>
                          <button
                            type="button"
                            onClick={() => clearDue(c)}
                            aria-label={t("customers.clearDueAria", { name: c.name })}
                            title={t("customers.clearDue")}
                            className="text-foreground/40 hover:text-success"
                          >
                            <Check className="h-4 w-4" aria-hidden="true" />
                          </button>
                        </div>
                      ) : (
                        <span className="text-foreground/30">—</span>
                      )}
                    </td>
                    <td className="py-2.5 pr-4 text-right">
                      {c.creditBalance >= 0.01 ? (
                        <span className="inline-flex items-center rounded-full bg-success/10 px-2.5 py-1 text-xs font-semibold text-success">
                          {formatMoney(c.creditBalance, sym)}
                        </span>
                      ) : (
                        <span className="text-foreground/30">—</span>
                      )}
                    </td>
                    {shop?.loyaltyEnabled && (
                      <td className="py-2.5 pr-4 text-right">
                        <span className="inline-flex items-center gap-1 rounded-full bg-warning/10 px-2.5 py-1 text-xs font-semibold text-warning">
                          <Star className="h-3 w-3" aria-hidden="true" />
                          {c.loyaltyPoints}
                        </span>
                      </td>
                    )}
                    <td className="py-2.5 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setHistoryTarget(c)}
                          aria-label={tx(t, "customers.historyAria", "History of {name}", { name: c.name })}
                          className="flex min-h-11 items-center gap-1.5 rounded-lg px-3 text-sm font-medium text-foreground-muted hover:bg-surface-muted hover:text-foreground"
                        >
                          <History className="h-4 w-4" aria-hidden="true" />
                          {tx(t, "customers.historyButton", "History")}
                        </button>
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => setEditTarget(c)}
                            aria-label={tx(t, "customers.editAria", "Edit {name}", { name: c.name })}
                            className="flex min-h-11 items-center gap-1.5 rounded-lg px-3 text-sm font-medium text-foreground-muted hover:bg-surface-muted hover:text-foreground"
                          >
                            <Pencil className="h-4 w-4" aria-hidden="true" />
                            {tx(t, "customers.editButton", "Edit")}
                          </button>
                        )}
                        <button type="button" aria-label={t("customers.shareAria", { name: c.name })} title={t("customers.shareTitle")} onClick={() => shareLink(c)} className="text-foreground/40 hover:text-brand">
                          <MessageCircle className="h-4 w-4" aria-hidden="true" />
                        </button>
                        {canEdit && (
                          <button type="button" aria-label={t("customers.linkCardAria", { name: c.name })} title={c.cardUid ? t("customers.cardLinkedTitle") : t("customers.linkCardTitle")} onClick={() => setCardTarget(c)} className={c.cardUid ? "text-brand" : "text-foreground/40 hover:text-brand"}>
                            <CreditCard className="h-4 w-4" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {customers.length > 0 && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
            <p role="status" aria-live="polite" className="text-xs text-foreground/50">
              {t("pagination.showing", { shown: customers.length, total: customersTotal })}
            </p>
            {customersQ.hasNextPage && (
              <Button variant="secondary" disabled={customersQ.isFetchingNextPage} onClick={() => void customersQ.fetchNextPage()}>
                {t("pagination.loadMore")}
              </Button>
            )}
          </div>
        )}
      </Card>

      {cardTarget && (
        <Modal title={t("customers.cardModalTitle", { name: cardTarget.name })} onClose={() => setCardTarget(null)} size="sm">
          <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); linkCard(String(new FormData(e.currentTarget).get("uid") || "").trim()); }}>
            <p className="text-sm text-foreground-muted">{t("customers.cardHint")}</p>
            <input name="uid" autoFocus autoComplete="off" aria-label={t("customers.cardId")} defaultValue={cardTarget.cardUid ?? ""} placeholder={t("customers.tapCard")} className="rounded-lg border border-border bg-surface px-3 py-2.5 font-mono text-sm" />
            <div className="flex gap-2">
              <Button type="submit">{t("customers.save")}</Button>
              {cardTarget.cardUid && <Button type="button" variant="secondary" onClick={() => linkCard("")}>{t("customers.unlink")}</Button>}
            </div>
          </form>
        </Modal>
      )}
      {settleTarget && <SettleDueModal customer={settleTarget} sym={sym} onClose={() => setSettleTarget(null)} />}
      {editTarget && <CustomerEditModal customer={editTarget} onClose={() => setEditTarget(null)} />}
      {historyTarget && (
        <CustomerHistoryDrawer customer={historyTarget} sym={sym} onClose={() => setHistoryTarget(null)} />
      )}
    </div>
  );
}
