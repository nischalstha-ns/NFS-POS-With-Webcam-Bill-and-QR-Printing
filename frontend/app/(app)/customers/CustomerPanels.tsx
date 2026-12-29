"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { useToast } from "@/components/Toast";
import { api, describeApiError } from "@/lib/api";
import { formatMoney } from "@/lib/format";
import { queryKeys } from "@/lib/queryKeys";
import type { Customer } from "@/lib/types";
import { useTranslation } from "@/components/I18nProvider";
import { parseCreditLimit } from "@/lib/credit";
import { EntityAvatar, customerPhotoSrc } from "@/components/EntityAvatar";
import { ProductImageField } from "@/components/ProductImageField";
import { useMe } from "@/hooks/useAuth";
import { descriptorFromPhoto, FaceModelMissingError } from "@/lib/faceRecognition";
import {
  normalizeCustomerHistory,
  tx,
  validateCustomerEdit,
  type CustomerEditError,
} from "@/lib/advanced";

// Address arrives with the Phase A backend slice; older payloads omit it.
export type CustomerWithAddress = Customer & { address?: string | null };

const ERROR_TEXT: Record<CustomerEditError, [string, string]> = {
  nameRequired: ["customers.edit.errNameRequired", "Name is required."],
  phoneRequired: ["customers.edit.errPhoneRequired", "Phone is required."],
  phoneInvalid: ["customers.edit.errPhoneInvalid", "Enter a valid phone number."],
  addressTooLong: ["customers.edit.errAddressTooLong", "Address is too long."],
};

/** Edit name/phone/address. Enter saves (form submit), Esc cancels (Modal). */
export function CustomerEditModal({
  customer,
  onClose,
}: {
  customer: CustomerWithAddress;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { show } = useToast();
  const qc = useQueryClient();
  const [name, setName] = useState(customer.name);
  const [phone, setPhone] = useState(customer.phone);
  const [address, setAddress] = useState(customer.address ?? "");
  const [creditLimit, setCreditLimit] = useState(customer.creditLimit == null ? "" : String(customer.creditLimit));
  const [creditDueDays, setCreditDueDays] = useState(customer.creditDueDays == null ? "" : String(customer.creditDueDays));
  const [errors, setErrors] = useState<ReturnType<typeof validateCustomerEdit>>({});
  const { data: me } = useMe();
  const canPhoto = me?.role === "admin" || me?.role === "manager";
  // undefined = unchanged, string = new photo, null = removed
  const [photo, setPhoto] = useState<string | null | undefined>(undefined);
  const [faceConsent, setFaceConsent] = useState(false);
  const [faceBusy, setFaceBusy] = useState(false);
  const [faceEnrolled, setFaceEnrolled] = useState(Boolean(customer.faceEnrolled));

  const save = useMutation({
    mutationFn: () =>
      api.patch<CustomerWithAddress>(`/customers/${customer.id}`, {
        name: name.trim(),
        phone: phone.trim(),
        address: address.trim(),
        creditLimit: parseCreditLimit(creditLimit) ?? null,
        creditDueDays: creditDueDays.trim() === "" ? null : Number(creditDueDays),
        ...(photo !== undefined ? { image: photo } : {}),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.customers });
      show(tx(t, "customers.edit.saved", "Customer saved."), "success");
      onClose();
    },
    onError: (err) =>
      show(
        describeApiError(err, tx(t, "customers.edit.saveFailed", "Could not save customer.")),
        "error"
      ),
  });

  const errorText = (code?: CustomerEditError) =>
    code ? tx(t, ERROR_TEXT[code][0], ERROR_TEXT[code][1]) : undefined;

  return (
    <Modal
      title={tx(t, "customers.edit.title", "Edit customer")}
      onClose={onClose}
      size="sm"
    >
      <form
        className="flex flex-col gap-4"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          const found = validateCustomerEdit({ name, phone, address });
          setErrors(found);
          if (Object.keys(found).length === 0) save.mutate();
        }}
      >
        <Field
          label={t("customers.name")}
          value={name}
          autoFocus
          autoComplete="name"
          error={errorText(errors.name)}
          onChange={(e) => setName(e.target.value)}
          className="min-h-12 text-base"
        />
        <Field
          label={t("customers.phone")}
          value={phone}
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          error={errorText(errors.phone)}
          onChange={(e) => setPhone(e.target.value)}
          className="min-h-12 text-base"
        />
        <Field
          label={tx(t, "customers.edit.address", "Address")}
          value={address}
          autoComplete="street-address"
          error={errorText(errors.address)}
          onChange={(e) => setAddress(e.target.value)}
          className="min-h-12 text-base"
        />
        <Field
          label={tx(t, "customers.creditLimit", "Credit (udharo) limit — empty = unlimited, 0 = no credit")}
          value={creditLimit}
          type="number"
          inputMode="decimal"
          min={0}
          onChange={(e) => setCreditLimit(e.target.value)}
          className="min-h-12 text-base"
        />
        <Field
          label={tx(t, "customers.creditDueDays", "Credit due days — empty = 30")}
          value={creditDueDays}
          type="number"
          inputMode="numeric"
          min={0}
          onChange={(e) => setCreditDueDays(e.target.value)}
          className="min-h-12 text-base"
        />
        {canPhoto ? (
          <div>
            <p className="mb-1.5 text-sm font-medium text-foreground">{tx(t, "entityPhoto.customer", "Customer photo (optional)")}</p>
            <ProductImageField src={photo !== undefined ? photo : customerPhotoSrc(customer.imageFile)} onChange={setPhoto} />
          </div>
        ) : (
          <div className="flex items-center gap-3">
            <EntityAvatar name={customer.name} src={customerPhotoSrc(customer.imageFile)} size={48} />
            <p className="text-sm text-foreground-muted">{tx(t, "entityPhoto.managerOnly", "Only manager or admin can change the photo.")}</p>
          </div>
        )}
        {canPhoto && (
          <div className="rounded-xl border border-border p-3">
            <p className="text-sm font-semibold text-foreground">{tx(t, "face.enrollTitle", "Face recognition (offline)")}</p>
            <p className="mt-1 text-sm text-foreground-muted">
              {faceEnrolled
                ? tx(t, "face.enrolled", "Enrolled — POS can recognize this customer. Deleting the photo also deletes face data.")
                : tx(t, "face.enrollHint", "Enroll from the photo above so POS can recognize this customer by camera. Face data stays on this shop computer, encrypted.")}
            </p>
            {!faceEnrolled && (
              <label className="mt-2 flex items-start gap-2 text-sm text-foreground">
                <input type="checkbox" checked={faceConsent} onChange={(e) => setFaceConsent(e.target.checked)} className="mt-1 h-4 w-4" />
                {tx(t, "face.consent", "Customer agreed to face recognition")}
              </label>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              {!faceEnrolled ? (
                <Button type="button" variant="secondary" disabled={!faceConsent || faceBusy || (!photo && !customer.imageFile)}
                  onClick={async () => {
                    setFaceBusy(true);
                    try {
                      let dataUrl = photo ?? null;
                      if (!dataUrl && customer.imageFile) {
                        const blob = await (await fetch(customerPhotoSrc(customer.imageFile) as string)).blob();
                        dataUrl = await new Promise<string>((resolve, reject) => {
                          const r = new FileReader();
                          r.onload = () => resolve(String(r.result));
                          r.onerror = () => reject(new Error("photo"));
                          r.readAsDataURL(blob);
                        });
                      }
                      if (!dataUrl) throw new Error(tx(t, "face.needPhoto", "Add a clear front photo first."));
                      const descriptor = await descriptorFromPhoto(dataUrl);
                      if (!descriptor) throw new Error(tx(t, "face.noFaceInPhoto", "No single clear face found in that photo — take a front-facing photo and try again."));
                      await api.post(`/customers/${customer.id}/face-enroll`, { descriptor, consent: true });
                      setFaceEnrolled(true);
                      qc.invalidateQueries({ queryKey: queryKeys.customers });
                      show(tx(t, "face.enrollDone", "Face enrolled."), "success");
                    } catch (err) {
                      show(err instanceof FaceModelMissingError
                        ? tx(t, "face.missingHint", "On the shop computer run scripts/download-face-models.sh once (internet needed that one time), then restart. Recognition then works fully offline.")
                        : describeApiError(err, err instanceof Error ? err.message : tx(t, "face.enrollFailed", "Could not enroll face.")), "error");
                    } finally { setFaceBusy(false); }
                  }}>
                  {faceBusy ? tx(t, "face.enrolling", "Enrolling…") : tx(t, "face.enrollButton", "Enroll face")}
                </Button>
              ) : (
                <Button type="button" variant="secondary" disabled={faceBusy}
                  onClick={async () => {
                    if (!window.confirm(tx(t, "face.deleteConfirm", "Delete face recognition data for this customer?"))) return;
                    setFaceBusy(true);
                    try {
                      await api.delete(`/customers/${customer.id}/face-enroll`);
                      setFaceEnrolled(false);
                      qc.invalidateQueries({ queryKey: queryKeys.customers });
                      show(tx(t, "face.deleted", "Face data deleted."), "success");
                    } catch (err) {
                      show(describeApiError(err, tx(t, "face.deleteFailed", "Could not delete face data.")), "error");
                    } finally { setFaceBusy(false); }
                  }}>
                  {tx(t, "face.deleteButton", "Delete face data")}
                </Button>
              )}
            </div>
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" className="min-h-12 flex-1 text-base" disabled={save.isPending}>
            {save.isPending
              ? tx(t, "customers.edit.saving", "Saving…")
              : tx(t, "customers.edit.save", "Save")}
          </Button>
          <Button type="button" variant="secondary" className="min-h-12 flex-1 text-base" onClick={onClose}>
            {t("customers.cancel")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

const dateLabel = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "—";

/** Purchase history: bills, udharo payments and returns for one customer. */
export function CustomerHistoryDrawer({
  customer,
  sym,
  onClose,
}: {
  customer: CustomerWithAddress;
  sym: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ["customers", customer.id, "history"],
    queryFn: async () =>
      normalizeCustomerHistory(await api.get<unknown>(`/customers/${customer.id}/history`)),
  });
  const money = (n: number) => formatMoney(n, sym);

  return (
    <Modal
      title={tx(t, "customers.history.title", "History — {name}", { name: customer.name })}
      variant="drawer"
      onClose={onClose}
    >
      <div className="mb-4 flex items-center gap-3">
        <EntityAvatar name={customer.name} src={customerPhotoSrc(customer.imageFile)} size={48} />
        <p className="text-sm text-foreground-muted">
        {customer.phone}
        {customer.address ? ` · ${customer.address}` : ""}
        {customer.totalDue >= 0.01
          ? ` · ${tx(t, "customers.history.dueNow", "Due now: {amount}", { amount: money(customer.totalDue) })}`
          : ""}
        </p>
      </div>

      {isLoading ? (
        <p className="py-8 text-center text-sm text-foreground-muted">
          {tx(t, "customers.history.loading", "Loading history…")}
        </p>
      ) : isError ? (
        <div className="py-6 text-center">
          <p role="alert" className="text-sm text-danger">
            {describeApiError(error, tx(t, "customers.history.loadFailed", "Could not load history."))}
          </p>
          <Button variant="secondary" className="mt-3 min-h-11" onClick={() => refetch()}>
            {t("common.retry")}
          </Button>
        </div>
      ) : data ? (
        <div className="flex flex-col gap-6">
          <section aria-label={tx(t, "customers.history.bills", "Bills")}>
            <h3 className="mb-2 text-sm font-semibold">
              {tx(t, "customers.history.bills", "Bills")} ({data.invoices.length})
            </h3>
            {data.invoices.length === 0 ? (
              <p className="text-sm text-foreground-muted">
                {tx(t, "customers.history.noBills", "No bills yet.")}
              </p>
            ) : (
              <ul className="divide-y divide-border">
                {data.invoices.map((inv) => (
                  <li key={String(inv.id)} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                    <span>
                      <span className="font-medium">{inv.label}</span>
                      <span className="block text-xs text-foreground-muted">{dateLabel(inv.date)}</span>
                    </span>
                    <span className="text-right">
                      <span className="tabular font-medium">{money(inv.total)}</span>
                      {inv.due >= 0.01 && (
                        <span className="block text-xs font-semibold text-danger">
                          {tx(t, "customers.history.due", "Due {amount}", { amount: money(inv.due) })}
                        </span>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-label={tx(t, "customers.history.payments", "Due payments")}>
            <h3 className="mb-2 text-sm font-semibold">
              {tx(t, "customers.history.payments", "Due payments")} ({data.duePayments.length})
            </h3>
            {data.duePayments.length === 0 ? (
              <p className="text-sm text-foreground-muted">
                {tx(t, "customers.history.noPayments", "No due payments yet.")}
              </p>
            ) : (
              <ul className="divide-y divide-border">
                {data.duePayments.map((pay) => (
                  <li key={String(pay.id)} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                    <span>
                      {pay.method ?? tx(t, "customers.history.payment", "Payment")}
                      <span className="block text-xs text-foreground-muted">{dateLabel(pay.date)}</span>
                    </span>
                    <span className="tabular font-medium text-success">{money(pay.amount)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-label={tx(t, "customers.history.returns", "Returns / exchanges")}>
            <h3 className="mb-2 text-sm font-semibold">
              {tx(t, "customers.history.returns", "Returns / exchanges")} ({data.returns.length})
            </h3>
            {data.returns.length === 0 ? (
              <p className="text-sm text-foreground-muted">
                {tx(t, "customers.history.noReturns", "No returns yet.")}
              </p>
            ) : (
              <ul className="divide-y divide-border">
                {data.returns.map((ret) => (
                  <li key={String(ret.id)} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                    <span>
                      <span className="font-medium">{ret.label}</span>
                      <span className="block text-xs text-foreground-muted">
                        {dateLabel(ret.date)}
                        {ret.reason ? ` · ${ret.reason}` : ""}
                      </span>
                    </span>
                    <span className="tabular font-medium">{money(ret.amount)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      ) : null}
    </Modal>
  );
}
