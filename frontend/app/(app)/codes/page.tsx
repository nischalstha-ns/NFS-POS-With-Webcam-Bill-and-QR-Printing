"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { RefreshCw, ScanBarcode, Tag } from "lucide-react";
import { clsx } from "clsx";
import { BarcodeCanvas } from "@/components/BarcodeCanvas";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/Toast";
import { useMe } from "@/hooks/useAuth";
import { isAdmin } from "@/lib/perm";
import { api, ApiError } from "@/lib/api";
import { useTranslation } from "@/components/I18nProvider";
import type { TranslationKey } from "@/lib/i18n";
import { OverviewTab } from "@/components/codes/OverviewTab";
import { AllCodesTab } from "@/components/codes/AllCodesTab";
import { PrintCenterTab } from "@/components/codes/PrintCenterTab";
import { QueueTab } from "@/components/codes/QueueTab";
import { HistoryTab } from "@/components/codes/HistoryTab";
import { PrintersTab } from "@/components/codes/PrintersTab";
import { TemplatesTab } from "@/components/codes/TemplatesTab";
import { UnitCodesTab } from "@/components/codes/UnitCodesTab";
import type { PrintLayout, PrintTemplate, SelectedProduct } from "@/components/codes/logic";

const TABS = [
  { id: "overview", labelKey: "codes.tabOverview" },
  { id: "all", labelKey: "codes.tabAll" },
  { id: "units", labelKey: "codes.tabUnits" },
  { id: "print", labelKey: "codes.tabPrint" },
  { id: "queue", labelKey: "codes.tabQueue" },
  { id: "history", labelKey: "codes.tabHistory" },
  { id: "printers", labelKey: "codes.tabPrinters" },
  { id: "templates", labelKey: "codes.tabTemplates" },
] as const satisfies readonly { id: string; labelKey: TranslationKey }[];

type TabId = (typeof TABS)[number]["id"];

const SELECTION_KEY = "nfs-codes-selection-v1";

function loadSelection(): SelectedProduct[] {
  try {
    const raw = window.localStorage.getItem(SELECTION_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (x): x is SelectedProduct =>
        !!x && typeof x === "object" && typeof (x as SelectedProduct).productId === "number"
    );
  } catch {
    return [];
  }
}

export default function CodesPage() {
  const { t } = useTranslation();
  const { data: me } = useMe();
  const { show } = useToast();
  const admin = isAdmin(me);
  const [tab, setTab] = useState<TabId>("overview");
  const [generating, setGenerating] = useState(false);
  const [reservedCode, setReservedCode] = useState<string | null>(null);
  const generateBtnRef = useRef<HTMLButtonElement>(null);
  const mounted = useSyncExternalStore(
    () => () => undefined,
    () => true,
    () => false
  );
  const [selection, setSelection] = useState<SelectedProduct[]>(() =>
    typeof window === "undefined" ? [] : loadSelection()
  );
  const [historyFilter, setHistoryFilter] = useState<{ productId: number; nonce: number } | null>(null);
  const [templateHandoff, setTemplateHandoff] = useState<{ layout: PrintLayout; mode: string | null; nonce: number } | null>(null);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);

  // Selection persists across pages and reloads (this device only). The
  // stored value is read in the state initializer and only rendered after
  // mount, so server and first client render agree (no hydration mismatch).
  const effectiveSelection = mounted ? selection : [];
  useEffect(() => {
    try {
      window.localStorage.setItem(SELECTION_KEY, JSON.stringify(selection));
    } catch {
      // Storage full/blocked — selection still works for this session.
    }
  }, [selection]);

  const toggleSelected = useCallback((item: SelectedProduct, selected: boolean) => {
    setSelection((prev) => {
      const exists = prev.some((s) => s.productId === item.productId);
      if (selected && !exists) return [...prev, item];
      if (!selected && exists) return prev.filter((s) => s.productId !== item.productId);
      return prev;
    });
  }, []);

  const setManySelected = useCallback((items: SelectedProduct[]) => {
    setSelection((prev) => {
      const byId = new Map(prev.map((s) => [s.productId, s]));
      for (const item of items) {
        // Keep the user's copies/toggles for products already selected.
        if (!byId.has(item.productId)) byId.set(item.productId, item);
      }
      return [...byId.values()];
    });
  }, []);

  const updateItem = useCallback((productId: number, patch: Partial<SelectedProduct>) => {
    setSelection((prev) => prev.map((s) => (s.productId === productId ? { ...s, ...patch } : s)));
  }, []);

  const removeItem = useCallback((productId: number) => {
    setSelection((prev) => prev.filter((s) => s.productId !== productId));
  }, []);

  // Reserve (not just allocate) so the code shows in ProductModal's
  // reserved-code picker and can be assigned to the next product entry;
  // the dialog with its QR is the feedback.
  async function generate() {
    setGenerating(true);
    try {
      const { nfsCode } = await api.post<{ nfsCode: string }>("/codes/reserve", {});
      setReservedCode(nfsCode);
    } catch (err) {
      show(err instanceof ApiError ? err.message : t("codesQr.failed"), "error");
    } finally {
      setGenerating(false);
    }
  }

  // Stable identity so Modal's focus effect does not re-run on re-renders.
  // The generate button is disabled while reserving, so focus may be on
  // <body> when the dialog opens; return it explicitly after unmount.
  const closeQr = useCallback(() => {
    setReservedCode(null);
    requestAnimationFrame(() => generateBtnRef.current?.focus());
  }, []);

  function onTabKeyDown(e: React.KeyboardEvent, index: number) {
    let next: number | null = null;
    if (e.key === "ArrowRight") next = (index + 1) % TABS.length;
    else if (e.key === "ArrowLeft") next = (index - 1 + TABS.length) % TABS.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = TABS.length - 1;
    if (next !== null) {
      e.preventDefault();
      setTab(TABS[next].id);
      tabRefs.current[next]?.focus();
    }
  }

  if (!admin) {
    return <p className="text-sm text-danger">{t("codes.nfsHidden")}</p>;
  }

  return (
    <div className="flex min-w-0 touch-pan-y flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">{t("codes.title")}</h1>
          <p className="mt-1 flex items-center gap-1.5 text-sm text-foreground/60">
            <ScanBarcode className="h-4 w-4 shrink-0" aria-hidden="true" />
            {t("codes.subtitle")}
          </p>
        </div>
        <Button ref={generateBtnRef} onClick={generate} disabled={generating}>
          <Tag className="h-4 w-4" aria-hidden="true" />
          {generating ? t("codesQr.generating") : t("codes.new")}
        </Button>
      </div>

      <div className="codes-scroll-x min-w-0">
        <div role="tablist" aria-label={t("codes.title")} className="flex min-w-max gap-1 rounded-2xl border border-border bg-surface p-1">
          {TABS.map((tabDef, i) => {
            const active = tab === tabDef.id;
            return (
              <button
                key={tabDef.id}
                ref={(el) => {
                  tabRefs.current[i] = el;
                }}
                role="tab"
                id={`codes-tab-${tabDef.id}`}
                aria-selected={active}
                aria-controls={`codes-panel-${tabDef.id}`}
                tabIndex={active ? 0 : -1}
                onClick={() => setTab(tabDef.id)}
                onKeyDown={(e) => onTabKeyDown(e, i)}
                className={clsx(
                  "rounded-xl px-3.5 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand",
                  active ? "bg-brand text-brand-foreground shadow-sm" : "text-foreground-muted hover:bg-surface-muted hover:text-foreground"
                )}
              >
                {t(tabDef.labelKey)}
                {tabDef.id === "print" && effectiveSelection.length > 0 && (
                  <span className="ml-1.5 rounded-full bg-white/25 px-1.5 py-0.5 text-[11px] font-semibold">{effectiveSelection.length}</span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      <div role="tabpanel" id={`codes-panel-${tab}`} aria-labelledby={`codes-tab-${tab}`} className="min-w-0">
        {tab === "overview" && <OverviewTab goTab={(id) => setTab(id as TabId)} />}
        {tab === "all" && (
          <AllCodesTab
            selection={effectiveSelection}
            onToggle={toggleSelected}
            onSetMany={setManySelected}
            onClearSelection={() => setSelection([])}
            goPrint={() => setTab("print")}
            showHistory={(productId) => {
              setHistoryFilter({ productId, nonce: Date.now() });
              setTab("history");
            }}
          />
        )}
        {tab === "units" && <UnitCodesTab goQueue={() => setTab("queue")} />}
        {tab === "print" && (
          <PrintCenterTab
            selection={effectiveSelection}
            updateItem={updateItem}
            removeItem={removeItem}
            goAllCodes={() => setTab("all")}
            goQueue={() => setTab("queue")}
            initialTemplate={templateHandoff}
          />
        )}
        {tab === "queue" && <QueueTab />}
        {tab === "history" && <HistoryTab productFilter={historyFilter} />}
        {tab === "printers" && <PrintersTab />}
        {tab === "templates" && (
          <TemplatesTab
            onUseTemplate={(tpl: PrintTemplate) => {
              setTemplateHandoff({ layout: tpl.layout, mode: tpl.mode, nonce: Date.now() });
              setTab("print");
            }}
          />
        )}
      </div>

      {reservedCode && (
        <Modal title={t("codesQr.title")} onClose={closeQr} size="sm">
          <div className="flex flex-col items-center gap-4 text-center">
            <div className="rounded-lg bg-white p-3">
              <BarcodeCanvas value={reservedCode} format="QR" id="codes-top-qr" className="h-52 w-52" />
            </div>
            <p className="font-mono text-3xl font-bold tracking-wide text-foreground">{reservedCode}</p>
            <p className="text-sm text-foreground-muted">{t("codesQr.hint")}</p>
            <div className="flex flex-wrap justify-center gap-2">
              <Button onClick={generate} disabled={generating}>
                <RefreshCw className={clsx("h-4 w-4", generating && "animate-spin")} aria-hidden="true" />
                {generating ? t("codesQr.generating") : t("codesQr.generateAnother")}
              </Button>
              <Button variant="secondary" onClick={closeQr}>
                {t("common.close")}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
