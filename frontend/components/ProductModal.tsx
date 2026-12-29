"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useQuery } from "@tanstack/react-query";
import { Barcode as BarcodeIcon, Camera, CheckCircle2, ScanBarcode } from "lucide-react";
import { Field } from "@/components/ui/Field";
import { Combobox, type ComboboxOption } from "@/components/ui/Combobox";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { BarcodeDownloadPanel } from "@/components/BarcodeDownloadPanel";
import { CameraScannerModal } from "@/components/CameraScannerModal";
import { ProductImageField } from "@/components/ProductImageField";
import { VariantEditor, variantDraftsFrom, type VariantDraft } from "@/components/VariantEditor";
import { OnlineMatchPanel } from "@/components/OnlineMatchPanel";
import { productImageSrc } from "@/lib/productImage";
import { clearProductDraft, loadProductDraft, saveProductDraft } from "@/lib/drafts";
import { useCreateProduct, useProductCategories, useUpdateProduct, type ProductInput } from "@/hooks/useProducts";
import { useShopSettings } from "@/hooks/useShopSettings";
import { useMe } from "@/hooks/useAuth";
import { useTranslation } from "@/components/I18nProvider";
import { useToast } from "@/components/Toast";
import { api, ApiError } from "@/lib/api";
import { generateEan13 } from "@/lib/barcode";
import type { TranslationKey } from "@/lib/i18n";
import { formatMoney, currencySymbolOf } from "@/lib/format";
import { GENERIC_PRODUCT_CATEGORIES, GST_RATES, UQC_UNITS } from "@/lib/masters";
import { productCategoryKey, unitNameKey } from "@/lib/enumLabels";
import type { Product } from "@/lib/types";
import { queryKeys } from "@/lib/queryKeys";
import {
  decideEnter,
  isRecent,
  lastChosenDefaults,
  loadPrefs,
  mergeNonDirty,
  nextEntryIndex,
  orderByMru,
  recordUse,
  savePrefs,
  type ProductEntryPrefs,
} from "@/lib/productEntry";

type TranslateFn = (key: TranslationKey, params?: Record<string, string | number>) => string;

function buildProductSchema(t: TranslateFn) {
  return z.object({
    barcode: z.string().trim().min(1, t("productModal.errBarcodeRequired")),
    sku: z.string().trim().optional(),
    name: z.string().trim().min(1, t("productModal.errNameRequired")),
    category: z.string().trim().optional(),
    hsn: z.string().trim().optional(),
    unit: z.string().trim().optional(),
    purchasePrice: z.number().min(0, t("productModal.errMin0")),
    sellingPrice: z.number().min(0, t("productModal.errMin0")),
    taxRate: z.number().min(0).max(100),
    discountType: z.enum(["percent", "amount"]).nullable(),
    discountValue: z.number().min(0, t("productModal.errMin0")),
    stock: z.number().min(0, t("productModal.errMin0")),
    trackSerial: z.boolean(),
    warrantyMonths: z.number().int().min(0).max(240),
    reorderPoint: z.number().min(0),
    supplierId: z.number().int().positive().nullable(),
  });
}
type ProductForm = z.infer<ReturnType<typeof buildProductSchema>>;

interface TaxCodeSuggestion {
  code: string;
  description: string;
}

interface ProductModalProps {
  mode: "add" | "edit";
  product?: Product;
  initialBarcode?: string;
  // Values suggested by the online lookup; the user reviews them before saving.
  prefill?: { barcode: string; name: string; category?: string | null; imageUrl?: string | null };
  // NFS codes are admin-only — hide the field for everyone else.
  canSeeNfs?: boolean;
  onClose: () => void;
}

export function ProductModal({ mode, product, initialBarcode, prefill, canSeeNfs, onClose }: ProductModalProps) {
  const { show } = useToast();
  const { t } = useTranslation();
  const productSchema = useMemo(() => buildProductSchema(t), [t]);
  const { data: shop } = useShopSettings();
  const { data: me } = useMe();
  // MRU + last-chosen defaults, persisted per user/device (localStorage).
  // Reload when the signed-in user becomes known/changes (render-phase
  // adjustment, per React docs) so one user's recents never leak to another.
  const [prefsState, setPrefsState] = useState<{ userId: number | null; prefs: ProductEntryPrefs }>(() => ({
    userId: me?.id ?? null,
    prefs: loadPrefs(me?.id),
  }));
  if (prefsState.userId !== (me?.id ?? null)) {
    setPrefsState({ userId: me?.id ?? null, prefs: loadPrefs(me?.id) });
  }
  const prefs = prefsState.prefs;
  const setPrefs = (next: ProductEntryPrefs) => setPrefsState({ userId: me?.id ?? null, prefs: next });
  const gst = shop?.gstEnabled;
  const { data: categoryData } = useProductCategories();
  const createProduct = useCreateProduct();
  const updateProduct = useUpdateProduct();

  const {
    register,
    handleSubmit,
    setValue,
    getValues,
    reset,
    control,
    formState: { errors, isSubmitting, dirtyFields },
  } = useForm<ProductForm>({
    resolver: zodResolver(productSchema),
    defaultValues: {
      barcode: product?.barcode ?? prefill?.barcode ?? initialBarcode ?? "",
      sku: product?.sku ?? "",
      name: product?.name ?? prefill?.name ?? "",
      category: product?.category ?? prefill?.category ?? "",
      hsn: product?.hsn ?? "",
      unit: product?.unit ?? "",
      purchasePrice: product?.purchasePrice ?? 0,
      sellingPrice: product?.sellingPrice ?? 0,
      taxRate: product?.taxRate ?? shop?.defaultTaxRate ?? 0,
      discountType: product?.discountType ?? null,
      discountValue: product?.discountValue ?? 0,
      stock: product?.stock ?? 0,
      trackSerial: product?.trackSerial ?? false,
      warrantyMonths: product?.warrantyMonths ?? 0,
      reorderPoint: product?.reorderPoint ?? 0,
      supplierId: product?.supplierId ?? null,
    },
  });

  // Photo: undefined = leave as is, string = new upload, null = remove.
  const [newImage, setNewImage] = useState<string | null | undefined>(undefined);
  // Size/color variants. Only sent when the product's variants were loaded
  // (edit) or the user added rows (add) — sending [] for a product whose
  // variants weren't loaded would wipe them.
  const [variantDrafts, setVariantDrafts] = useState<VariantDraft[]>(() => variantDraftsFrom(product));
  // Reserved NFS code (Codes page QR) to consume on create.
  const [reservedNfsCode, setReservedNfsCode] = useState("");
  // Fast entry: after an add, keep the modal open ready for the next
  // product (last-chosen defaults kept). Opt-out checkbox in the footer.
  const [fastEntry, setFastEntry] = useState(true);
  const [savedName, setSavedName] = useState<string | null>(null);
  const submittingRef = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);
  const { data: reservedCodes } = useQuery({
    queryKey: ["codes", "reserved"],
    queryFn: () => api.get<{ reserved: { nfsCode: string }[] }>("/codes/reserved"),
    enabled: mode === "add" && !!canSeeNfs,
  });
  const variantsLoaded = mode === "add" || product?.variants !== undefined;
  const activeVariantDrafts = variantDrafts.filter((v) => v.size.trim() || v.color.trim() || v.customValue.trim());
  const hasVariantDrafts = activeVariantDrafts.length > 0;
  const variantStockTotal = activeVariantDrafts.reduce((sum, v) => sum + (Number(v.stock) || 0), 0);
  // An online photo chosen via "Use photo" (or pre-filled from the lookup).
  const [chosenOnline, setChosenOnline] = useState<string | null>(null);
  const onlineImage = chosenOnline ?? (mode === "add" ? prefill?.imageUrl ?? null : null);
  const imagePreview = newImage !== undefined ? newImage : onlineImage ?? productImageSrc(product?.imageFile);

  // Escape is owned by Modal's focus trap (an open dropdown or the stacked
  // camera scanner closes first); no duplicate handler here.

  // Prefill last-chosen category/unit/supplier/tax for a new product once
  // the signed-in user (prefs key) and shop settings are known. Never
  // overwrites a field the user already typed in, nor a lookup prefill.
  const appliedPrefsFor = useRef("");
  useEffect(() => {
    if (mode !== "add") return;
    const loaded = loadPrefs(me?.id);
    const key = `${me?.id ?? "anon"}:${gst ? "gst" : "nogst"}`;
    if (appliedPrefsFor.current === key) return;
    appliedPrefsFor.current = key;
    const defaults = lastChosenDefaults(loaded.last);
    if (!gst) delete defaults.taxRate;
    if (defaults.unit && !UQC_UNITS.some((u) => u.code === defaults.unit)) delete defaults.unit;
    const merged = mergeNonDirty(getValues(), defaults, dirtyFields, { category: !!prefill?.category });
    (Object.keys(defaults) as (keyof typeof defaults)[]).forEach((field) => {
      if (merged[field] !== getValues(field)) setValue(field, merged[field] as never);
    });
    // dirtyFields/getValues are read at apply time on purpose.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, me?.id, gst]);

  async function onSubmit(values: ProductForm) {
    if (submittingRef.current) return; // double-submit guard (Enter + click)
    submittingRef.current = true;
    try {
      const payload: ProductInput = { ...values };
      if (mode === "add" && reservedNfsCode) payload.reservedNfsCode = reservedNfsCode;
      const activeDrafts = variantDrafts.filter((v) => v.size.trim() || v.color.trim() || v.customValue.trim());
      // Only send variants when there are some, or when removing the ones
      // the product had. Sending `variants: []` for a plain product used
      // to make the server overwrite stock with the (zero) variant sum.
      if (variantsLoaded && (activeDrafts.length > 0 || (product?.variants?.length ?? 0) > 0)) {
        payload.variants = activeDrafts
          .map((v) => ({
            ...(v.id ? { id: v.id } : {}),
            size: v.size.trim(),
            color: v.color.trim(),
            customName: v.customName.trim(),
            customValue: v.customValue.trim(),
            barcode: v.barcode.trim(),
            sellingPrice: v.sellingPrice.trim() === "" ? null : Number(v.sellingPrice),
            stock: Number(v.stock) || 0,
          }));
        // With variants, total stock is their sum — the stock field is
        // read-only in the form; keep the payload consistent anyway.
        if (activeDrafts.length > 0) payload.stock = variantStockTotal;
      }
      if (newImage !== undefined) payload.image = newImage;
      else if (onlineImage) payload.imageUrl = onlineImage;
      if (mode === "edit" && product) {
        await updateProduct.mutateAsync({ id: product.id, data: payload });
        show(t("productModal.updated"), "success");
      } else {
        await createProduct.mutateAsync(payload);
        clearProductDraft();
        show(t("productModal.added"), "success");
      }
      // Remember choices for MRU ordering + next product's defaults.
      const nextPrefs = recordUse(prefs, {
        category: values.category,
        unit: values.unit,
        supplierId: values.supplierId,
        taxRate: gst ? values.taxRate : undefined,
        productName: values.name,
      });
      setPrefs(nextPrefs);
      savePrefs(nextPrefs, me?.id);
      if (mode === "add" && fastEntry) {
        // Fast entry: reset for the next product, keeping last-chosen
        // defaults, and put focus back on the first field.
        reset({
          barcode: "",
          sku: "",
          name: "",
          category: nextPrefs.last.category ?? "",
          hsn: "",
          unit: nextPrefs.last.unit ?? "",
          purchasePrice: 0,
          sellingPrice: 0,
          discountType: null,
          discountValue: 0,
          stock: 0,
          trackSerial: false,
          warrantyMonths: 0,
          reorderPoint: values.reorderPoint,
          supplierId: nextPrefs.last.supplierId ?? null,
          taxRate: gst ? nextPrefs.last.taxRate ?? values.taxRate : values.taxRate,
        });
        setNewImage(undefined);
        setChosenOnline(null);
        setVariantDrafts(variantDraftsFrom(undefined));
        setReservedNfsCode("");
        setShowBarcodeImage(false);
        setSavedName(values.name);
        requestAnimationFrame(() => {
          const first = formRef.current?.querySelector<HTMLElement>("[data-entry-field]");
          first?.scrollIntoView({ block: "nearest" });
          first?.focus();
        });
        return;
      }
      onClose();
    } catch (err) {
      show(err instanceof ApiError ? err.message : t("productModal.saveFailed"), "error");
    } finally {
      submittingRef.current = false;
    }
  }

  const taxRate = useWatch({ control, name: "taxRate" });
  const hsnValue = useWatch({ control, name: "hsn" });
  const barcodeValue = useWatch({ control, name: "barcode" });
  const nameValue = useWatch({ control, name: "name" });
  const categoryValue = useWatch({ control, name: "category" });
  const unitValue = useWatch({ control, name: "unit" });
  const supplierValue = useWatch({ control, name: "supplierId" });
  const sellingPrice = useWatch({ control, name: "sellingPrice" });
  const discountType = useWatch({ control, name: "discountType" });
  const discountValue = useWatch({ control, name: "discountValue" });
  const sym = currencySymbolOf(shop);
  const trackSerial = useWatch({ control, name: "trackSerial" });
  // Auto-save draft (add mode): typed product survives refresh/power cut.
  const [productDraft, setProductDraft] = useState<ReturnType<typeof loadProductDraft>>(() =>
    mode === "add" && !prefill ? loadProductDraft() : null
  );
  const [autosaved, setAutosaved] = useState(false);
  useEffect(() => {
    if (mode !== "add" || productDraft) return;
    const id = setTimeout(() => {
      const values = getValues();
      if (values.name?.trim()) {
        saveProductDraft(values as Record<string, string | number | boolean | null>);
        setAutosaved(true);
      }
    }, 500);
    return () => clearTimeout(id);
  });
  const { data: suppliers } = useQuery({ queryKey: queryKeys.suppliers, queryFn: () => api.get<{ id: number; name: string }[]>("/purchasing/suppliers").catch(() => []) });
  const discountedPrice = (() => {
    if (!discountType || !discountValue) return sellingPrice;
    if (discountType === "percent") {
      const pct = Math.min(100, Math.max(0, discountValue));
      return Math.round(sellingPrice * (1 - pct / 100) * 100) / 100;
    }
    const amt = Math.min(sellingPrice, Math.max(0, discountValue));
    return Math.round((sellingPrice - amt) * 100) / 100;
  })();

  async function generateBarcode() {
    // Check the candidate against the server (exact barcode lookup), not
    // a loaded product list — past the old row cap a collision could
    // slip through (audit 66). A few retries make collision ~impossible.
    let code = generateEan13([]);
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        await api.get(`/products/barcode/${encodeURIComponent(code)}`);
        code = generateEan13([code]); // taken — roll another
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) break; // free
        break; // offline etc.: keep candidate, server still enforces unique
      }
    }
    setValue("barcode", code, { shouldValidate: true, shouldDirty: true });
  }

  const categoryOptions = useMemo<ComboboxOption[]>(() => {
    const existing = new Set(categoryData?.categories ?? []);
    const generic = GENERIC_PRODUCT_CATEGORIES.map((c) => {
      const key = productCategoryKey(c);
      return key ? t(key) : c;
    });
    const all = Array.from(new Set([...existing, ...generic])).sort();
    // Recent categories first, the rest alphabetical.
    return orderByMru(all, prefs.mru.category, (c) => c).map((c) => ({
      value: c,
      label: c,
      recent: isRecent(c, prefs.mru.category),
    }));
  }, [categoryData, t, prefs.mru.category]);

  const unitOptions = useMemo<ComboboxOption[]>(() => {
    const units = UQC_UNITS.map((u) => {
      const key = unitNameKey(u.code);
      return { value: u.code, label: `${u.code} — ${key ? t(key) : u.name}`, recent: isRecent(u.code, prefs.mru.unit) };
    });
    // "No unit" stays pinned; recent units follow.
    return [{ value: "", label: t("productModal.unitNone") }, ...orderByMru(units, prefs.mru.unit, (u) => u.value)];
  }, [t, prefs.mru.unit]);

  const supplierOptions = useMemo<ComboboxOption[]>(() => {
    const list = (suppliers ?? []).map((sp) => ({
      value: String(sp.id),
      label: sp.name,
      recent: isRecent(String(sp.id), prefs.mru.supplier),
    }));
    return [{ value: "", label: t("productModal.none") }, ...orderByMru(list, prefs.mru.supplier, (o) => o.value)];
  }, [suppliers, t, prefs.mru.supplier]);

  // A remembered supplier that no longer exists must not stick invisibly.
  useEffect(() => {
    if (mode !== "add" || dirtyFields.supplierId || !suppliers) return;
    const current = getValues("supplierId");
    if (current != null && !suppliers.some((sp) => sp.id === current)) setValue("supplierId", null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, suppliers]);

  const taxChips = useMemo(
    () => orderByMru([...GST_RATES], prefs.mru.tax, (rate) => String(rate)),
    [prefs.mru.tax]
  );

  // Enter walks the marked fields in DOM (logical) order and submits from
  // the last one. An open combobox handles its own Enter (selects the
  // highlighted option, stopPropagation), so reaching here with a dropdown
  // open means nothing was highlighted and the typed value stands.
  function onFormKeyDown(e: React.KeyboardEvent<HTMLFormElement>) {
    if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
    const target = e.target as HTMLElement;
    if (target.tagName === "TEXTAREA" || target.tagName === "BUTTON") return;
    const field = target.closest<HTMLElement>("[data-entry-field]");
    if (!field) {
      // Variant-editor / image inputs: never let Enter submit by accident.
      if (target.tagName === "INPUT" || target.tagName === "SELECT") e.preventDefault();
      return;
    }
    const fields = [...(formRef.current?.querySelectorAll<HTMLElement>("[data-entry-field]") ?? [])].filter(
      (el) => !(el as HTMLInputElement).disabled && el.offsetParent !== null
    );
    const index = fields.indexOf(field);
    if (index < 0) return;
    const nextIndex = nextEntryIndex(index, fields.map((el) => (el as HTMLInputElement).disabled));
    const action = decideEnter({
      key: e.key,
      fieldKind: field.getAttribute("role") === "combobox" ? "combobox" : field.tagName === "SELECT" ? "select" : "text",
      dropdownOpen: field.dataset.dropdownOpen === "true",
      hasHighlight: false,
      isFinal: nextIndex === -1,
    });
    if (action === "advance") {
      e.preventDefault();
      const next = fields[nextIndex];
      next.scrollIntoView({ block: "nearest" });
      next.focus();
      if (next instanceof HTMLInputElement) next.select();
    } else if (action === "submit") {
      e.preventDefault();
      if (!submittingRef.current) formRef.current?.requestSubmit();
    }
  }

  const [showBarcodeImage, setShowBarcodeImage] = useState(false);
  const [cameraScannerOpen, setCameraScannerOpen] = useState(false);
  const [hsnSuggestions, setHsnSuggestions] = useState<TaxCodeSuggestion[]>([]);
  useEffect(() => {
    const query = hsnValue?.trim() ?? "";
    const handle = setTimeout(() => {
      if (!gst || query.length < 2) {
        setHsnSuggestions([]);
        return;
      }
      api
        .get<TaxCodeSuggestion[]>(`/masters/tax-codes/search?q=${encodeURIComponent(query)}`)
        .then(setHsnSuggestions)
        .catch(() => setHsnSuggestions([]));
    }, 250);
    return () => clearTimeout(handle);
  }, [gst, hsnValue]);

  return (
    <Modal title={mode === "edit" ? t("productModal.editTitle") : t("productModal.addTitle")} onClose={onClose} size="lg" closeOnBackdrop={false}>
      <form ref={formRef} data-enter-advance="off" onSubmit={(e) => void handleSubmit(onSubmit)(e)} onKeyDown={onFormKeyDown} noValidate className="flex flex-col gap-5">
        {productDraft && (
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-warning/50 bg-warning/10 px-4 py-2.5 text-sm" role="alert">
            <span className="font-medium text-foreground">{t("easy.productDraftFound", { name: String(productDraft.values.name ?? "") })}</span>
            <Button
              type="button"
              onClick={() => {
                reset(productDraft.values as never);
                setProductDraft(null);
              }}
            >
              {t("easy.draftContinue")}
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                clearProductDraft();
                setProductDraft(null);
              }}
            >
              {t("easy.draftDiscard")}
            </Button>
          </div>
        )}
        {autosaved && !productDraft && (
          <p className="text-xs font-medium text-success" role="status">{t("easy.saved")}</p>
        )}
        {savedName && (
          <p role="status" aria-live="polite" className="flex items-center gap-2 rounded-xl border border-success/30 bg-success/10 px-4 py-2.5 text-sm font-medium text-success">
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            {t("productModal.savedNext", { name: savedName })}
          </p>
        )}
        <ProductImageField src={imagePreview} onChange={(v) => { setChosenOnline(null); setNewImage(v); }} />
        {barcodeValue?.trim() && (
          <OnlineMatchPanel
            barcode={barcodeValue.trim()}
            current={{ name: nameValue ?? "", category: categoryValue ?? "", imageSrc: imagePreview }}
            onUseName={(v) => setValue("name", v, { shouldValidate: true, shouldDirty: true })}
            onUseCategory={(v) => setValue("category", v, { shouldDirty: true })}
            onUseImage={(url) => { setNewImage(undefined); setChosenOnline(url); }}
          />
        )}
        <section aria-label={t("productModal.barcodeSectionAria")} className="flex flex-col gap-2.5">
          <Field label={t("productModal.barcode")} entryField autoFocus={mode === "add"} error={errors.barcode?.message} {...register("barcode")} />
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="secondary" onClick={() => void generateBarcode()} title={t("productModal.generateBarcodeTitle")}>
              <BarcodeIcon className="h-4 w-4" aria-hidden="true" />
              {t("productModal.generateBarcode")}
            </Button>
            <Button type="button" variant="secondary" onClick={() => setCameraScannerOpen(true)} title={t("productModal.scanCameraTitle")}>
              <Camera className="h-4 w-4" aria-hidden="true" />
              {t("productModal.scanCamera")}
            </Button>
            <span className="text-xs text-foreground-muted">{t("productModal.noBarcodeHint")}</span>
          </div>
          {cameraScannerOpen && (
            <CameraScannerModal
              onClose={() => setCameraScannerOpen(false)}
              onScan={(code) => {
                setCameraScannerOpen(false);
                setValue("barcode", code, { shouldValidate: true, shouldDirty: true });
              }}
            />
          )}
          {barcodeValue?.trim() && (
            <div>
              <button
                type="button"
                onClick={() => setShowBarcodeImage((v) => !v)}
                className="text-sm font-medium text-brand hover:underline"
              >
                {showBarcodeImage ? t("productModal.hideBarcodeImage") : t("productModal.getBarcodeImage")}
              </button>
              {showBarcodeImage && (
                <div className="mt-3">
                  <BarcodeDownloadPanel value={barcodeValue.trim()} />
                </div>
              )}
            </div>
          )}
        </section>
        {canSeeNfs && (
          <div className="flex flex-col gap-1.5 rounded-xl border border-brand/30 bg-brand/5 p-4">
            <span className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <ScanBarcode className="h-4 w-4 text-brand" aria-hidden="true" />
              {t("productModal.nfsTitle")}
            </span>
            <p className="text-xs text-foreground/60">{t("productModal.nfsHint")}</p>
            <p className="font-mono text-base font-bold text-foreground">
              {mode === "edit" && product?.nfsCode ? product.nfsCode : reservedNfsCode || t("productModal.nfsAuto")}
            </p>
            {mode === "add" && (reservedCodes?.reserved.length ?? 0) > 0 && (
              <label className="flex flex-col gap-1 text-xs font-medium">
                {t("productModal.reservedNfs")}
                <select
                  data-entry-field
                  className="rounded-lg border border-border bg-surface px-3 py-2 text-sm hover:border-brand/50 focus:outline-none focus:ring-2 focus:ring-brand"
                  value={reservedNfsCode}
                  onChange={(e) => setReservedNfsCode(e.target.value)}
                >
                  <option value="">{t("productModal.reservedNfsNone")}</option>
                  {reservedCodes!.reserved.map((r) => (
                    <option key={r.nfsCode} value={r.nfsCode}>
                      {r.nfsCode}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        )}
        <Field label={t("productModal.productName")} entryField error={errors.name?.message} {...register("name")} />
          <div>
            <Field
              label={t("productModal.skuOptional")}
              entryField
              placeholder={t("productModal.skuPlaceholder")}
              error={errors.sku?.message}
              {...register("sku")}
            />
            <p className="mt-1 text-xs text-foreground/50">
              {t("productModal.skuHint")}
            </p>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Combobox
              label={t("productModal.category")}
              entryField
              freeText
              value={categoryValue ?? ""}
              options={categoryOptions}
              recentLabel={t("productModal.recent")}
              noMatchesLabel={t("productModal.noMatches")}
              onChange={(v) => setValue("category", v, { shouldDirty: true })}
            />
            <Combobox
              label={t("productModal.unit")}
              entryField
              value={unitValue ?? ""}
              options={unitOptions}
              recentLabel={t("productModal.recent")}
              noMatchesLabel={t("productModal.noMatches")}
              onChange={(v) => setValue("unit", v, { shouldDirty: true })}
            />
          </div>
          {gst && <Field label={t("productModal.hsn")} entryField list="hsn-options" {...register("hsn")} />}
          <datalist id="hsn-options">
            {hsnSuggestions.map((s) => (
              <option key={s.code} value={s.code}>
                {s.description}
              </option>
            ))}
          </datalist>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field
              label={t("productModal.purchasePrice")}
              entryField
              type="number"
              step="0.01"
              min={0}
              error={errors.purchasePrice?.message}
              {...register("purchasePrice", { valueAsNumber: true })}
            />
            <Field
              label={t("productModal.sellingPrice")}
              entryField
              type="number"
              step="0.01"
              min={0}
              error={errors.sellingPrice?.message}
              {...register("sellingPrice", { valueAsNumber: true })}
            />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-foreground">
              {t("productModal.standingDiscount")}
            </label>
            <div className="flex gap-2">
              <select
                data-entry-field
                aria-label={t("productModal.discountTypeAria")}
                className="rounded-lg border border-border bg-surface px-3 py-2.5 text-sm text-foreground hover:border-brand/50 focus:outline-none focus:ring-2 focus:ring-brand"
                {...register("discountType", { setValueAs: (v) => (v === "" ? null : v) })}
              >
                <option value="">{t("productModal.none")}</option>
                <option value="percent">%</option>
                <option value="amount">{sym}</option>
              </select>
              <input
                data-entry-field
                type="number"
                min={0}
                step="0.01"
                disabled={!discountType}
                placeholder={t("productModal.discountValuePlaceholder")}
                aria-label={t("productModal.discountValueAria")}
                className="w-full rounded-lg border border-border bg-surface px-3 py-2.5 text-sm text-foreground hover:border-brand/50 focus:outline-none focus:ring-2 focus:ring-brand disabled:opacity-50"
                {...register("discountValue", { valueAsNumber: true })}
              />
            </div>
            {errors.discountValue?.message && <p className="mt-1 text-sm text-danger">{errors.discountValue.message}</p>}
            {discountType && discountValue > 0 && (
              <p className="mt-1 text-xs text-success">{t("productModal.sellsAt", { amount: formatMoney(discountedPrice, sym) })}</p>
            )}
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {hasVariantDrafts ? (
              <div>
                <Field
                  label={t("productModal.stockQuantity")}
                  type="number"
                  value={variantStockTotal}
                  readOnly
                  disabled
                  className="opacity-60"
                />
                <p className="mt-1 text-xs text-foreground/60">{t("productModal.stockFromVariants")}</p>
              </div>
            ) : (
              <Field
                label={t("productModal.stockQuantity")}
                entryField
                type="number"
                min={0}
                step={1} inputMode="numeric"
                autoFocus={mode === "edit"}
                error={errors.stock?.message}
                {...register("stock", { valueAsNumber: true })}
              />
            )}
            {gst && (
              <Field
                label={t("productModal.gstRate")}
                entryField
                type="number"
                min={0}
                step="0.01"
                error={errors.taxRate?.message}
                {...register("taxRate", { valueAsNumber: true })}
              />
            )}
          </div>
          {gst && (
            <div className="flex flex-wrap gap-1.5">
              {taxChips.map((rate) => (
                <button
                  key={rate}
                  type="button"
                  aria-pressed={taxRate === rate}
                  onClick={() => setValue("taxRate", rate, { shouldValidate: true, shouldDirty: true })}
                  className={`rounded-full border px-2.5 py-1 text-xs font-medium transition-colors hover:border-brand hover:text-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${
                    taxRate === rate
                      ? "border-brand bg-brand text-brand-foreground"
                      : "border-border text-foreground/60 hover:bg-surface-muted"
                  }`}
                >
                  {rate}%
                </button>
              ))}
            </div>
          )}

          {shop?.serialTracking && (
            <fieldset className="flex flex-col gap-3 rounded-xl border border-border p-4">
              <legend className="px-1 text-sm font-semibold">{t("productModal.serialLegend")}</legend>
              <label className="flex items-start gap-2.5 text-sm">
                <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[var(--brand)]" {...register("trackSerial")} />
                <span><span className="font-medium">{t("productModal.askSerial")}</span><span className="block text-xs text-foreground-muted">{t("productModal.serialHint")}</span></span>
              </label>
              {trackSerial && <Field label={t("productModal.warrantyMonths")} entryField type="number" min={0} max={240} error={errors.warrantyMonths?.message} {...register("warrantyMonths", { valueAsNumber: true })} />}
            </fieldset>
          )}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label={t("productModal.reorderAt")} entryField type="number" min={0} step={1} inputMode="numeric" error={errors.reorderPoint?.message} {...register("reorderPoint", { valueAsNumber: true })} />
            <Combobox
              label={t("productModal.supplier")}
              entryField
              value={supplierValue == null ? "" : String(supplierValue)}
              options={supplierOptions}
              recentLabel={t("productModal.recent")}
              noMatchesLabel={t("productModal.noMatches")}
              onChange={(v) => setValue("supplierId", v === "" ? null : Number(v), { shouldDirty: true })}
            />
          </div>
          <VariantEditor value={variantDrafts} onChange={setVariantDrafts} />
          {mode === "add" && <p className="text-xs text-foreground/50">{t("productModal.enterHint")}</p>}
          <div className="sticky -bottom-5 -mx-5 -mb-5 flex flex-wrap items-center justify-end gap-3 border-t border-border-subtle bg-surface px-5 py-3">
            {mode === "add" && (
              <label className="mr-auto flex cursor-pointer items-center gap-2 text-sm text-foreground/80 hover:text-foreground">
                <input
                  type="checkbox"
                  checked={fastEntry}
                  onChange={(e) => setFastEntry(e.target.checked)}
                  className="h-4 w-4 accent-[var(--brand)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                />
                {t("productModal.fastEntry")}
              </label>
            )}
            <Button type="button" variant="secondary" onClick={onClose}>
              {savedName ? t("common.close") : t("productModal.cancel")}
            </Button>
            <Button type="submit" disabled={isSubmitting}>
              {mode === "edit" ? t("productModal.saveChanges") : t("productModal.addProduct")}
            </Button>
          </div>
        </form>
    </Modal>
  );
}
