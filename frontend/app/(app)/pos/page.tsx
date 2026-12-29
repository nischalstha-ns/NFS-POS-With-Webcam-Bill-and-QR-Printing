"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useQuery } from "@tanstack/react-query";
import { Camera, Minus, Plus, ScanBarcode, Trash2, Search, Repeat, CheckCircle2, X, Monitor, Pause, Scale, Smartphone, Hash, Volume2, VolumeX, ShoppingCart, User, Percent, Wallet, StickyNote } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { ReceiptActions } from "@/components/ReceiptActions";
import { ReturnPanel, type ReturnDraftLine } from "@/components/ReturnPanel";
import { CameraScannerModal } from "@/components/CameraScannerModal";
import { MobileScannerPanel } from "@/components/MobileScannerPanel";
import { MobileScannerListener } from "@/components/pos/MobileScannerListener";
import { useBarcodeScanner } from "@/hooks/useBarcodeScanner";
import { useShopSettings } from "@/hooks/useShopSettings";
import { useToast } from "@/components/Toast";
import { useTranslation } from "@/components/I18nProvider";
import { usePasswordConfirm } from "@/components/PasswordConfirm";
import { api, ApiError, describeApiError } from "@/lib/api";
import type { Paginated } from "@/lib/pagination";
import { formatMoney, round2, currencySymbolOf } from "@/lib/format";
import { openReceiptPrint } from "@/lib/print";
import { effectivePrice, quoteSale } from "@/lib/quote";
import { buyerDetailsError } from "@/lib/nepalBilling";
import { postDisplay } from "@/lib/display";
import { paymentSoundEnabled, playPaymentConfirmation, playScanFeedback, scanBeepEnabled, setPaymentSoundEnabled, setScanBeepEnabled } from "@/lib/paymentSound";
import { transition, isReviewState, isPaymentState, type CheckoutEvent, type CheckoutState } from "@/lib/checkoutMachine";
import { clearCartDraft, hasDraftContent, loadCartDraft, revalidateCart, saveCartDraft } from "@/lib/cartDraft";
import { shouldIgnoreDuplicateScan, type LastScan } from "@/lib/scanDetector";
import { productImageSrc } from "@/lib/productImage";
import { PaymentReview } from "@/components/pos/PaymentReview";
import { PaymentStep } from "@/components/pos/PaymentStep";
import { CheckoutSidebar, CheckoutSection } from "@/components/pos/CheckoutSidebar";
import { DEFAULT_LAYOUT_PREFS, isDrawerViewport, layoutStorageKey, parseLayoutPrefs, serializeLayoutPrefs, toggleSection, type CheckoutSectionId, type PosLayoutPrefs } from "@/lib/posLayout";
import { useMe } from "@/hooks/useAuth";
import { resolveScan } from "@/lib/scanResolve";
import { readScaleKg, scaleSupported } from "@/lib/scale";
import { SerialPrompt } from "@/components/pos/SerialPrompt";
import { VariantPicker } from "@/components/pos/VariantPicker";
import { ProductGrid } from "@/components/pos/ProductGrid";
import { HeldCartsPanel } from "@/components/HeldCartsPanel";
import { defaultHoldName, holdCart, type HeldCart, type ResumedLine } from "@/lib/heldCarts";
import { variantLabel } from "@/lib/variants";
import { CustomerDisplayLink } from "@/components/pos/CustomerDisplayLink";
import { TerminalCharge } from "@/components/pos/TerminalCharge";
import { advancedEnabled, showTerminalWidget, tx } from "@/lib/advanced";
import { ShareActions } from "@/components/pos/ShareActions";
import { paymentMethodKey } from "@/lib/enumLabels";
import { enabledNepalPayments, isNepalMethod, METHOD_FKEY, PAYMENT_FKEYS, paymentMethodForFKey, paymentMethodsFor, tenderMethodsFor } from "@/lib/nepalPayments";
import { UdharoPanel } from "@/components/pos/UdharoPanel";
import { decideUdharoContinue, udharoState } from "@/lib/udharo";
import { displayStock, exactCodeMatch } from "@/lib/posGrid";
import { NepalQrPanel } from "@/components/pos/NepalQrPanel";
import { EntityAvatar, customerPhotoSrc } from "@/components/EntityAvatar";
import { ProductImageField } from "@/components/ProductImageField";
import { FaceRecognizeModal } from "@/components/pos/FaceRecognizeModal";
import type { CartItem, Customer, Invoice, PaymentMethod, Product, ProductVariant, TenderMethod } from "@/lib/types";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useRovingNavigation } from "@/hooks/useKeyboard";
import { settleBill } from "@/lib/settle";
import { decideCashEnter, fullPaidAmount } from "@/lib/paymentEnter";
import {
  clampHighlight,
  decideCartKey,
  decideSearchKey,
  firstEnabledIndex,
  focusIndexAfterRemoval,
  lastEnabledIndex,
  nextCartIndex,
  nextHighlight,
  qtyStep,
  shouldConfirmRemove,
} from "@/lib/posKeyboard";
import { queryKeys } from "@/lib/queryKeys";

const FRACTIONAL_UNITS = ["KGS", "GMS", "LTR", "MLT", "MTR", "CMS", "SQM", "CBM"];
const isFractional = (p: Product) => !p.trackSerial && !!p.unit && FRACTIONAL_UNITS.includes(p.unit.toUpperCase());
const r3 = (n: number) => Math.round(n * 1000) / 1000;
// Cart line identity: same product in two sizes/colors is two lines.
const cartKey = (i: CartItem) => `${i.product.id}:${i.variant?.id ?? 0}`;
type PosSearchResult = Product & { matchKind?: string; variantId?: number };

export default function PosPage() {
  const { data: shop } = useShopSettings();
  const { show } = useToast();
  const { t } = useTranslation();
  const { withPasswordConfirm } = usePasswordConfirm();
  const queryClient = useQueryClient();

  const [cart, setCart] = useState<CartItem[]>([]);
  const [customer, setCustomer] = useState<Customer | null>(null);
  // Optional photo for a NEW customer typed at POS (saved on creation).
  const [customerPhoto, setCustomerPhoto] = useState<string | null>(null);
  const [faceOpen, setFaceOpen] = useState(false);
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [duePaid, setDuePaid] = useState("");
  const [returnLines, setReturnLines] = useState<ReturnDraftLine[]>([]);
  const [refundMode, setRefundMode] = useState<"CASH" | "CREDIT">("CASH");
  // Exchange phone-scan mode: paired-phone scans go to Exchange/Return
  // instead of the cart while ON (toggled in the exchange section).
  const [exchangePhoneScan, setExchangePhoneScan] = useState(false);
  const [exchangePhoneCode, setExchangePhoneCode] = useState<{ code: string; seq: number } | null>(null);
  const [useCredit, setUseCredit] = useState(false);
  const [discountType, setDiscountType] = useState<"percent" | "amount" | null>(null);
  const [discountValue, setDiscountValue] = useState(0);
  const [pointsRedeemed, setPointsRedeemed] = useState(0);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("CASH");
  // Udharo (F7): optional part paid now (empty = full due) + its tender.
  const [udharoAmountPaid, setUdharoAmountPaid] = useState("");
  const [udharoPaidMethod, setUdharoPaidMethod] = useState<TenderMethod>("CASH");
  const customerPhoneRef = useRef<HTMLInputElement>(null);
  const [displayLinkOpen, setDisplayLinkOpen] = useState(false);
  const [soundOn, setSoundOn] = useState(true);
  useEffect(() => { queueMicrotask(() => setSoundOn(paymentSoundEnabled())); }, []);
  const [beepOn, setBeepOn] = useState(true);
  useEffect(() => { queueMicrotask(() => setBeepOn(scanBeepEnabled())); }, []);
  // Step-wise checkout state machine (lib/checkoutMachine.ts, audit 42):
  // Step 1 products (scan/search Enter adds) -> Step 2 cart review ->
  // Step 3 payment method/amount -> Step 4 confirm review. Enter advances
  // exactly one step, Backspace/Esc goes back one step preserving
  // everything, final Enter submits exactly once.
  const [checkoutState, setCheckoutState] = useState<CheckoutState>("IDLE");
  const checkoutStateRef = useRef<CheckoutState>("IDLE");
  const dispatch = useCallback((event: CheckoutEvent) => {
    const next = transition(checkoutStateRef.current, event);
    checkoutStateRef.current = next.state;
    setCheckoutState(next.state);
    return next;
  }, []);
  const reviewVisible = isReviewState(checkoutState) || checkoutState === "PAYMENT_PROCESSING";
  const paymentVisible = isPaymentState(checkoutState);
  // Checkout sidebar layout prefs (audit 44): width/collapsed/sections,
  // persisted per user. Layout only — never touches checkout state.
  const { data: me } = useMe();
  const [layout, setLayout] = useState<PosLayoutPrefs>(DEFAULT_LAYOUT_PREFS);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const layoutReadyRef = useRef(false);
  useEffect(() => {
    if (!me) return;
    queueMicrotask(() => {
      setLayout(parseLayoutPrefs(localStorage.getItem(layoutStorageKey(me.id))));
      layoutReadyRef.current = true;
    });
  }, [me]);
  useEffect(() => {
    if (layoutReadyRef.current && me)
      localStorage.setItem(layoutStorageKey(me.id), serializeLayoutPrefs(layout));
  }, [layout, me]);
  const toggleCheckoutSection = (id: CheckoutSectionId) =>
    setLayout((prev) => ({ ...prev, sections: toggleSection(prev.sections, id) }));
  // Shown when Enter is pressed with an empty cart: never opens payment.
  const [emptyHint, setEmptyHint] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [reviewEntryActive, setReviewEntryActive] = useState(false);
  const [lastScan, setLastScan] = useState<{ product: Product; variant?: ProductVariant; quantity: number } | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const lastScanRef = useRef<LastScan | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const focusSearch = useCallback(() => {
    requestAnimationFrame(() => searchInputRef.current?.focus());
  }, []);
  const [splitAmounts, setSplitAmounts] = useState<Record<TenderMethod, string>>({ CASH: "", CARD: "", ESEWA: "", FONEPAY: "", QR: "" });
  const [draftRestored, setDraftRestored] = useState(false);
  const draftReadyRef = useRef(false);
  const checkoutKeyRef = useRef<{ key: string; fingerprint: string } | null>(null);
  const [checkoutKeyState, setCheckoutKeyState] = useState<{ key: string; fingerprint: string } | null>(null);
  const checkoutInFlightRef = useRef(false);
  const [amountPaid, setAmountPaid] = useState("");
  const [isCheckingOut, setIsCheckingOut] = useState(false);
  const [completedSale, setCompletedSale] = useState<{ id: number; invoiceNumber: string; totalAmount: number } | null>(
    null
  );
  const [cameraScannerOpen, setCameraScannerOpen] = useState(false);
  const [mobileScannerOpen, setMobileScannerOpen] = useState(false);
  const [serialFor, setSerialFor] = useState<Product | null>(null);
  const [variantFor, setVariantFor] = useState<Product | null>(null);
  const [gstin, setGstin] = useState("");
  const [buyerPan, setBuyerPan] = useState("");
  const [buyerAddress, setBuyerAddress] = useState("");
  const [billNote, setBillNote] = useState("");
  const [payCurrency, setPayCurrency] = useState("");
  const [terminalPaymentId, setTerminalPaymentId] = useState<string | null>(null);
  const [scaleBusy, setScaleBusy] = useState<number | null>(null);
  const { data: fx } = useQuery({ queryKey: queryKeys.fx, queryFn: () => api.get<{ base: string; rates: Record<string, number> }>("/payments/fx"), staleTime: 60_000 });
  const fxCodes = Object.keys(fx?.rates ?? {});
  const fxRate = payCurrency && fx?.rates[payCurrency] ? fx.rates[payCurrency] : 0;

  // Manual add — the fallback for when the barcode scanner isn't working: type
  // a product name or barcode and pick from the matches. Debounced so we don't
  // hit the API on every keystroke; setState lives in the timeout callback (not
  // the effect body) to satisfy the React Compiler lint rules.
  const [manualQuery, setManualQuery] = useState("");
  const { ref: customerListNavRef, onKeyDown: customerListNavKeyDown } = useRovingNavigation({ itemSelector: "button", orientation: "vertical", manageTabIndex: false });
  const { ref: paymentGroupNavRef, onKeyDown: paymentGroupNavKeyDown } = useRovingNavigation({ itemSelector: "button", orientation: "horizontal", manageTabIndex: false });
  // Report 62: typing filters the ProductGrid itself — no suggestions
  // dropdown overlaying the products. The grid reports its visible cards;
  // the highlight lives on a card, arrows move it, Enter adds it.
  // -1 = nothing highlighted yet (empty query): Enter then advances one
  // step instead of adding a product nobody chose.
  const [highlight, setHighlight] = useState(-1);
  const [gridResults, setGridResults] = useState<Product[]>([]);
  const cartRowRefs = useRef<(HTMLTableRowElement | null)[]>([]);
  const [cartFocusIdx, setCartFocusIdx] = useState(0);
  const searchResults = gridResults;
  const searchDisabled = searchResults.map(
    (prod) => displayStock(prod) <= 0 && !shop?.allowNegativeStock
  );
  // Derived, never stale: typing defaults to the first enabled card;
  // a shrinking grid cannot leave the highlight past the list/disabled.
  const activeHighlight = clampHighlight(
    highlight < 0 && manualQuery.trim() ? 0 : highlight,
    searchResults.length,
    searchDisabled
  );
  const activeCartIdx = cart.length ? Math.min(Math.max(cartFocusIdx, 0), cart.length - 1) : -1;
  useEffect(() => { focusSearch(); }, [focusSearch]);

  const sym = currencySymbolOf(shop);
  const money = useCallback((n: number) => formatMoney(n, sym), [sym]);

  const quote = useMemo(
    () => quoteSale({ cart, discountType, discountValue, pointsRedeemed, settings: shop }),
    [cart, discountType, discountValue, pointsRedeemed, shop]
  );

  // Old due the cashier is folding into this bill (capped at what's owed).
  const dueToClear = customer ? Math.min(Math.max(0, Number(duePaid) || 0), customer.totalDue) : 0;

  // Returns queued on this bill and their refund value.
  const returnTotal = round2(returnLines.reduce((s, l) => s + l.refundAmount, 0));
  const creditAvail = customer?.creditBalance ?? 0;
  // Nepal methods the admin enabled in Settings > Payments (disabled = hidden).
  const nepalMethods = useMemo(() => enabledNepalPayments(shop), [shop]);
  const tenderMethods = useMemo<TenderMethod[]>(
    () => tenderMethodsFor(nepalMethods.map((c) => c.method)),
    [nepalMethods]
  );
  const selectedNepal = isNepalMethod(paymentMethod)
    ? nepalMethods.find((c) => c.method === paymentMethod)
    : undefined;
  const methodLabel = (m: PaymentMethod) => {
    const nepal = nepalMethods.find((c) => c.method === m);
    if (nepal) return nepal.label;
    const key = paymentMethodKey(m);
    return key ? t(key) : m;
  };
  const splitPayments =
    paymentMethod === "SPLIT"
      ? tenderMethods
          .map((m) => ({ method: m, amount: Number(splitAmounts[m]) || 0 }))
          .filter((x) => x.amount > 0)
      : undefined;
  const { creditUse, duePaidFinal, changeDue, refundValue, collectTotal, shortNow, splitValid, splitRemaining, dueNow } = settleBill({
    saleTotal: quote.total,
    returnTotal,
    creditAvail,
    useCredit,
    dueToClear,
    paymentMethod,
    amountPaid: paymentMethod === "UDHARO" ? udharoAmountPaid : amountPaid,
    payments: splitPayments,
  });
  // Existing due excluding the part folded into this bill (already inside
  // collectTotal) — the base for udharo projected-balance / limit warnings.
  const existingDue = customer ? Math.max(0, customer.totalDue - dueToClear) : 0;
  const udharo =
    paymentMethod === "UDHARO"
      ? udharoState({
          collectTotal,
          amountPaid: udharoAmountPaid,
          hasCustomer: Boolean(customer),
          existingDue,
          creditLimit: customer?.creditLimit,
        })
      : null;

  // Open + focus the sidebar customer picker (drawer on small screens).
  const focusCustomerPicker = useCallback(() => {
    setLayout((prev) =>
      prev.sections.customer ? prev : { ...prev, sections: { ...prev.sections, customer: true } }
    );
    if (isDrawerViewport(window.innerWidth)) setDrawerOpen(true);
    requestAnimationFrame(() => customerPhoneRef.current?.focus());
  }, []);
  const selectPaymentMethod = useCallback(
    (m: PaymentMethod, opts?: { focusCustomer?: boolean }) => {
      setPaymentMethod(m);
      if (m !== "CARD") setTerminalPaymentId(null);
      // Udharo without a customer: plain message shows in place; on the
      // main screen also take the cashier straight to the customer picker.
      if (m === "UDHARO" && !customer && opts?.focusCustomer) focusCustomerPicker();
    },
    [customer, focusCustomerPicker]
  );

  const addToCart = useCallback(
    (product: Product, serial?: string, variant?: ProductVariant, unitCode?: string) => {
      setCompletedSale(null);
      // Size/color products must pick a variant first (unless the scan
      // already identified one via its variant barcode).
      if (product.variants && product.variants.length > 0 && !variant) {
        setVariantFor(product);
        return;
      }
      // Serial/IMEI-tracked products are added by unit: scanning an IMEI adds
      // that exact unit; scanning the model's barcode asks for the IMEI(s).
      const asksSerial = Boolean(shop?.serialTracking && product.trackSerial);
      if (asksSerial && !serial) {
        setSerialFor(product);
        return;
      }
      const key = `${product.id}:${variant?.id ?? 0}`;
      const stockCap = variant ? variant.stock : product.stock;
      setCart((prev) => {
        const existing = prev.find((item) => cartKey(item) === key);
        if (unitCode) {
          // Unique piece QR: reserved in this cart; same unit twice blocked.
          if (prev.some((i) => i.unitCodes?.includes(unitCode))) {
            show(t("pos.unitAlreadyInCart", { code: unitCode }), "error");
            return prev;
          }
          if (!existing) return [...prev, { product, variant, quantity: 1, unitCodes: [unitCode] }];
          if (!shop?.allowNegativeStock && existing.quantity + 1 > stockCap + 1e-9) {
            show(t("pos.onlyInStock", { count: r3(stockCap), name: product.name }), "error");
            return prev;
          }
          return prev.map((i) => (cartKey(i) === key ? { ...i, quantity: i.quantity + 1, unitCodes: [...(i.unitCodes ?? []), unitCode] } : i));
        }
        if (asksSerial && serial) {
          if (existing?.serials?.includes(serial)) {
            show(t("pos.serialAlready", { serial }), "error");
            return prev;
          }
          if (!existing) return [...prev, { product, variant, quantity: 1, serials: [serial] }];
          return prev.map((i) => (cartKey(i) === key ? { ...i, quantity: i.quantity + 1, serials: [...(i.serials ?? []), serial] } : i));
        }
        if (!existing) {
          if (!shop?.allowNegativeStock && stockCap < 1 - 1e-9) {
            show(t("pos.onlyInStock", { count: r3(stockCap), name: product.name }), "error");
            return prev;
          }
          return [...prev, { product, variant, quantity: 1 }];
        }
        if (!shop?.allowNegativeStock && existing.quantity + 1 > stockCap + 1e-9) {
          show(t("pos.onlyInStock", { count: r3(stockCap), name: product.name }), "error");
          return prev;
        }
        return prev.map((item) => (cartKey(item) === key ? { ...item, quantity: r3(item.quantity + 1) } : item));
      });
      setScanError(null);
      setLastScan((prev) => ({
        product,
        variant,
        quantity:
          prev && prev.product.id === product.id && (prev.variant?.id ?? 0) === (variant?.id ?? 0)
            ? prev.quantity + 1
            : 1,
      }));
      playScanFeedback(true);
      setEmptyHint(false);
      dispatch({ type: "PRODUCT_ADDED" });
    },
    [show, shop?.allowNegativeStock, shop?.serialTracking, t, dispatch]
  );

  const handleScan = useCallback(
    async (code: string) => {
      const now = performance.now();
      if (shouldIgnoreDuplicateScan(code, now, lastScanRef.current)) return;
      lastScanRef.current = { code, time: now };
      // One lookup resolves a barcode or an external SKU.
      let scannedVariant: ProductVariant | undefined;
      let scannedUnit: string | undefined;
      const r = await resolveScan<Product, Customer>(code, {
        product: async (c) => {
          const res = await api.get<{ type: "product"; product: Product; variantId?: number; unitCode?: string }>(
            `/products/scan/${encodeURIComponent(c)}`
          );
          if (res.variantId) scannedVariant = res.product.variants?.find((v) => v.id === res.variantId);
          scannedUnit = res.unitCode;
          return res.product;
        },
        customerByCard: (c) => api.get<Customer>(`/customers/by-card/${encodeURIComponent(c)}`),
      });
      if (r.type === "product") addToCart(r.product, undefined, scannedVariant, scannedUnit);
      else if (r.type === "customer") {
        setCustomer(r.customer);
        setCustomerName(r.customer.name);
        setCustomerPhone(r.customer.phone);
        if (r.customer.panNumber) setBuyerPan(r.customer.panNumber);
        if (r.customer.address) setBuyerAddress(r.customer.address);
        show(t("pos.pointsToast", { name: r.customer.name, points: r.customer.loyaltyPoints }), "success");
      } else {
        // Invalid code: clear error, cart untouched.
        const msg = r.type === "unmatched" ? t("pos.nothingMatches") : r.message !== "Lookup failed" ? r.message : t("pos.lookupFailed");
        setScanError(msg);
        playScanFeedback(false);
      }
    },
    [addToCart, show, t]
  );

  async function lookupCustomer(phoneOverride?: string) {
    const phone = (phoneOverride ?? customerPhone).trim();
    if (!phone) return;
    try {
      const c = await api.get<Customer>(`/customers/phone/${encodeURIComponent(phone)}`);
      setCustomer(c);
      setCustomerName(c.name);
      if (c.panNumber) setBuyerPan(c.panNumber);
      if (c.address) setBuyerAddress(c.address);
      setDuePaid("");
      show(t("pos.pointsToast", { name: c.name, points: c.loyaltyPoints }), "success");
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setCustomer(null);
        show(t("pos.newCustomer"), "info");
      } else {
        show(t("pos.customerLookupFailed"), "error");
      }
    }
  }

  // A return is often the FIRST thing typed on a bill — the cashier may
  // never touch the phone field at all. Without this, "Store credit" and
  // "Use store credit" stay silently disabled (no customer attached) and
  // look like the app just isn't responding to the click.
  function onReturnInvoiceFound(info: { customerPhone: string | null; customerName: string }) {
    if (!info.customerPhone) return;
    setCustomerPhone(info.customerPhone);
    setCustomerName(info.customerName);
    if (customer?.phone !== info.customerPhone) lookupCustomer(info.customerPhone);
  }

  const resetSale = () => {
    setCart([]);
    setCustomer(null);
    setCustomerName("");
    setCustomerPhone("");
    setCustomerPhoto(null);
    setDuePaid("");
    setReturnLines([]);
    setRefundMode("CASH");
    setUseCredit(false);
    setDiscountType(null);
    setDiscountValue(0);
    setPointsRedeemed(0);
    setPaymentMethod("CASH");
    setUdharoAmountPaid("");
    setUdharoPaidMethod("CASH");
    setAmountPaid("");
    setGstin("");
    setBuyerPan("");
    setBuyerAddress("");
    setBillNote("");
    setPayCurrency("");
    setTerminalPaymentId(null);
    setSplitAmounts({ CASH: "", CARD: "", ESEWA: "", FONEPAY: "", QR: "" });
    setLastScan(null);
    setScanError(null);
    setReviewError(null);
    setReviewEntryActive(false);
    checkoutKeyRef.current = null;
    setCheckoutKeyState(null);
    clearCartDraft();
    setDraftRestored(false);
  };

  // A bill is submittable if it sells something, returns something, or
  // collects a previous due — the last case lets a customer walk in only to
  // pay off their udhaar, with no purchase, straight from the register.
  const focusCartRow = useCallback((idx: number) => {
    setCartFocusIdx(idx);
    requestAnimationFrame(() => cartRowRefs.current[idx]?.focus());
  }, []);

  const canFinalize = cart.length > 0 || returnLines.length > 0 || dueToClear > 0;

  const finalizeSale = useCallback(async (amountPaidOverride?: string) => {
    const effectiveAmountPaid = amountPaidOverride ?? amountPaid;
    if (!canFinalize || isCheckingOut || checkoutInFlightRef.current) return;
    // Udharo needs a customer and paid-now may not exceed the bill; the
    // credit limit itself is the server's call (409 surfaces as reviewError).
    if (paymentMethod === "UDHARO") {
      const u = udharoState({
        collectTotal,
        amountPaid: udharoAmountPaid,
        hasCustomer: Boolean(customer),
        existingDue: customer ? Math.max(0, customer.totalDue - dueToClear) : 0,
        creditLimit: customer?.creditLimit,
      });
      if (!u.valid) {
        setReviewError(t(u.errors.includes("customerRequired") ? "pos.udharoNeedsCustomer" : "pos.udharoOverpaid"));
        return;
      }
    }
    checkoutInFlightRef.current = true;
    // Nepal VAT buyer rule (server enforces the same): >= Rs 10,000 needs
    // buyer name + address + PAN; a PAN once entered needs name + address.
    const buyerErr = buyerDetailsError({
      vatRegistered: Boolean(shop?.vatRegistered),
      total: quote.total,
      buyerName: customerName,
      buyerAddress,
      buyerPan,
    });
    if (buyerErr) {
      checkoutInFlightRef.current = false;
      show(t(buyerErr === "fullInvoice" ? "pos.buyerErrorFull" : buyerErr === "panNeedsDetails" ? "pos.buyerErrorPanDetails" : "pos.buyerErrorPanInvalid"), "error");
      return;
    }
    setIsCheckingOut(true);
    try {
      // Group the flat return lines back by their original invoice.
      const returnsPayload = Object.values(
        returnLines.reduce(
          (acc, l) => {
            (acc[l.invoiceId] ??= { invoiceId: l.invoiceId, items: [] }).items.push({
              invoiceItemId: l.invoiceItemId,
              quantity: l.quantity,
              refundAmount: l.refundAmount,
              ...(l.unitCodes?.length ? { unitCodes: l.unitCodes } : {}),
              ...(l.condition ? { condition: l.condition } : {}),
            });
            return acc;
          },
          {} as Record<number, { invoiceId: number; items: { invoiceItemId: number; quantity: number; refundAmount: number; unitCodes?: string[]; condition?: "GOOD" | "DAMAGED" }[] }>
        )
      );

      // Idempotency: one key per bill content. A retry after a lost
      // response reuses it (server returns the original invoice, stock
      // deducted once); editing the bill mints a fresh key.
      const fingerprint = JSON.stringify({ cart: cart.map((i) => [i.product.id, i.variant?.id ?? 0, i.quantity, i.discountType ?? null, i.discountValue ?? 0, i.unitCodes ?? []]), returnLines, customerPhone, discountType, discountValue, paymentMethod, amountPaid: effectiveAmountPaid, udharoAmountPaid, udharoPaidMethod, splitPayments, dueToClear, creditUse, pointsRedeemed, refundMode, gstin, buyerPan, buyerAddress, billNote, payCurrency, terminalPaymentId });
      if (!checkoutKeyRef.current || checkoutKeyRef.current.fingerprint !== fingerprint) {
        checkoutKeyRef.current = {
          key: `pos-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`,
          fingerprint,
        };
        setCheckoutKeyState(checkoutKeyRef.current);
      }
      const submitCheckout = (confirmPassword?: string, exchangeOverride = false) =>
        api.post<Invoice>("/invoices", {
          checkoutKey: checkoutKeyRef.current!.key,
          ...(splitPayments ? { payments: splitPayments } : {}),
          customerName,
          customerPhone,
          items: cart.map((item) => ({ productId: item.product.id, quantity: item.quantity, ...(item.variant ? { variantId: item.variant.id } : {}), ...(item.serials?.length ? { serials: item.serials } : {}), ...(item.unitCodes?.length ? { unitCodes: item.unitCodes } : {}), ...(item.discountType && item.discountValue ? { discountType: item.discountType, discountValue: item.discountValue } : {}) })),
          discountType,
          discountValue: Number(discountValue) || 0,
          pointsRedeemed: Number(pointsRedeemed) || 0,
          // Split allocations replace paymentMethod server-side (stored as
          // SPLIT); the enum itself only accepts single methods.
          paymentMethod: paymentMethod === "SPLIT" ? "CASH" : paymentMethod,
          amountPaid:
            paymentMethod === "SPLIT"
              ? Number(splitAmounts.CASH) || 0
              : paymentMethod === "UDHARO"
                ? Number(udharoAmountPaid) || 0
                : paymentMethod === "CASH"
                  ? payCurrency && fxRate
                    ? round2((Number(effectiveAmountPaid) || 0) * fxRate)
                    : Number(effectiveAmountPaid) || 0
                  : 0,
          ...(paymentMethod === "UDHARO" && (Number(udharoAmountPaid) || 0) > 0
            ? { udharoPaidMethod }
            : {}),
          ...(gstin.trim() ? { customerGstin: gstin.trim().toUpperCase() } : {}),
          ...(buyerPan.trim() ? { customerPan: buyerPan.trim() } : {}),
          ...(buyerAddress.trim() ? { customerAddress: buyerAddress.trim() } : {}),
          ...(!customer && customerPhoto ? { customerImage: customerPhoto } : {}),
          ...(billNote.trim() ? { note: billNote.trim().slice(0, 500) } : {}),
          ...(payCurrency && fxRate ? { payCurrency } : {}),
          ...(terminalPaymentId ? { terminalPaymentId } : {}),
          duePaid: dueToClear,
          returns: returnsPayload,
          refundMode,
          creditApplied: creditUse,
          confirmPassword,
          ...(exchangeOverride ? { exchangeOverride: true } : {}),
        });

      // A return/refund needs the password re-confirmed (see backend's
      // requirePasswordConfirm on POST /invoices) — a plain sale does not,
      // so this only prompts when returnsPayload actually has lines in it.
      const attempt = (exchangeOverride = false) =>
        returnsPayload.length > 0
          ? withPasswordConfirm(t("pos.passwordPrompt"), (confirmPassword) => submitCheckout(confirmPassword, exchangeOverride))
          : submitCheckout(undefined, exchangeOverride);
      let invoice: Invoice | null | undefined;
      try {
        invoice = await attempt();
      } catch (err) {
        // Exchange validity (Phase A): expired exchange is blocked with a
        // clear message; only an admin may allow it anyway (password again).
        const expired = err instanceof ApiError && err.code === "EXCHANGE_VALIDITY_EXPIRED";
        if (!expired || me?.role !== "admin") throw err;
        const days = shop?.exchangeValidityDays ?? 7;
        if (!window.confirm(`${t("pos.exchangeExpired", { days })}\n${t("pos.exchangeOverride")}`)) throw err;
        invoice = await attempt(true);
      }
      if (!invoice) {
        dispatch({ type: "PASSWORD_CANCELLED" }); // back to review, cart intact
        return;
      }

      const parts = [`${invoice.invoiceNumber} · ${money(invoice.totalAmount)}`];
      if (invoice.previousDuePaid > 0) parts.push(t("pos.dueClearedPart", { amount: money(invoice.previousDuePaid) }));
      if (invoice.paymentMethod === "UDHARO" && invoice.dueAmount > 0)
        parts.push(t("pos.udharoDuePart", { amount: money(invoice.dueAmount) }));
      if (invoice.refundValue > 0)
        parts.push(t("pos.refundedPart", { amount: money(invoice.refundValue), mode: invoice.refundMode === "CREDIT" ? t("pos.storeCredit") : t("pos.cash") }));
      show(`${t("pos.done")} — ${parts.join(" · ")}`, "success");
      queryClient.invalidateQueries({ queryKey: queryKeys.products });
      queryClient.invalidateQueries({ queryKey: ["invoices"] });
      queryClient.invalidateQueries({ queryKey: queryKeys.customers });
      setCompletedSale({ id: invoice.id, invoiceNumber: invoice.invoiceNumber, totalAmount: invoice.totalAmount });
      const paidCash =
        invoice.paymentMethod === "CASH" ||
        (invoice.payments ?? []).some((x) => x.method === "CASH" && x.amount > 0) ||
        (paymentMethod === "UDHARO" && udharoPaidMethod === "CASH" && (Number(udharoAmountPaid) || 0) > 0);
      dispatch({ type: "SUBMIT_SUCCEEDED" });
      // Soundbox-style confirmation: chime for every sale, spoken for non-cash.
      playPaymentConfirmation(`${money(invoice.totalAmount)}`, !paidCash);
      resetSale();
      focusSearch();
      // Cash sale + a drawer on the receipt printer: kick it open (best effort).
      if (paidCash && shop?.cashDrawer && shop.autoPrintMethod !== "usb") api.post("/print/drawer").catch(() => {});
      if (shop?.autoPrintReceipt) {
        if (shop.autoPrintMethod === "usb") {
          // Send straight to the USB thermal printer — a plain async request,
          // NOT the modal window.print() dialog. On a Debian till with no
          // browser-configured printer that dialog has nothing to open and
          // freezes the screen after every sale (which showed up as checkout
          // "hanging", especially on store-credit/refund bills); the USB path
          // has no dialog to hang on. Fire-and-forget with a toast on failure
          // so a printer problem never blocks the next customer.
          api.post(`/print/${invoice.id}/usb`).catch((err) =>
            show(err instanceof ApiError ? err.message : t("pos.autoPrintFail"), "error")
          );
        } else {
          // Deferred one tick so the "Sale complete" card is definitely
          // painted before the OS print dialog opens — window.print() is
          // modal in most browsers and pauses the tab, which otherwise can
          // read as the app having frozen mid-checkout instead of having
          // already finished.
          setTimeout(() => openReceiptPrint(invoice.id), 0);
        }
      }
    } catch (err) {
      // Failure preserves cart + review so the cashier can retry safely
      // (same checkoutKey: a lost-response retry cannot double-bill).
      const msg = describeApiError(err, t("pos.checkoutFailed"));
      setReviewError(msg);
      dispatch({ type: "SUBMIT_FAILED" });
    } finally {
      checkoutInFlightRef.current = false;
      setIsCheckingOut(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quote.total, shop?.vatRegistered, gstin, buyerPan, buyerAddress, billNote, payCurrency, fxRate, terminalPaymentId, shop?.cashDrawer, cart, returnLines, refundMode, creditUse, customerName, customerPhone, discountType, discountValue, pointsRedeemed, paymentMethod, amountPaid, udharoAmountPaid, udharoPaidMethod, customer, collectTotal, splitAmounts, splitPayments, dueToClear, canFinalize, isCheckingOut, queryClient, show, withPasswordConfirm, shop?.autoPrintReceipt, shop?.autoPrintMethod, t, dispatch, focusSearch]);

  // Enter / Continue: advance exactly one step. Empty bill only shows the
  // scan-to-begin hint; invalid split blocks Step 3 -> 4 in place.
  const advanceCheckout = useCallback(() => {
    let state = checkoutStateRef.current;
    // Continue clicked while a search query is still typed (state
    // PRODUCT_SEARCH): ADVANCE is a no-op there, which made Continue look
    // dead (reported with Udharo selected). End the search first, then
    // advance exactly one step like every other Continue press.
    if (state === "PRODUCT_SEARCH" && canFinalize) {
      dispatch({ type: "SEARCH_ENDED", hasCart: cart.length > 0 });
      state = checkoutStateRef.current;
    }
    // Cash "customer gave" (audit 57): Enter with the amount empty/0 means
    // full paid — fill the grand total and advance in the same press, so
    // Confirm never shows a missing-number error. A typed short amount
    // stays put with the shortfall + options (correct it, or Udharo).
    if (paymentMethod === "CASH" && refundValue === 0 && collectTotal > 0 && canFinalize) {
      const decision = decideCashEnter({
        amountPaid,
        collectTotal,
        fxRate: payCurrency && fxRate ? fxRate : undefined,
      });
      if (decision.action === "short") {
        const shortMsg = t("pos.insufficientCash", { amount: money(decision.shortBy) });
        if (state === "PAYMENT_METHOD") setReviewError(shortMsg);
        else show(shortMsg, "error");
        return;
      }
      if (decision.action === "full-paid") setAmountPaid(decision.amountPaid);
    }
    if (state === "PAYMENT_METHOD" && paymentMethod === "SPLIT" && !splitValid) {
      show(t("pos.splitInvalid"), "error");
      return;
    }
    // Udharo Continue (report 62): blank paid-now = full due and partial
    // paid-now both advance with a customer attached. No customer (or a
    // bad amount) blocks with a plain message wherever Continue was
    // pressed — sidebar footer included — and focuses the customer
    // picker, never a silent dead button.
    if (paymentMethod === "UDHARO" && udharo && canFinalize && collectTotal > 0 && state !== "PAYMENT_REVIEW") {
      const gate = decideUdharoContinue(udharo);
      if (gate !== "advance") {
        const udharoMsg = t(
          gate === "need-customer" ? "pos.udharoNeedsCustomer" : "pos.udharoOverpaid"
        );
        if (state === "PAYMENT_METHOD") setReviewError(udharoMsg);
        else show(udharoMsg, "error");
        if (gate === "need-customer" && state !== "PAYMENT_METHOD") focusCustomerPicker();
        return;
      }
    }
    if (state === "PAYMENT_METHOD") {
      setReviewError(null);
      setReviewEntryActive(false);
    }
    const next = dispatch({ type: "ADVANCE", canFinalize });
    if (next.action === "hint-empty") {
      setEmptyHint(true);
      focusSearch();
    } else if (next.action === "focus-cart") {
      setEmptyHint(false);
      if (cart.length > 0) focusCartRow(activeCartIdx >= 0 ? activeCartIdx : 0);
    }
  }, [canFinalize, paymentMethod, splitValid, udharo, cart.length, activeCartIdx, show, t, dispatch, focusSearch, focusCartRow, focusCustomerPicker, amountPaid, collectTotal, refundValue, payCurrency, fxRate, money]);

  // Backspace/Esc/Back button: back exactly one step, nothing cleared.
  const stepBack = useCallback(() => {
    const next = dispatch({ type: "STEP_BACK" });
    if (next.action === "focus-search") focusSearch();
    else if (next.action === "close-payment" && cart.length > 0)
      focusCartRow(activeCartIdx >= 0 ? activeCartIdx : 0);
    // close-review lands on Step 3 payment, which focuses itself.
  }, [dispatch, focusSearch, focusCartRow, cart.length, activeCartIdx]);

  const cancelReview = stepBack;

  const confirmPayment = useCallback(
    (repeat = false) => {
      // Review safety net (audit 57): empty cash amount = full paid.
      // Fill it and submit on this same Enter — never a missing-number
      // error. A typed short amount is not full paid: stay and explain.
      let override: string | undefined;
      if (paymentMethod === "CASH" && refundValue === 0 && collectTotal > 0) {
        const decision = decideCashEnter({
          amountPaid,
          collectTotal,
          fxRate: payCurrency && fxRate ? fxRate : undefined,
        });
        if (decision.action === "short") {
          setReviewError(t("pos.insufficientCash", { amount: money(decision.shortBy) }));
          return;
        }
        if (decision.action === "full-paid") {
          override = decision.amountPaid;
          setAmountPaid(decision.amountPaid);
        }
      }
      const next = dispatch({ type: "CONFIRM", repeat });
      if (next.action === "submit") void finalizeSale(override);
    },
    [dispatch, finalizeSale, paymentMethod, refundValue, collectTotal, amountPaid, payCurrency, fxRate, money, t]
  );

  // Hardware scanner: disabled while review/modals own the keyboard, so a
  // scan can never add items to a bill being paid. Cashier Enter (deliberate,
  // non-editable, detector-approved) advances one step — it never submits.
  useBarcodeScanner({
    onScan: handleScan,
    enabled: !reviewVisible && !paymentVisible && !cameraScannerOpen && !variantFor && !serialFor && !displayLinkOpen,
    onManualEnter: (event) => {
      const target = event.target as HTMLElement | null;
      const editable =
        target?.tagName === "INPUT" || target?.tagName === "TEXTAREA" || target?.tagName === "SELECT" || target?.isContentEditable;
      if (editable) return;
      // Enter on a focused button/link activates it natively; cart rows
      // handle their own Enter. Only a bare Enter advances one step.
      if (target?.closest('button, a, select, [role="button"], [data-pos-cart-line]')) return;
      advanceCheckout();
    },
  });

  // Review keyboard: ENTER confirm once, BACKSPACE cancel (or edit review
  // cash-entry digits first), ESC cancel, F2-F7 method, digits set cash
  // received. Capture phase + preventDefault so Backspace/Enter can never
  // navigate the browser or activate a focused button behind the overlay.
  useEffect(() => {
    if (!reviewVisible) return;
    function onKey(event: KeyboardEvent) {
      const state = checkoutStateRef.current;
      if (state === "PAYMENT_PROCESSING") return; // password prompt / submit owns keys
      const target = event.target as HTMLElement | null;
      const editable =
        target?.tagName === "INPUT" || target?.tagName === "TEXTAREA" || target?.isContentEditable;
      if (event.key === "Enter") {
        event.preventDefault();
        event.stopPropagation();
        if (state === "PAYMENT_FAILED") {
          setReviewError(null);
          dispatch({ type: "OPEN_REVIEW", canFinalize });
        } else confirmPayment(event.repeat);
      } else if (event.key === "Backspace") {
        event.preventDefault();
        event.stopPropagation();
        const next = dispatch({ type: "BACKSPACE", editable, reviewEntryActive });
        if (next.action === "edit-entry") {
          const setEntry = paymentMethod === "UDHARO" ? setUdharoAmountPaid : setAmountPaid;
          setEntry((v) => {
            const trimmed = v.slice(0, -1);
            if (!trimmed) setReviewEntryActive(false);
            return trimmed;
          });
        }
        // close-review = back to Step 3 payment, which focuses itself.
      } else if (event.key === "Escape") {
        event.preventDefault();
        dispatch({ type: "ESCAPE", hasCart: cart.length > 0 });
      } else if (PAYMENT_FKEYS.includes(event.key)) {
        event.preventDefault();
        if (paymentMethod !== "SPLIT") {
          // F2 Cash, F3 eSewa, F4 FonePay, F5 QR, F6 Card, F7 Udharo.
          // Nepal methods only switch when enabled — otherwise no-op.
          const next = paymentMethodForFKey(event.key, nepalMethods.map((c) => c.method));
          if (next) selectPaymentMethod(next);
        }
      } else if (/^[0-9.]$/.test(event.key) && (paymentMethod === "CASH" || paymentMethod === "UDHARO") && !editable) {
        event.preventDefault();
        setReviewEntryActive(true);
        (paymentMethod === "UDHARO" ? setUdharoAmountPaid : setAmountPaid)((v) => {
          const base = reviewEntryActive ? v : "";
          if (event.key === "." && base.includes(".")) return base;
          return (base + event.key).slice(0, 12);
        });
      }
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [reviewVisible, reviewEntryActive, paymentMethod, nepalMethods, cart.length, canFinalize, confirmPayment, dispatch, focusSearch, selectPaymentMethod]);

  // Step 3 payment keyboard: ENTER advances to confirm review, ESC back to
  // cart, BACKSPACE back to cart when not editing digits (empty amount field
  // or focus outside inputs), F2-F7 method. Capture phase so Enter can
  // never activate a focused button behind the overlay instead.
  useEffect(() => {
    if (!paymentVisible) return;
    function onKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      const editable =
        target?.tagName === "INPUT" || target?.tagName === "TEXTAREA" || target?.isContentEditable;
      if (event.key === "Enter") {
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) advanceCheckout();
      } else if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        stepBack();
      } else if (event.key === "Backspace") {
        const emptyField = editable && !(target as HTMLInputElement).value;
        if (!editable || emptyField) {
          event.preventDefault();
          event.stopPropagation();
          stepBack();
        }
      } else if (PAYMENT_FKEYS.includes(event.key)) {
        event.preventDefault();
        if (paymentMethod !== "SPLIT") {
          const next = paymentMethodForFKey(event.key, nepalMethods.map((c) => c.method));
          if (next) selectPaymentMethod(next);
        }
      }
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [paymentVisible, advanceCheckout, stepBack, paymentMethod, nepalMethods, selectPaymentMethod]);

  // F2-F7 payment shortcuts on the main POS screen too (the review overlay
  // has its own handler above): F2 Cash, F3 eSewa, F4 FonePay, F5 QR,
  // F6 Card, F7 Udharo; disabled Nepal methods no-op. Modals own the keyboard.
  useEffect(() => {
    if (reviewVisible || paymentVisible || cameraScannerOpen || variantFor || serialFor || displayLinkOpen) return;
    function onKey(event: KeyboardEvent) {
      if (!PAYMENT_FKEYS.includes(event.key)) return;
      event.preventDefault();
      if (paymentMethod === "SPLIT") return;
      const next = paymentMethodForFKey(event.key, nepalMethods.map((c) => c.method));
      if (next) selectPaymentMethod(next, { focusCustomer: true });
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [reviewVisible, paymentVisible, cameraScannerOpen, variantFor, serialFor, displayLinkOpen, paymentMethod, nepalMethods, selectPaymentMethod]);

  // Cart draft: restore once on load, then persist every change (24h TTL in
  // lib/cartDraft). Cleared on successful sale via resetSale.
  useEffect(() => {
    queueMicrotask(() => {
    const draft = loadCartDraft();
    if (hasDraftContent(draft) && draft) {
      setCart(draft.cart);
      setCustomerName(draft.customerName);
      setCustomerPhone(draft.customerPhone);
      setGstin(draft.gstin);
      setBuyerPan(draft.buyerPan ?? "");
      setBuyerAddress(draft.buyerAddress ?? "");
      setBillNote(draft.note ?? "");
      setDiscountType(draft.discountType);
      setDiscountValue(draft.discountValue);
      setPaymentMethod(draft.paymentMethod);
      setAmountPaid(draft.amountPaid);
      setUdharoAmountPaid(draft.udharoAmountPaid ?? "");
      setUdharoPaidMethod(draft.udharoPaidMethod ?? "CASH");
      if (draft.payments.length)
        setSplitAmounts({
          CASH: String(draft.payments.find((x) => x.method === "CASH")?.amount ?? ""),
          CARD: String(draft.payments.find((x) => x.method === "CARD")?.amount ?? ""),
          ESEWA: String(draft.payments.find((x) => x.method === "ESEWA")?.amount ?? ""),
          FONEPAY: String(draft.payments.find((x) => x.method === "FONEPAY")?.amount ?? ""),
          QR: String(draft.payments.find((x) => x.method === "QR")?.amount ?? ""),
        });
      setReturnLines(draft.returnLines as ReturnDraftLine[]);
      setPointsRedeemed(draft.pointsRedeemed);
      setUseCredit(draft.useCredit);
      if (draft.refundMode) setRefundMode(draft.refundMode);
      if (draft.checkoutKey && draft.checkoutFingerprint) {
        checkoutKeyRef.current = { key: draft.checkoutKey, fingerprint: draft.checkoutFingerprint };
        setCheckoutKeyState(checkoutKeyRef.current);
      }
      setDraftRestored(true);
      dispatch({ type: "CART_CHANGED", hasItems: draft.cart.length > 0 });
      show(t("pos.draftRestored"), "info");
      // Revalidate restored snapshots (price/stock/variant may have moved
      // since the draft was saved). Lookup failure keeps the snapshot —
      // checkout still recomputes authoritatively server-side. Applied
      // only if the cashier has not already edited the restored cart.
      if (draft.cart.length > 0) {
        const restoredCart = draft.cart;
        void (async () => {
          const ids = [...new Set(restoredCart.map((i) => i.product.id))];
          const freshById = new Map<number, Product | null>();
          await Promise.all(
            ids.map(async (id) => {
              try {
                const res = await api.get<{ results: PosSearchResult[] }>(
                  `/products/pos-search?q=${id}&limit=12`
                );
                freshById.set(id, res.results.find((r) => r.id === id) ?? null);
              } catch {
                // absent from the map = unknown, keep snapshot
              }
            })
          );
          let allowNegativeStock = false;
          try {
            allowNegativeStock = Boolean(
              (await api.get<{ allowNegativeStock?: boolean }>("/settings")).allowNegativeStock
            );
          } catch {
            // default to clamping, the safe side
          }
          const result = revalidateCart(restoredCart, freshById, { allowNegativeStock });
          if (!result.changed) return;
          let applied = false;
          setCart((prev) => {
            if (prev !== restoredCart) return prev;
            applied = true;
            return result.cart;
          });
          if (applied) show(tx(t, "pos.draftRevalidated", "Cart updated to current price and stock"), "info");
        })();
      }
      if (draft.customerPhone) void lookupCustomer(draft.customerPhone);
    }
    draftReadyRef.current = true;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!draftReadyRef.current) return;
    const input = {
      cart, customerId: customer?.id ?? null, customerName, customerPhone, gstin, buyerPan, buyerAddress, note: billNote,
      discountType, discountValue, paymentMethod, amountPaid, udharoAmountPaid, udharoPaidMethod,
      payments: splitPayments ?? [], returnLines, pointsRedeemed, useCredit, refundMode,
      checkoutKey: checkoutKeyState?.key ?? null,
      checkoutFingerprint: checkoutKeyState?.fingerprint ?? null,
    };
    if (hasDraftContent({ ...input, version: 1, savedAt: Date.now() } as never)) saveCartDraft(input);
    else clearCartDraft();
  }, [cart, customer, customerName, customerPhone, gstin, buyerPan, buyerAddress, billNote, discountType, discountValue, paymentMethod, amountPaid, udharoAmountPaid, udharoPaidMethod, splitPayments, returnLines, pointsRedeemed, useCredit, refundMode, checkoutKeyState]);

  // Customer search by name or phone (autofill; walk-in stays the default).
  const customerQuery = useDebouncedValue((customerPhone || customerName).trim(), 250);
  // Server search, first page only (audit 66): total is shown when more
  // customers match than the dropdown lists — never a silent cap.
  const { data: customerSearch } = useQuery({
    queryKey: ["pos-customers", customerQuery],
    queryFn: () => api.get<Paginated<Customer>>(`/customers?q=${encodeURIComponent(customerQuery)}&page=1&limit=5`),
    enabled: customerQuery.length >= 2 && !customer,
    staleTime: 15_000,
  });
  const customerMatches = customerSearch?.items;
  const customerMatchTotal = customerSearch?.total ?? 0;

  function setQuantity(key: string, qty: number) {
    setCart((prev) =>
      prev
        .map((item) => {
          if (cartKey(item) !== key || (item.serials && item.serials.length > 0)) return item;
          const q = r3(qty);
          const cap = item.variant ? item.variant.stock : item.product.stock;
          if (q > 0 && !shop?.allowNegativeStock && q > cap + 1e-9) {
            show(t("pos.onlyInStock", { count: r3(cap), name: item.product.name }), "error");
            return item;
          }
          const unitCodes = item.unitCodes && item.unitCodes.length > q
            ? item.unitCodes.slice(0, Math.max(0, Math.floor(q)))
            : item.unitCodes;
          return { ...item, quantity: q, ...(unitCodes ? { unitCodes } : {}) };
        })
        .filter((item) => item.quantity > 0)
    );
  }
  const updateQuantity = (key: string, delta: number) => {
    const cur = cart.find((i) => cartKey(i) === key);
    if (cur) setQuantity(key, cur.quantity + delta);
  };

  const removeCartLine = useCallback(
    (item: CartItem, idx: number, opts: { confirm?: boolean; refocus?: boolean } = {}) => {
      if (opts.confirm && shouldConfirmRemove(item.quantity) &&
          !window.confirm(t("pos.removeConfirm", { name: item.product.name, quantity: item.quantity })))
        return;
      const remaining = cart.length - 1;
      setCart((prev) => prev.filter((i) => cartKey(i) !== cartKey(item)));
      dispatch({ type: "CART_CHANGED", hasItems: remaining > 0 });
      show(t("pos.removedFromCart", { name: item.product.name }), "info");
      if (opts.refocus) {
        const target = focusIndexAfterRemoval(idx, remaining);
        if (target >= 0) focusCartRow(target);
        else focusSearch();
      }
    },
    [cart.length, dispatch, focusCartRow, focusSearch, show, t]
  );

  // Add the highlighted grid card (Enter) and put the cashier back in
  // search with the query cleared: next keystrokes search again, Enter
  // advances. If a variant/serial prompt is about to open it owns focus
  // instead; its close/pick handlers restore search focus.
  const pickSearchResult = useCallback(
    (prod: Product, variant?: ProductVariant) => {
      const willPrompt =
        (!!prod.variants?.length && !variant) || (!!shop?.serialTracking && prod.trackSerial);
      addToCart(prod, undefined, variant);
      setManualQuery("");
      setHighlight(-1);
      dispatch({ type: "SEARCH_ENDED", hasCart: true });
      if (!willPrompt) focusSearch();
    },
    [addToCart, dispatch, focusSearch, shop?.serialTracking]
  );

  const onSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const action = decideSearchKey(e.key, {
      open: searchResults.length > 0,
      hasHighlight: activeHighlight >= 0,
      hasQuery: manualQuery.trim().length > 0,
    });
    if (action === "none") return;
    e.preventDefault();
    switch (action) {
      case "highlight-next":
      case "highlight-prev": {
        const next = nextHighlight(activeHighlight, action === "highlight-next" ? 1 : -1, searchResults.length, searchDisabled);
        setHighlight(next);
        if (next >= 0) dispatch({ type: "PRODUCT_SELECTED" });
        break;
      }
      case "highlight-first":
      case "highlight-last": {
        const next = action === "highlight-first"
          ? firstEnabledIndex(searchResults.length, searchDisabled)
          : lastEnabledIndex(searchResults.length, searchDisabled);
        setHighlight(next);
        if (next >= 0) dispatch({ type: "PRODUCT_SELECTED" });
        break;
      }
      case "add-highlighted": {
        // Exact barcode/SKU/NFS/variant-barcode typed or scanned into the
        // field wins over the highlighted card (variant added directly).
        const exact = exactCodeMatch(searchResults, manualQuery);
        if (exact) pickSearchResult(exact.product, exact.variant);
        else {
          const picked = searchResults[activeHighlight];
          if (picked) pickSearchResult(picked);
        }
        break;
      }
      case "advance":
        advanceCheckout();
        break;
      case "clear-query":
        setManualQuery("");
        setHighlight(-1);
        dispatch({ type: "ESCAPE", hasCart: cart.length > 0 });
        break;
    }
  };

  const onCartKeyDown = (e: React.KeyboardEvent, item: CartItem, idx: number) => {
    const target = e.target as HTMLElement;
    const action = decideCartKey(e.key, {
      editable: !!target.closest('input, textarea, select, [contenteditable="true"]'),
      onButton: !!target.closest("button"),
    });
    if (action === "none") return;
    e.preventDefault();
    switch (action) {
      case "next-line": focusCartRow(nextCartIndex(idx, 1, cart.length)); break;
      case "prev-line": focusCartRow(nextCartIndex(idx, -1, cart.length)); break;
      case "first-line": focusCartRow(0); break;
      case "last-line": focusCartRow(cart.length - 1); break;
      case "qty-inc":
      case "qty-dec": {
        if (item.serials && item.serials.length > 0) break; // units edited via the prompt
        const delta = qtyStep(isFractional(item.product)) * (action === "qty-inc" ? 1 : -1);
        if (item.quantity + delta <= 0) removeCartLine(item, idx, { refocus: true });
        else updateQuantity(cartKey(item), delta);
        break;
      }
      case "remove-line": removeCartLine(item, idx, { confirm: true, refocus: true }); break;
      case "advance": advanceCheckout(); break;
      case "focus-search": focusSearch(); break;
    }
  };

  async function weigh(productId: number) {
    setScaleBusy(productId);
    try {
      setQuantity(`${productId}:0`, await readScaleKg());
    } catch (e) {
      show(e instanceof Error ? e.message : t("pos.couldNotReadScale"), "error");
    } finally {
      setScaleBusy(null);
    }
  }

  // Mirror the cart to the customer-facing display window (if one is open).
  useEffect(() => {
    postDisplay({
      shopName: shop?.shopName ?? "",
      symbol: sym,
      lines: cart.map((i) => ({ name: i.variant ? `${i.product.name} (${variantLabel(i.variant)})` : i.product.name, qty: i.quantity, unit: i.product.unit, price: effectivePrice(i.product, i.variant), total: round2(effectivePrice(i.product, i.variant) * i.quantity) })),
      subtotal: quote.subtotal,
      discount: quote.discountAmount,
      tax: quote.taxAmount,
      total: quote.total,
      thankYou: cart.length === 0 && !!completedSale,
      paymentStatus:
        checkoutState === "PAYMENT_PROCESSING"
          ? "processing"
          : isReviewState(checkoutState) || isPaymentState(checkoutState)
            ? "review"
            : completedSale
              ? "done"
              : null,
    });
  }, [cart, quote, shop?.shopName, sym, completedSale, checkoutState]);

  // Compact title-bar buttons: the ! suffix beats the Button base
  // padding/gap, which Tailwind orders after the smaller utilities.
  const headerButtonClass = "gap-1.5! px-2.5! py-1.5! text-xs";


  return (
    <div className="flex flex-col gap-3 lg:h-[calc(100dvh-7.6rem)]">
      {/* Title bar: heading left, every POS sub-button right-aligned in the
          same top row (compact icon+label; wraps only on narrow screens)
          instead of taking a second row below the heading. */}
      <header data-testid="pos-header" className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="shrink-0">
          <h1 className="text-2xl font-semibold leading-tight text-foreground">{t("pos.title")}</h1>
          <p className="flex items-center gap-1.5 text-xs text-foreground/60">
            <ScanBarcode className="h-3.5 w-3.5" aria-hidden="true" />
            {t("pos.subtitle")}
          </p>
          {shop && !shop.panNumber && !shop.vfEnabled && (
            <p role="alert" className="mt-1 text-xs font-medium text-warning">
              <a href="/settings?tab=Nepal%20Billing" className="underline">{t("pos.panNotSet")}</a>
            </p>
          )}
        </div>
        <div
          data-testid="pos-header-actions"
          role="group"
          aria-label={t("pos.title")}
          className="ml-auto flex min-w-0 flex-[1_1_20rem] flex-wrap items-center justify-end gap-1.5"
        >
          <Button type="button" variant="secondary" className={headerButtonClass} onClick={() => setDisplayLinkOpen(true)}>
            <Monitor className="h-3.5 w-3.5" aria-hidden="true" />
            {t("pos.customerDisplay")}
          </Button>
          <Button
            type="button"
            variant="secondary"
            className={headerButtonClass}
            aria-pressed={soundOn}
            title={t("pos.soundTitle")}
            onClick={() => {
              const next = !soundOn;
              setSoundOn(next);
              setPaymentSoundEnabled(next);
              if (next) playPaymentConfirmation(money(0).replace(/[\d.,]+/, "test"), false);
            }}
          >
            {soundOn ? <Volume2 className="h-3.5 w-3.5" aria-hidden="true" /> : <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />}
            {soundOn ? t("pos.paymentSoundOn") : t("pos.paymentSoundOff")}
          </Button>
          <Button
            type="button"
            variant="secondary"
            className={headerButtonClass}
            aria-pressed={beepOn}
            onClick={() => {
              const next = !beepOn;
              setBeepOn(next);
              setScanBeepEnabled(next);
              if (next) playScanFeedback(true);
            }}
          >
            <ScanBarcode className="h-3.5 w-3.5" aria-hidden="true" />
            {beepOn ? t("pos.scanBeepOn") : t("pos.scanBeepOff")}
          </Button>
          <Button type="button" variant="secondary" className={headerButtonClass} onClick={() => setCameraScannerOpen(true)}>
            <Camera className="h-3.5 w-3.5" aria-hidden="true" />
            {t("pos.scanWithCamera")}
          </Button>
          <Button type="button" variant="secondary" className={headerButtonClass} onClick={() => setMobileScannerOpen(true)}>
            <Smartphone className="h-3.5 w-3.5" aria-hidden="true" />
            {t("mobileScanner.title")}
          </Button>
          {cart.length > 0 && (
            <Button
              type="button"
              variant="secondary"
              className={headerButtonClass}
              onClick={async () => {
                try {
                  await holdCart({
                    name: defaultHoldName(customerName),
                    customerName: customerName || undefined,
                    customerPhone: customerPhone || undefined,
                    items: cart.map((i) => ({
                      productId: i.product.id,
                      variantId: i.variant?.id ?? null,
                      quantity: i.quantity,
                      name: i.product.name,
                      variantLabel: i.variant ? variantLabel(i.variant) : null,
                      price: i.variant?.sellingPrice ?? i.product.sellingPrice ?? null,
                      unitCodes: i.unitCodes ?? [],
                    })),
                  });
                  queryClient.invalidateQueries({ queryKey: ["held-carts"] });
                  resetSale();
                  show(tx(t, "heldCarts.held", "Cart held — resume it any time below."), "success");
                  focusSearch();
                } catch {
                  show(tx(t, "heldCarts.holdFailed", "Could not hold this cart."), "error");
                }
              }}
            >
              <Pause className="h-3.5 w-3.5" aria-hidden="true" />
              {tx(t, "heldCarts.hold", "Hold cart")}
            </Button>
          )}
        </div>
      </header>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row lg:overflow-hidden">
      {/* Center workspace: product search + grid; cart lives in right sidebar */}
      <div className="flex min-w-0 flex-1 flex-col gap-4 lg:overflow-y-auto lg:overscroll-contain lg:pb-1 lg:pr-5">
      {paymentVisible && (
        <PaymentStep
          shopName={shop?.shopName ?? ""}
          money={money}
          collectTotal={collectTotal}
          refundValue={refundValue}
          itemCount={cart.reduce((n, i) => n + i.quantity, 0)}
          customerName={customerName}
          paymentMethod={paymentMethod}
          onPaymentMethod={(m) => selectPaymentMethod(m)}
          tenderMethods={tenderMethods}
          hasCustomer={Boolean(customer)}
          existingDue={existingDue}
          creditLimit={customer?.creditLimit}
          creditDueDays={customer?.creditDueDays}
          udharoAmountPaid={udharoAmountPaid}
          onUdharoAmountPaid={setUdharoAmountPaid}
          udharoPaidMethod={udharoPaidMethod}
          onUdharoPaidMethod={setUdharoPaidMethod}
          onAddCustomer={() => { stepBack(); focusCustomerPicker(); }}
          nepalMethods={nepalMethods}
          amountPaid={amountPaid}
          onAmountPaid={setAmountPaid}
          amountLabel={payCurrency && fxRate ? t("pos.amountReceivedCurrency", { currency: payCurrency }) : t("pos.amountReceived")}
          onPaidInFull={() => setAmountPaid(fullPaidAmount(collectTotal, payCurrency && fxRate ? fxRate : undefined))}
          amountPlaceholder={payCurrency && fxRate ? fullPaidAmount(collectTotal, fxRate) : money(collectTotal)}
          onUseUdharo={() => { setReviewError(null); selectPaymentMethod("UDHARO"); }}
          changeDue={changeDue}
          shortNow={shortNow}
          splitAmounts={splitAmounts}
          onSplitAmount={(m, v) => setSplitAmounts((prev) => ({ ...prev, [m]: v }))}
          onSplitPaidInFull={(m) =>
            setSplitAmounts((prev) => ({ ...prev, [m]: String(round2((Number(prev[m]) || 0) + splitRemaining)) }))
          }
          splitRemaining={splitRemaining}
          splitValid={splitValid}
          error={reviewError}
          terminalNode={
            showTerminalWidget({
              advanced: advancedEnabled(shop),
              terminalProvider: shop?.terminalProvider,
              amount: collectTotal,
            }) ? (
              <div className="mx-auto w-full max-w-md">
                <TerminalCharge amount={collectTotal} reference="POS" paymentId={terminalPaymentId} onPaid={setTerminalPaymentId} />
              </div>
            ) : undefined
          }
          onContinue={advanceCheckout}
          onBack={stepBack}
        />
      )}
      {reviewVisible && (
        <PaymentReview
          shopName={shop?.shopName ?? ""}
          money={money}
          collectTotal={collectTotal}
          refundValue={refundValue}
          refundMode={refundMode}
          subtotal={quote.subtotal}
          discountAmount={quote.discountAmount}
          taxAmount={quote.taxAmount}
          showTax={!!shop?.gstEnabled}
          returnTotal={returnTotal}
          creditUse={creditUse}
          dueToClear={dueToClear}
          itemCount={cart.reduce((n, i) => n + i.quantity, 0)}
          customerName={customerName}
          paymentMethod={paymentMethod}
          onPaymentMethod={(m) => selectPaymentMethod(m)}
          amountPaid={amountPaid}
          hasCustomer={Boolean(customer)}
          existingDue={existingDue}
          creditLimit={customer?.creditLimit}
          creditDueDays={customer?.creditDueDays}
          udharoAmountPaid={udharoAmountPaid}
          udharoPaidMethod={udharoPaidMethod}
          changeDue={changeDue}
          shortNow={shortNow}
          split={splitPayments && splitPayments.length > 0 ? splitPayments : null}
          nepalMethods={nepalMethods}
          processing={isCheckingOut || checkoutState === "PAYMENT_PROCESSING"}
          error={reviewError}
          onConfirm={() => {
            if (checkoutStateRef.current === "PAYMENT_FAILED") {
              setReviewError(null);
              dispatch({ type: "OPEN_REVIEW", canFinalize });
            } else confirmPayment(false);
          }}
          onCancel={cancelReview}
        />
      )}
      {displayLinkOpen && <CustomerDisplayLink onClose={() => { setDisplayLinkOpen(false); focusSearch(); }} />}
      {faceOpen && (
        <FaceRecognizeModal
          money={money}
          onClose={() => setFaceOpen(false)}
          onConfirm={(c) => {
            setCustomer(c);
            setCustomerName(c.name);
            setCustomerPhone(c.phone);
            if (c.panNumber) setBuyerPan(c.panNumber);
            if (c.address) setBuyerAddress(c.address);
            setDuePaid("");
            show(t("pos.pointsToast", { name: c.name, points: c.loyaltyPoints }), "success");
          }}
        />
      )}
      {mobileScannerOpen && <MobileScannerPanel onClose={() => { setMobileScannerOpen(false); focusSearch(); }} />}
      {/* Paired phones scan straight into this cart (WebSocket, polling fallback). */}
      <MobileScannerListener
        onScan={(code) => {
          if (exchangePhoneScan) {
            setExchangePhoneCode({ code, seq: Date.now() });
            return;
          }
          void handleScan(code);
        }}
        onUnknown={(code) => {
          if (exchangePhoneScan) {
            setExchangePhoneCode({ code, seq: Date.now() });
            return;
          }
          const msg = t("mobileScanner.unknownCode", { code });
          setScanError(msg);
          playScanFeedback(false);
        }}
      />
      {cameraScannerOpen && (
        <CameraScannerModal
          onClose={() => { setCameraScannerOpen(false); focusSearch(); }}
          onScan={(code) => {
            setCameraScannerOpen(false);
            handleScan(code);
            focusSearch();
          }}
        />
      )}

      {serialFor && (
        <SerialPrompt
          product={serialFor}
          existing={cart.find((i) => i.product.id === serialFor.id)?.serials ?? []}
          onClose={() => { setSerialFor(null); focusSearch(); }}
          onDone={(serials) => {
            const product = serialFor;
            setCart((prev) => {
              const rest = prev.filter((i) => i.product.id !== product.id);
              return serials.length ? [...rest, { product, quantity: serials.length, serials }] : rest;
            });
            setSerialFor(null);
            focusSearch();
          }}
        />
      )}
      {variantFor && (
        <VariantPicker
          product={variantFor}
          sym={sym}
          allowNegativeStock={shop?.allowNegativeStock}
          onClose={() => { setVariantFor(null); focusSearch(); }}
          onPick={(variant) => {
            const product = variantFor;
            setVariantFor(null);
            addToCart(product, undefined, variant);
            // A serial prompt may follow for tracked products; it owns focus.
            if (!(shop?.serialTracking && product.trackSerial)) focusSearch();
          }}
        />
      )}
      {completedSale && (
        <Card className="flex flex-wrap items-center justify-between gap-4 border-brand/30 bg-brand/5 p-5">
          <div className="flex items-center gap-3">
            <CheckCircle2 className="h-6 w-6 shrink-0 text-brand" aria-hidden="true" />
            <div>
              <p className="text-sm font-semibold text-foreground">
                {completedSale.invoiceNumber} · {money(completedSale.totalAmount)}
              </p>
              <p className="text-xs text-foreground/60">
                {shop?.autoPrintReceipt ? t("pos.saleCompleteAutoPrint") : t("pos.saleCompleteManual")}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <ReceiptActions invoiceId={completedSale.id} />
            <ShareActions invoiceId={completedSale.id} />
            <Button type="button" variant="ghost" onClick={() => { setCompletedSale(null); focusSearch(); }}>
              {t("pos.dismiss")}
            </Button>
          </div>
        </Card>
      )}

      {emptyHint && cart.length === 0 && returnLines.length === 0 && dueToClear === 0 && (
        <p role="status" aria-live="polite" className="rounded-lg bg-warning/10 px-4 py-3 text-center text-sm font-semibold text-warning">
          {t("pos.cartEmpty")}
        </p>
      )}

          {(lastScan || scanError) && (
            <div
              aria-live="polite"
              className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm ${scanError ? "bg-danger/10 text-danger" : "bg-success/10 text-foreground"}`}
            >
              {lastScan && !scanError && productImageSrc(lastScan.product.imageFile) && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={productImageSrc(lastScan.product.imageFile)!} alt="" className="h-10 w-10 rounded-md object-cover" />
              )}
              <span className="min-w-0 flex-1 truncate">
                {scanError ? (
                  scanError
                ) : lastScan ? (
                  <>
                    <span className="font-medium">{t("pos.lastScanned")}: {lastScan.product.name}</span>
                    {lastScan.variant && <span className="ml-1.5 text-foreground/60">({variantLabel(lastScan.variant)})</span>}
                    <span className="ml-2 text-foreground/60">
                      {money(effectivePrice(lastScan.product, lastScan.variant))} · {t("pos.inStock", { count: r3(lastScan.variant ? lastScan.variant.stock : lastScan.product.stock) })} · ×{lastScan.quantity}
                    </span>
                  </>
                ) : null}
              </span>
            </div>
          )}

        {/* Product grid (area 2): browse/tap to add via the same addToCart
            as scan/search; the search field text filters the grid too. */}
        <ProductGrid
          userId={me?.id}
          query={manualQuery}
          money={money}
          lowStockThreshold={shop?.lowStockAlert}
          allowNegativeStock={shop?.allowNegativeStock}
          onAdd={(product) => addToCart(product)}
          highlightedIndex={activeHighlight}
          onHighlightChange={setHighlight}
          onResultsChange={setGridResults}
          onClearSearch={() => { setManualQuery(""); setHighlight(-1); focusSearch(); }}
          searchNode={
          <div className="min-w-[220px] max-w-md flex-1">
            <div className="flex min-h-9 items-center gap-2 rounded-lg border border-border px-3 py-1.5 focus-within:border-brand focus-within:ring-2 focus-within:ring-brand">
              <Search className="h-4 w-4 shrink-0 text-foreground/40" aria-hidden="true" />
              <input
                ref={searchInputRef}
                type="text"
                value={manualQuery}
                autoComplete="off"
                onChange={(e) => {
                  // Live-filter the product grid below (report 62): the
                  // matching options ARE the grid cards, first one
                  // highlighted; no dropdown overlays them.
                  setManualQuery(e.target.value);
                  setHighlight(e.target.value.trim() ? 0 : -1);
                  dispatch({ type: "SEARCH_STARTED" });
                }}
                onKeyDown={onSearchKeyDown}
                placeholder={t("pos.searchHint")}
                title={t("pos.keyboardHint")}
                aria-label={t("pos.manualAria")}
                aria-describedby="pos-search-grid-status"
                className="w-full bg-transparent text-sm text-foreground outline-none placeholder:text-foreground/40"
              />
              {manualQuery && (
                <button
                  type="button"
                  aria-label={t("pos.clearSearch")}
                  onClick={() => { setManualQuery(""); setHighlight(-1); focusSearch(); }}
                  className="rounded text-foreground/40 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
            </div>
            <span id="pos-search-grid-status" role="status" aria-live="polite" className="sr-only">
              {manualQuery.trim()
                ? searchResults.length > 0
                  ? `${searchResults.length} ${t("posGrid.title")}`
                  : t("pos.noMatch", { query: manualQuery.trim() })
                : ""}
            </span>
          </div>
          }
        />

        {/* Held carts (SALES-001): resume named holds; Hold itself is in the title bar. */}
        <div className="flex flex-col gap-2">
          <HeldCartsPanel
            sym={sym}
            onResume={async (hold: HeldCart, items: ResumedLine[]) => {
              try {
                // Fetch exactly the held cart's products by id — the old
                // limit=2000 catalog load silently dropped lines whose
                // product sat past row 2000 (audit 66).
                const heldIds = [...new Set(items.map((line) => line.productId))];
                const res = await api.get<Paginated<Product>>(
                  `/products?ids=${heldIds.join(",")}&page=1&limit=${Math.min(Math.max(heldIds.length, 1), 200)}`
                );
                const list = res.items;
                const byId = new Map(list.map((p) => [p.id, p]));
                const lines: CartItem[] = [];
                for (const line of items) {
                  const product = byId.get(line.productId);
                  if (!product) continue;
                  const variant = line.variantId ? product.variants?.find((v) => v.id === line.variantId) : undefined;
                  if (line.variantId && !variant) continue;
                  lines.push({ product, variant, quantity: line.quantity, ...(line.unitCodes?.length ? { unitCodes: line.unitCodes } : {}) });
                }
                setCart(lines);
                if (hold.customerName) setCustomerName(hold.customerName);
                if (hold.customerPhone) setCustomerPhone(hold.customerPhone);
                dispatch({ type: "PRODUCT_ADDED" });
                focusSearch();
              } catch {
                show(tx(t, "heldCarts.resumeFailed", "Could not resume that cart."), "error");
              }
            }}
          />
        </div>

      </div>

      <CheckoutSidebar
        width={layout.width}
        onWidthChange={(width) => setLayout((prev) => ({ ...prev, width }))}
        collapsed={layout.collapsed}
        onCollapsedChange={(collapsed) => setLayout((prev) => ({ ...prev, collapsed }))}
        drawerOpen={drawerOpen}
        onDrawerClose={() => setDrawerOpen(false)}
        railTotal={money(collectTotal)}
        footer={
          <div className="flex flex-col gap-2 px-4 py-4">
            <p className="text-xs text-foreground/50">
              {t("pos.itemsCount", { count: cart.reduce((n, i) => n + i.quantity, 0) })}
            </p>
            {(() => {
              const adjusted = returnTotal > 0 || creditUse > 0 || dueToClear > 0;
              return (
                <>
                  <Row label={adjusted ? t("pos.thisSale") : t("pos.subtotal")} value={money(adjusted ? quote.total : quote.subtotal)} />
                  {!adjusted && quote.discountAmount > 0 && <Row label={t("pos.discount")} value={`- ${money(quote.discountAmount)}`} />}
                  {!adjusted && shop?.gstEnabled && quote.taxAmount > 0 && <Row label={t("pos.gstIncluded")} value={money(quote.taxAmount)} />}
                  {!adjusted && quote.loyaltyDiscount > 0 && <Row label={t("pos.loyalty")} value={`- ${money(quote.loyaltyDiscount)}`} />}
                  {returnTotal > 0 && <Row label={t("pos.returns")} value={`- ${money(returnTotal)}`} />}
                  {creditUse > 0 && <Row label={t("pos.storeCreditUsed")} value={`- ${money(creditUse)}`} />}
                  {/* Show what will ACTUALLY clear given the tender so far
                      (duePaidFinal), not the intended amount (dueToClear) —
                      on a cash bill that's still short, the due hasn't been
                      funded yet, and claiming it's cleared here is exactly
                      what made cashiers think a due had been paid when the
                      backend correctly left it standing. */}
                  {dueToClear > 0 && (
                    <Row
                      label={duePaidFinal < dueToClear ? t("pos.dueNeedsFull") : t("pos.previousDueCleared")}
                      value={money(duePaidFinal)}
                    />
                  )}
                </>
              );
            })()}
            <div className="my-1 border-t border-border" />
            {refundValue > 0 ? (
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold text-warning">{t("pos.refundLabel", { mode: refundMode === "CREDIT" ? t("pos.storeCredit") : t("pos.cash") })}</span>
                <span className="tabular text-2xl font-bold text-warning">{money(refundValue)}</span>
              </div>
            ) : (
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold text-foreground/70">
                  {returnTotal > 0 || creditUse > 0 || dueToClear > 0 ? t("pos.toCollect") : t("pos.grandTotal")}
                </span>
                <span className="tabular text-2xl font-bold text-foreground">{money(collectTotal)}</span>
              </div>
            )}
            {paymentMethod === "CASH" && Number(amountPaid) > 0 && changeDue > 0 && (
              <Row label={t("pos.change")} value={money(changeDue)} />
            )}
            {shortNow > 0 && (
              <p className={`rounded-lg px-3 py-2 text-xs font-medium ${customer ? "bg-warning/10 text-warning" : "bg-danger/10 text-danger"}`}>
                {t("pos.insufficientCash", { amount: money(shortNow) })}
              </p>
            )}
            {paymentMethod === "UDHARO" && dueNow > 0 && (
              <p className="rounded-lg bg-warning/10 px-3 py-2 text-xs font-medium text-warning">
                {t("pos.udharoDue")}: {money(dueNow)}
                {customer ? ` · ${customer.name}` : ""}
              </p>
            )}
            {shop?.loyaltyEnabled && customer && quote.pointsEarned > 0 && (
              <p className="text-xs text-foreground/50">{t("pos.earnsPoints", { count: quote.pointsEarned })}</p>
            )}
            {!canFinalize && (
              <p className="text-center text-xs font-medium text-foreground/50">{t("pos.cartEmpty")}</p>
            )}
            <Button
              onClick={advanceCheckout}
              disabled={isCheckingOut || !canFinalize}
              className="mt-2 w-full py-3 text-base"
            >
              {isCheckingOut
                ? t("pos.processing")
                : refundValue > 0 && cart.length === 0
                  ? t("pos.processReturn")
                  : cart.length === 0 && returnLines.length === 0 && dueToClear > 0
                    ? t("pos.collectDue")
                    : t("pos.finalizeSale")}
            </Button>
          </div>
        }
      >
        <section aria-label={t("pos.cart")} className="border-b border-border px-4 py-3">
          <div className="mb-4 flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-foreground">{t("pos.cart")}</h2>
            {(draftRestored || cart.length > 0) && (
              <Button type="button" variant="ghost" onClick={() => { resetSale(); dispatch({ type: "RESET" }); focusSearch(); }}>
                {t("pos.clearDraft")}
              </Button>
            )}
          </div>
          {cart.length === 0 ? (
            <div className="flex flex-col items-center gap-2 py-6 text-center">
              <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-soft text-brand">
                <ShoppingCart className="h-7 w-7" aria-hidden="true" />
              </span>
              <p className="text-sm font-medium text-foreground">{t("pos.cartEmpty")}</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-0 text-left text-sm">
                <thead>
                  <tr className="text-xs uppercase text-foreground/50">
                    <th className="py-2 pr-4">{t("pos.colItem")}</th>
                    <th className="py-2 pr-4">{t("pos.colQty")}</th>
                    <th className="py-2 pr-4 text-right">{t("pos.colPrice")}</th>
                    {shop?.gstEnabled && <th className="py-2 pr-4 text-right">{t("pos.colGst")}</th>}
                    <th className="py-2 pr-4 text-right">{t("pos.colTotal")}</th>
                    <th className="py-2" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {cart.map((item, idx) => (
                    <tr
                      key={cartKey(item)}
                      ref={(el) => { cartRowRefs.current[idx] = el; }}
                      data-pos-cart-line
                      tabIndex={idx === activeCartIdx ? 0 : -1}
                      aria-label={t("pos.cartLineAria", { name: item.product.name, quantity: item.quantity })}
                      onFocus={() => setCartFocusIdx(idx)}
                      onKeyDown={(e) => onCartKeyDown(e, item, idx)}
                      className="outline-none transition-colors hover:bg-surface-muted focus-visible:bg-brand-soft focus-visible:shadow-[inset_3px_0_0_var(--brand)]"
                    >
                      <td className="py-2.5 pr-4 font-medium text-foreground">
                        <span className="flex items-center gap-2.5">
                          {productImageSrc(item.product.imageFile) ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={productImageSrc(item.product.imageFile)!} alt="" className="h-9 w-9 shrink-0 rounded-md object-cover" />
                          ) : (
                            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-surface-muted text-foreground/30">
                              <ScanBarcode className="h-4 w-4" aria-hidden="true" />
                            </span>
                          )}
                          <span>{item.product.name}</span>
                        </span>
                        {item.variant && (
                          <span className="ml-1.5 rounded-full bg-brand-soft px-2 py-0.5 text-[11px] font-medium text-brand">
                            {variantLabel(item.variant)}
                          </span>
                        )}
                        {item.product.unit && <span className="ml-1.5 font-normal text-foreground/40">({item.product.unit})</span>}
                        {item.unitCodes && item.unitCodes.length > 0 && (
                          <div className="mt-1 flex flex-wrap gap-1">
                            {item.unitCodes.map((uc) => (
                              <button
                                key={uc}
                                type="button"
                                title={t("pos.unitRemoveHint")}
                                onClick={() => setCart((prev) => prev.map((i) => cartKey(i) === cartKey(item)
                                  ? { ...i, quantity: i.quantity - 1, unitCodes: (i.unitCodes ?? []).filter((c) => c !== uc) }
                                  : i).filter((i) => i.quantity > 0))}
                                className="inline-flex items-center gap-0.5 rounded-full bg-success/15 px-2 py-0.5 font-mono text-[11px] font-normal text-success"
                              >
                                {uc} ×
                              </button>
                            ))}
                          </div>
                        )}
                        {item.serials && item.serials.length > 0 && (
                          <div className="mt-1 flex flex-wrap gap-1">
                            {item.serials.map((sn) => (
                              <span key={sn} className="inline-flex items-center gap-0.5 rounded-full bg-brand-soft px-2 py-0.5 font-mono text-[11px] font-normal text-brand">
                                <Hash className="h-3 w-3" aria-hidden="true" />
                                {sn}
                              </span>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 pr-4">
                        {item.serials && item.serials.length > 0 ? (
                          <button type="button" onClick={() => setSerialFor(item.product)} className="rounded-md border border-border px-2.5 py-1 text-xs font-medium hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand">
                            {t("pos.editUnits", { count: item.quantity })}
                          </button>
                        ) : isFractional(item.product) ? (
                          <div className="flex items-center gap-1.5">
                            <input
                              type="number"
                              min={0}
                              step={1} inputMode="numeric"
                              aria-label={t("pos.qtyAria", { name: item.product.name })}
                              value={item.quantity}
                              onChange={(e) => setQuantity(cartKey(item), Number(e.target.value) || 0)}
                              className="tabular w-24 rounded-md border border-border bg-surface px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-brand"
                            />
                            {scaleSupported() && (
                              <button type="button" aria-label={t("pos.readWeightAria", { name: item.product.name })} disabled={scaleBusy === item.product.id} onClick={() => weigh(item.product.id)} className="flex h-7 w-7 items-center justify-center rounded-md border border-border hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand">
                                <Scale className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                            )}
                          </div>
                        ) : (
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              tabIndex={-1}
                              aria-label={t("pos.decreaseAria", { name: item.product.name })}
                              onClick={() => updateQuantity(cartKey(item), -1)}
                              className="flex h-7 w-7 items-center justify-center rounded-md border border-border hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                            >
                              <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                            <span className="tabular w-6 text-center">{item.quantity}</span>
                            <button
                              type="button"
                              tabIndex={-1}
                              aria-label={t("pos.increaseAria", { name: item.product.name })}
                              onClick={() => updateQuantity(cartKey(item), 1)}
                              className="flex h-7 w-7 items-center justify-center rounded-md border border-border hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                            >
                              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 pr-4 text-right text-foreground/70">
                        {money(effectivePrice(item.product, item.variant))}
                        {item.product.discountType && item.product.discountValue > 0 && (
                          <div className="text-xs text-success">
                            -{item.product.discountType === "percent" ? `${item.product.discountValue}%` : money(item.product.discountValue)}
                          </div>
                        )}
                        <label className="mt-1 flex items-center justify-end gap-1 text-xs text-foreground/50">
                          {t("pos.itemDiscount")}
                          <input
                            type="number"
                            min={0}
                            max={100}
                            step="0.5"
                            aria-label={`${t("pos.itemDiscount")} % — ${item.product.name}`}
                            value={item.discountType === "percent" ? item.discountValue ?? "" : ""}
                            onChange={(e) => {
                              const v = Math.min(100, Math.max(0, Number(e.target.value) || 0));
                              setCart((prev) =>
                                prev.map((i) =>
                                  cartKey(i) === cartKey(item)
                                    ? { ...i, discountType: v > 0 ? "percent" : null, discountValue: v }
                                    : i
                                )
                              );
                            }}
                            className="tabular w-16 rounded-md border border-border bg-surface px-1.5 py-0.5 text-right text-xs focus:outline-none focus:ring-2 focus:ring-brand"
                            placeholder="%"
                          />
                        </label>
                      </td>
                      {shop?.gstEnabled && (
                        <td className="py-2.5 pr-4 text-right text-foreground/50">{item.product.taxRate}%</td>
                      )}
                      <td className="py-2.5 pr-4 text-right font-medium text-foreground">
                        {money(effectivePrice(item.product, item.variant) * item.quantity)}
                      </td>
                      <td className="py-2.5 text-right">
                        <button
                          type="button"
                          tabIndex={-1}
                          aria-label={t("pos.removeAria", { name: item.product.name })}
                          onClick={() => removeCartLine(item, idx, { refocus: true })}
                          className="rounded text-foreground/40 hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <CheckoutSection
          id="customer"
          title={<><User className="h-4 w-4 text-brand" aria-hidden="true" />{t("pos.customer")}</>}
          badge={customer ? <span className="max-w-28 truncate rounded-full bg-brand-soft px-2 py-0.5 text-[11px] font-medium text-brand">{customer.name}</span> : undefined}
          open={layout.sections.customer}
          onToggle={() => toggleCheckoutSection("customer")}
        >
            <Button type="button" variant="secondary" className="w-full" onClick={() => setFaceOpen(true)}>
              {tx(t, "face.recognizeButton", "Recognize customer (camera)")}
            </Button>
            <div className="flex items-end gap-2">
              <div className="flex-1">
                <Field
                  ref={customerPhoneRef}
                  label={t("pos.phone")}
                  value={customerPhone}
                  onChange={(e) => {
                    setCustomerPhone(e.target.value);
                    setCustomer(null);
                    setPointsRedeemed(0);
                  }}
                  placeholder={t("pos.phonePlaceholder")}
                  onKeyDown={(e) => { if (e.key === "ArrowDown") { const el = document.querySelector<HTMLElement>("[data-pos-customer-match]"); if (el) { e.preventDefault(); el.focus(); } } }}
                />
              </div>
              <Button type="button" variant="secondary" onClick={() => lookupCustomer()} aria-label={t("pos.findCustomer")}>
                <Search className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>
            <Field
              label={t("pos.nameOptional")}
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              placeholder={t("pos.customerSearchPlaceholder")}
              onKeyDown={(e) => { if (e.key === "ArrowDown") { const el = document.querySelector<HTMLElement>("[data-pos-customer-match]"); if (el) { e.preventDefault(); el.focus(); } } }}
            />
            {!customer && customerMatches && customerMatches.length > 0 && (
              <div ref={customerListNavRef} onKeyDown={customerListNavKeyDown} className="overflow-hidden rounded-lg border border-border" role="listbox" aria-label={t("pos.customer")}>
                {customerMatches.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    data-pos-customer-match
                    role="option"
                    aria-selected={false}
                    onClick={() => {
                      setCustomer(c);
                      setCustomerName(c.name);
                      setCustomerPhone(c.phone);
                      if (c.panNumber) setBuyerPan(c.panNumber);
                      if (c.address) setBuyerAddress(c.address);
                      setDuePaid("");
                      show(t("pos.pointsToast", { name: c.name, points: c.loyaltyPoints }), "success");
                    }}
                    className="flex w-full items-center justify-between gap-2 border-b border-border px-3 py-2 text-left text-sm last:border-b-0 hover:bg-surface-muted focus-visible:bg-brand-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand"
                  >
                    <span className="flex min-w-0 items-center gap-2"><EntityAvatar name={c.name} src={customerPhotoSrc(c.imageFile)} size={28} /><span className="truncate font-medium text-foreground">{c.name}</span></span>
                    <span className="shrink-0 text-xs text-foreground/50">{c.phone}</span>
                  </button>
                ))}
                {customerMatchTotal > customerMatches.length && (
                  <p role="status" className="px-3 py-2 text-xs text-foreground/50">
                    {t("pagination.showing", { shown: customerMatches.length, total: customerMatchTotal })}
                  </p>
                )}
              </div>
            )}
            {customer && (
              <div className="flex items-center gap-2.5">
                <EntityAvatar name={customer.name} src={customerPhotoSrc(customer.imageFile)} size={40} />
                <p className="text-xs text-foreground/60">
                {t("pos.visitsDueCredit", {
                  visits: customer.visits,
                  due: money(customer.totalDue),
                  credit: money(customer.creditBalance),
                })}
                </p>
              </div>
            )}
            {!customer && customerName.trim() && customerPhone.trim() && (
              <div>
                <p className="mb-1.5 text-sm font-medium text-foreground">{tx(t, "entityPhoto.customer", "Customer photo (optional)")}</p>
                <ProductImageField src={customerPhoto} onChange={setCustomerPhoto} />
              </div>
            )}
            {shop?.gstEnabled && !shop?.vatRegistered && (
              <Field label={t("pos.customerGstin")} value={gstin} maxLength={15} onChange={(e) => setGstin(e.target.value.toUpperCase())} placeholder="22AAAAA0000A1Z5" />
            )}
            {(shop?.vatRegistered || shop?.panNumber) && (
              <>
                <Field label={t("pos.buyerPan")} value={buyerPan} inputMode="numeric" maxLength={9} placeholder="123456789" onChange={(e) => setBuyerPan(e.target.value.replace(/\D/g, "").slice(0, 9))} />
                <Field label={t("pos.buyerAddress")} value={buyerAddress} maxLength={300} onChange={(e) => setBuyerAddress(e.target.value)} />
                {shop?.vatRegistered && <p className="text-xs text-foreground-muted">{t("pos.buyerPanHint")}</p>}
              </>
            )}
        </CheckoutSection>

          {/* Exchange / returns — highlighted: a first-class checkout flow,
              not a buried option. Returned items net against the cart on
              this same bill; the difference is paid, refunded, kept as
              store credit, or left as due (server-computed). */}
        <CheckoutSection
          id="exchange"
          accent
          title={<><span className="flex h-6 w-6 items-center justify-center rounded-md bg-brand text-brand-foreground"><Repeat className="h-3.5 w-3.5" aria-hidden="true" /></span>{t("pos.exchangeTitle")}</>}
          badge={returnLines.length > 0 ? <span className="rounded-full bg-warning/15 px-2 py-0.5 text-[11px] font-semibold text-warning">- {money(returnTotal)}</span> : undefined}
          open={layout.sections.exchange}
          onToggle={() => toggleCheckoutSection("exchange")}
        >
            <p className="-mt-1 text-xs leading-snug text-foreground-muted">{t("pos.exchangeHint")}</p>
            <ReturnPanel
              sym={sym}
              drafted={returnLines}
              onAdd={(lines) =>
                setReturnLines((prev) => {
                  const next = [...prev];
                  for (const l of lines) {
                    const i = next.findIndex((x) => x.invoiceId === l.invoiceId && x.invoiceItemId === l.invoiceItemId);
                    if (i >= 0) {
                      const cur = next[i];
                      const qty = Math.min(cur.quantity + l.quantity, cur.maxQuantity);
                      next[i] = {
                        ...cur,
                        quantity: qty,
                        refundAmount: round2(cur.refundAmount + l.refundAmount),
                        unitCodes: [...new Set([...(cur.unitCodes ?? []), ...(l.unitCodes ?? [])])],
                        condition: l.condition ?? cur.condition,
                      };
                    } else next.push(l);
                  }
                  return next;
                })
              }
              onInvoiceFound={onReturnInvoiceFound}
              phoneScanMode={exchangePhoneScan}
              onPhoneScanModeChange={setExchangePhoneScan}
              phoneScanCode={exchangePhoneCode}
            />
            {returnLines.length > 0 && (
              <div className="flex flex-col gap-1.5 border-t border-border pt-3">
                {returnLines.map((l) => (
                  <div key={`${l.invoiceId}:${l.invoiceItemId}`} className="flex items-center justify-between gap-2 text-sm">
                    <span className="flex-1 truncate text-foreground/80">
                      {l.quantity}× {l.name}
                      <span className="ml-1 text-xs text-foreground/40">({l.invoiceNumber})</span>
                    </span>
                    <span className="text-foreground">- {money(l.refundAmount)}</span>
                    <button
                      type="button"
                      aria-label={t("pos.removeReturnAria", { name: l.name })}
                      onClick={() => setReturnLines((prev) => prev.filter((x) => !(x.invoiceId === l.invoiceId && x.invoiceItemId === l.invoiceItemId)))}
                      className="rounded text-foreground/40 hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                ))}
                <div className="flex items-center justify-between pt-1 text-sm font-medium">
                  <span className="text-foreground/60">{t("pos.returnTotal")}</span>
                  <span className="text-foreground">- {money(returnTotal)}</span>
                </div>
                {cart.length > 0 && (
                  <div className="mt-1 flex flex-col gap-1 rounded-lg bg-surface p-2.5 text-sm">
                    <div className="flex items-center justify-between">
                      <span className="text-foreground/60">{t("pos.exchangeNewTotal")}</span>
                      <span className="text-foreground">{money(quote.total)}</span>
                    </div>
                    {(() => {
                      const diff = round2(quote.total - returnTotal);
                      if (diff > 0)
                        return (
                          <div className="flex items-center justify-between font-semibold">
                            <span>{t("pos.exchangeDifferencePay")}</span>
                            <span>{money(diff)}</span>
                          </div>
                        );
                      if (diff < 0)
                        return (
                          <div className="flex items-center justify-between font-semibold text-warning">
                            <span>{t("pos.exchangeDifferenceRefund")}</span>
                            <span>{money(-diff)}</span>
                          </div>
                        );
                      return <p className="font-semibold text-success">{t("pos.exchangeEven")}</p>;
                    })()}
                  </div>
                )}
              </div>
            )}
            {refundValue > 0 && (
              <div className="rounded-lg bg-warning/10 p-3">
                <p className="text-sm font-medium text-warning">{t("pos.refundDue", { amount: money(refundValue) })}</p>
                <p className="mb-2 mt-0.5 text-xs text-foreground/60">{t("pos.refundMore")}</p>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    aria-pressed={refundMode === "CASH"}
                    onClick={() => setRefundMode("CASH")}
                    className={`min-w-20 flex-1 rounded-lg border px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 ${
                      refundMode === "CASH" ? "border-brand bg-brand text-brand-foreground" : "border-border text-foreground/70 hover:bg-surface-muted"
                    }`}
                  >
                    {t("pos.cashRefund")}
                  </button>
                  <button
                    type="button"
                    aria-pressed={refundMode === "CREDIT"}
                    disabled={!customer}
                    onClick={() => setRefundMode("CREDIT")}
                    title={!customer ? t("pos.addCustomerToCredit") : undefined}
                    className={`rounded-lg border px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 disabled:opacity-50 ${
                      refundMode === "CREDIT" ? "border-brand bg-brand text-brand-foreground" : "border-border text-foreground/70 hover:bg-surface-muted"
                    }`}
                  >
                    {t("pos.storeCreditBtn")}
                  </button>
                </div>
              </div>
            )}
        </CheckoutSection>

        <CheckoutSection
          id="discount"
          title={<><Percent className="h-4 w-4 text-brand" aria-hidden="true" />{t("pos.discount")}</>}
          badge={discountType && discountValue > 0 ? <span className="rounded-full bg-success/10 px-2 py-0.5 text-[11px] font-semibold text-success">- {money(quote.discountAmount)}</span> : undefined}
          open={layout.sections.discount}
          onToggle={() => toggleCheckoutSection("discount")}
        >
            <div className="flex gap-2">
              <select
                aria-label={t("pos.discountTypeAria")}
                value={discountType ?? ""}
                onChange={(e) => setDiscountType((e.target.value || null) as "percent" | "amount" | null)}
                className="rounded-lg border border-border bg-surface px-3 py-2.5 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-brand"
              >
                <option value="">{t("pos.none")}</option>
                <option value="percent">%</option>
                <option value="amount">{sym}</option>
              </select>
              <input
                type="number"
                min={0}
                step="0.01"
                disabled={!discountType}
                value={discountValue || ""}
                onChange={(e) => {
                  const v = Math.max(0, Number(e.target.value) || 0);
                  setDiscountValue(discountType === "percent" ? Math.min(100, v) : v);
                }}
                placeholder={t("pos.discountValuePlaceholder")}
                aria-label={t("pos.discountValueAria")}
                className="w-full rounded-lg border border-border bg-surface px-3 py-2.5 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-brand disabled:opacity-50"
              />
            </div>

        </CheckoutSection>
        <CheckoutSection
          id="payment"
          title={<><Wallet className="h-4 w-4 text-brand" aria-hidden="true" />{t("pos.payment")}</>}
          open={layout.sections.payment}
          onToggle={() => toggleCheckoutSection("payment")}
        >
            <div ref={paymentGroupNavRef} onKeyDown={paymentGroupNavKeyDown} role="group" aria-label={t("pos.payment")} className="flex flex-wrap gap-2">
              {paymentMethodsFor(nepalMethods.map((c) => c.method)).map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={paymentMethod === m}
                  onClick={() => selectPaymentMethod(m, { focusCustomer: true })}
                  className={`${m === "UDHARO" ? "easy-big px-4 py-3 text-base font-bold " : "px-3 py-2 text-sm font-medium "}flex items-center gap-1.5 rounded-lg border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 ${
                    paymentMethod === m
                      ? "border-brand bg-brand text-brand-foreground"
                      : "border-border text-foreground/70 hover:bg-surface-muted"
                  }`}
                >
                  {m === "SPLIT" ? t("pos.splitPayment") : methodLabel(m)}
                  {METHOD_FKEY[m] && <kbd className="text-[10px] opacity-60">{METHOD_FKEY[m]}</kbd>}
                </button>
              ))}
            </div>
            {selectedNepal && collectTotal > 0 && (
              <NepalQrPanel config={selectedNepal} amountLabel={money(collectTotal)} />
            )}
            {paymentMethod === "UDHARO" && (
              <UdharoPanel
                money={money}
                collectTotal={collectTotal}
                hasCustomer={Boolean(customer)}
                customerName={customerName}
                existingDue={existingDue}
                creditLimit={customer?.creditLimit}
                creditDueDays={customer?.creditDueDays}
                amountPaid={udharoAmountPaid}
                onAmountPaid={setUdharoAmountPaid}
                paidMethod={udharoPaidMethod}
                onPaidMethod={setUdharoPaidMethod}
                tenderMethods={tenderMethods}
                methodLabel={methodLabel}
                onAddCustomer={focusCustomerPicker}
              />
            )}
            {paymentMethod === "CARD" &&
              showTerminalWidget({
                advanced: advancedEnabled(shop),
                terminalProvider: shop?.terminalProvider,
                amount: collectTotal,
              }) && (
              <TerminalCharge amount={collectTotal} reference="POS" paymentId={terminalPaymentId} onPaid={setTerminalPaymentId} />
            )}
            {paymentMethod === "SPLIT" && (
              <div className="flex flex-col gap-2">
                {tenderMethods.map((m) => (
                  <div key={m} className="flex items-end gap-2">
                    <div className="flex-1">
                      <Field
                        label={methodLabel(m)}
                        type="number"
                        min={0}
                        step="0.01"
                        value={splitAmounts[m]}
                        onChange={(e) => setSplitAmounts((prev) => ({ ...prev, [m]: e.target.value }))}
                      />
                    </div>
                    <Button
                      type="button"
                      variant="secondary"
                      className="whitespace-nowrap"
                      onClick={() =>
                        setSplitAmounts((prev) => ({
                          ...prev,
                          [m]: String(round2((Number(prev[m]) || 0) + splitRemaining)),
                        }))
                      }
                      disabled={splitRemaining <= 0}
                    >
                      {t("pos.paidInFull")}
                    </Button>
                  </div>
                ))}
                {splitRemaining > 0 ? (
                  <p className="text-xs font-medium text-warning">{t("pos.splitRemaining", { amount: money(splitRemaining) })}</p>
                ) : !splitValid ? (
                  <p className="text-xs font-medium text-danger">{t("pos.splitInvalid")}</p>
                ) : changeDue > 0 ? (
                  <p className="text-xs font-medium text-success">{t("pos.change")}: {money(changeDue)}</p>
                ) : null}
              </div>
            )}
            {paymentMethod === "SPLIT" &&
              nepalMethods
                .filter((c) => (Number(splitAmounts[c.method]) || 0) > 0)
                .map((c) => (
                  <NepalQrPanel key={c.method} config={c} amountLabel={money(Number(splitAmounts[c.method]) || 0)} />
                ))}
            {paymentMethod === "CASH" && fxCodes.length > 0 && (
              <label className="flex items-center gap-2 text-sm">
                <Smartphone className="h-4 w-4 text-foreground-muted" aria-hidden="true" />
                <span className="text-foreground-muted">{t("pos.customerPaysIn")}</span>
                <select aria-label={t("pos.paymentCurrencyAria")} value={payCurrency} onChange={(e) => { setPayCurrency(e.target.value); setAmountPaid(""); }} className="rounded-lg border border-border bg-surface px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand">
                  <option value="">{fx?.base}</option>
                  {fxCodes.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </label>
            )}
            {paymentMethod === "CASH" && payCurrency && fxRate > 0 && (
              <p className="rounded-lg bg-brand-soft px-3 py-2 text-xs text-brand">
                1 {payCurrency} = {formatMoney(fxRate, sym)} · {formatMoney(collectTotal, sym)} = <b className="tabular">{round2(collectTotal / fxRate).toFixed(2)} {payCurrency}</b>
              </p>
            )}
            {paymentMethod === "CASH" && (
              <div className="flex items-end gap-2">
                <div className="flex-1">
                  <Field
                    label={payCurrency && fxRate ? t("pos.amountReceivedCurrency", { currency: payCurrency }) : t("pos.amountReceived")}
                    type="number"
                    min={0}
                    step="0.01"
                    value={amountPaid}
                    placeholder={payCurrency && fxRate ? fullPaidAmount(collectTotal, fxRate) : money(collectTotal)}
                    onChange={(e) => setAmountPaid(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key !== "Enter") return;
                      e.preventDefault();
                      advanceCheckout();
                    }}
                  />
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  className="whitespace-nowrap"
                  onClick={() => setAmountPaid(fullPaidAmount(collectTotal, payCurrency && fxRate ? fxRate : undefined))}
                  disabled={collectTotal === 0}
                >
                  {t("pos.paidInFull")}
                </Button>
              </div>
            )}
        </CheckoutSection>
        <CheckoutSection
          id="note"
          title={<><StickyNote className="h-4 w-4 text-brand" aria-hidden="true" />{t("pos.note")}</>}
          badge={billNote.trim() ? <span className="max-w-[140px] truncate rounded-full bg-brand-soft px-2 py-0.5 text-[11px] font-semibold text-brand">{billNote.trim()}</span> : undefined}
          open={layout.sections.note}
          onToggle={() => toggleCheckoutSection("note")}
        >
          <textarea
            value={billNote}
            maxLength={500}
            rows={3}
            onChange={(e) => setBillNote(e.target.value.slice(0, 500))}
            onKeyDown={(e) => {
              // Enter = newline in the note, never advance checkout.
              e.stopPropagation();
              if (e.key === "Escape") { e.preventDefault(); focusSearch(); }
            }}
            placeholder={t("pos.notePlaceholder")}
            aria-label={t("pos.note")}
            className="w-full resize-y rounded-lg border border-border bg-surface px-3 py-2.5 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-brand"
          />
          <p className="mt-1 flex justify-between text-xs text-foreground/50">
            <span>{t("pos.noteHint")}</span>
            <span>{billNote.length}/500</span>
          </p>
        </CheckoutSection>
      </CheckoutSidebar>

      {/* Small screens: checkout panel is a drawer; this bar opens it and
          always shows the total above the bottom navigation. */}
      <button
        type="button"
        onClick={() => setDrawerOpen(true)}
        aria-haspopup="dialog"
        aria-expanded={drawerOpen}
        className="fixed inset-x-4 bottom-20 z-30 flex items-center justify-between gap-3 rounded-2xl bg-brand px-5 py-3.5 text-brand-foreground shadow-2xl transition-transform active:scale-[0.99] lg:hidden"
      >
        <span className="flex items-center gap-2 text-sm font-semibold">
          <ShoppingCart className="h-4 w-4" aria-hidden="true" />
          {t("pos.openCheckout")}
        </span>
        <span className="tabular text-base font-bold">{money(refundValue > 0 ? refundValue : collectTotal)}</span>
      </button>
      </div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between text-sm">
      <span className="text-foreground/60">{label}</span>
      <span className="text-foreground">{value}</span>
    </div>
  );
}
