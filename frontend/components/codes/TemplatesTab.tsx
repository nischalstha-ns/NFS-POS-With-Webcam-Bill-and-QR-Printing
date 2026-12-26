"use client";

import { useState } from "react";
import { Copy, Pencil, Plus, Printer, RefreshCw, Trash2 } from "lucide-react";
import { useTranslation } from "@/components/I18nProvider";
import { useToast } from "@/components/Toast";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { useRovingNavigation } from "@/hooks/useKeyboard";
import { api, describeApiError } from "@/lib/api";
import type { TranslationKey } from "@/lib/i18n";

const MODE_KEYS: Record<PrintMode, TranslationKey> = {
  barcode: "codes.modeBarcode",
  qr: "codes.modeQr",
  both: "codes.modeBoth",
  info: "codes.modeInfo",
  full: "codes.modeFull",
};
import {
  DEFAULT_LAYOUT,
  PRINT_MODES,
  normalizeTemplate,
  type PrintLayout,
  type PrintMode,
  type PrintTemplate,
} from "./logic";
import { LayoutForm } from "./LayoutForm";
import { ConfirmModal, SectionState, inputCls, labelCls, useAsyncData } from "./shared";

export function TemplatesTab({
  onUseTemplate,
}: {
  onUseTemplate: (template: PrintTemplate) => void;
}) {
  const { t } = useTranslation();
  const { show } = useToast();
  const { ref: gridNavRef, onKeyDown: gridNavKeyDown } = useRovingNavigation({ itemSelector: "button", orientation: "grid", manageTabIndex: false });
  const templates = useAsyncData(async () => {
    const raw = await api.get<unknown>("/codes/templates");
    const list = Array.isArray(raw)
      ? raw
      : ((raw as { templates?: unknown[]; items?: unknown[] })?.templates ?? (raw as { items?: unknown[] })?.items ?? []);
    return (list as Record<string, unknown>[]).map(normalizeTemplate);
  }, []);
  const [editing, setEditing] = useState<PrintTemplate | "new" | null>(null);
  const [deleting, setDeleting] = useState<PrintTemplate | null>(null);
  const [busy, setBusy] = useState(false);

  const rows = templates.data ?? [];

  async function duplicate(tpl: PrintTemplate) {
    setBusy(true);
    try {
      await api.post(`/codes/templates/${tpl.id}/duplicate`, {});
      show(t("codes.templateDuplicated"), "success");
      templates.reload();
    } catch (err) {
      show(describeApiError(err, t("codes.errors.generic")), "error");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!deleting) return;
    setBusy(true);
    try {
      await api.delete(`/codes/templates/${deleting.id}`);
      show(t("codes.templateDeleted"), "success");
      setDeleting(null);
      templates.reload();
    } catch (err) {
      show(describeApiError(err, t("codes.errors.generic")), "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => setEditing("new")}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          {t("codes.newTemplate")}
        </Button>
        <Button variant="secondary" onClick={templates.reload} disabled={templates.loading}>
          <RefreshCw className={`h-4 w-4 ${templates.loading ? "animate-spin" : ""}`} aria-hidden="true" />
          {t("codes.refresh")}
        </Button>
      </div>

      <SectionState
        loading={templates.loading && !templates.data}
        error={templates.error}
        empty={!!templates.data && rows.length === 0}
        emptyTitle={t("codes.noTemplates")}
        onRetry={templates.reload}
      >
        <div ref={gridNavRef} onKeyDown={gridNavKeyDown} className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {rows.map((tpl) => (
            <Card key={tpl.id} className="flex flex-col gap-3 p-5">
              <div>
                <h3 className="font-semibold text-foreground">{tpl.name}</h3>
                <p className="mt-0.5 text-xs text-foreground-muted">
                  {t("codes.templateSummary", {
                    paper: tpl.layout.paper,
                    width: tpl.layout.labelWidthMm,
                    height: tpl.layout.labelHeightMm,
                  })}
                  {tpl.mode && <> · {tpl.mode}</>}
                </p>
              </div>
              {/* Mini physical preview: label rectangle at true aspect ratio. */}
              <div className="flex items-center justify-center rounded-xl bg-surface-muted p-4">
                <div
                  className="flex items-center justify-center bg-white text-center font-mono text-[10px] font-bold text-black shadow-sm"
                  style={{
                    width: Math.min(180, tpl.layout.labelWidthMm * 2.4),
                    height: Math.min(120, Math.max(28, tpl.layout.labelHeightMm * 2.4)),
                    border: tpl.layout.border ? "1px solid #9ca3af" : "1px solid transparent",
                  }}
                  aria-hidden="true"
                >
                  NFS-001
                </div>
              </div>
              <div className="mt-auto flex flex-wrap gap-1.5">
                <Button className="px-3 py-1.5 text-xs" onClick={() => onUseTemplate(tpl)}>
                  <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                  {t("codes.useTemplate")}
                </Button>
                <Button variant="secondary" className="px-3 py-1.5 text-xs" onClick={() => setEditing(tpl)}>
                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                  {t("codes.edit")}
                </Button>
                <Button variant="ghost" className="px-3 py-1.5 text-xs" disabled={busy} onClick={() => duplicate(tpl)}>
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  {t("codes.duplicate")}
                </Button>
                <Button variant="ghost" className="px-3 py-1.5 text-xs text-danger" disabled={busy} onClick={() => setDeleting(tpl)}>
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  {t("codes.delete")}
                </Button>
              </div>
            </Card>
          ))}
        </div>
      </SectionState>

      {editing && (
        <TemplateFormModal
          template={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            templates.reload();
          }}
        />
      )}
      {deleting && (
        <ConfirmModal
          title={t("codes.deleteTemplateTitle")}
          body={t("codes.deleteTemplateBody", { name: deleting.name })}
          confirmLabel={t("codes.delete")}
          busy={busy}
          onConfirm={remove}
          onClose={() => setDeleting(null)}
        />
      )}
    </div>
  );
}

function TemplateFormModal({
  template,
  onClose,
  onSaved,
}: {
  template: PrintTemplate | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const { show } = useToast();
  const [name, setName] = useState(template?.name ?? "");
  const [mode, setMode] = useState<PrintMode>(
    template?.mode && (PRINT_MODES as string[]).includes(template.mode) ? (template.mode as PrintMode) : "both"
  );
  const [layout, setLayout] = useState<PrintLayout>(template?.layout ?? DEFAULT_LAYOUT);
  const [saving, setSaving] = useState(false);

  async function save() {
    if (!name.trim()) {
      show(t("codes.templateNameRequired"), "error");
      return;
    }
    setSaving(true);
    try {
      const payload = { name: name.trim(), mode, layout };
      if (template) await api.put(`/codes/templates/${template.id}`, payload);
      else await api.post("/codes/templates", payload);
      show(t("codes.templateSaved"), "success");
      onSaved();
    } catch (err) {
      show(describeApiError(err, t("codes.errors.generic")), "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title={template ? t("codes.editTemplate") : t("codes.newTemplate")} onClose={onClose} size="lg">
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1">
            <span className={labelCls}>{t("codes.templateName")}</span>
            <input className={inputCls} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="flex flex-col gap-1">
            <span className={labelCls}>{t("codes.mode")}</span>
            <select className={inputCls} value={mode} onChange={(e) => setMode(e.target.value as PrintMode)}>
              {PRINT_MODES.map((m) => (
                <option key={m} value={m}>{t(MODE_KEYS[m])}</option>
              ))}
            </select>
          </label>
        </div>
        <LayoutForm layout={layout} onChange={setLayout} />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            {t("codes.cancel")}
          </Button>
          <Button type="submit" disabled={saving}>
            {saving ? t("codes.saving") : t("codes.save")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
