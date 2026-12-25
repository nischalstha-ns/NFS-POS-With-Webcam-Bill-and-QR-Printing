"use client";

import { useState } from "react";
import { useTranslation } from "@/components/I18nProvider";
import { Toggle } from "@/components/ui/Toggle";
import { PAPER_SIZES, type LayoutShow, type PaperKind, type PrintLayout } from "./logic";
import { NumField, PlainNumField, inputCls, labelCls } from "./shared";

const SHOW_KEYS: { key: keyof LayoutShow; labelKey: "codes.showName" | "codes.showSku" | "codes.showNfs" | "codes.showBarcodeText" | "codes.showPrice" | "codes.showVariant" | "codes.showLogo" }[] = [
  { key: "name", labelKey: "codes.showName" },
  { key: "sku", labelKey: "codes.showSku" },
  { key: "nfs", labelKey: "codes.showNfs" },
  { key: "barcodeText", labelKey: "codes.showBarcodeText" },
  { key: "price", labelKey: "codes.showPrice" },
  { key: "variant", labelKey: "codes.showVariant" },
  { key: "logo", labelKey: "codes.showLogo" },
];

export function LayoutForm({
  layout,
  onChange,
}: {
  layout: PrintLayout;
  onChange: (layout: PrintLayout) => void;
}) {
  const { t } = useTranslation();
  const [unit, setUnit] = useState<"mm" | "inch">("mm");
  const set = (patch: Partial<PrintLayout>) => onChange({ ...layout, ...patch });

  function setPaper(paper: PaperKind) {
    if (paper === "custom" || paper === "roll") {
      set({ paper });
    } else {
      set({ paper, paperWidthMm: PAPER_SIZES[paper].widthMm, paperHeightMm: PAPER_SIZES[paper].heightMm });
    }
  }

  const num = (label: string, value: number, apply: (mm: number) => void) => (
    <NumField label={label} valueMm={value} unit={unit} onChangeMm={apply} />
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <label className="flex flex-col gap-1">
          <span className={labelCls}>{t("codes.paper")}</span>
          <select className={inputCls} value={layout.paper} onChange={(e) => setPaper(e.target.value as PaperKind)}>
            <option value="A4">A4</option>
            <option value="A5">A5</option>
            <option value="A3">A3</option>
            <option value="Letter">Letter</option>
            <option value="Legal">Legal</option>
            <option value="custom">{t("codes.paperCustom")}</option>
            <option value="roll">{t("codes.paperRoll")}</option>
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className={labelCls}>{t("codes.orientation")}</span>
          <select
            className={inputCls}
            value={layout.orientation}
            onChange={(e) => set({ orientation: e.target.value as PrintLayout["orientation"] })}
          >
            <option value="portrait">{t("codes.portrait")}</option>
            <option value="landscape">{t("codes.landscape")}</option>
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className={labelCls}>{t("codes.unit")}</span>
          <select className={inputCls} value={unit} onChange={(e) => setUnit(e.target.value as "mm" | "inch")} aria-label={t("codes.unit")}>
            <option value="mm">{t("codes.unitMm")}</option>
            <option value="inch">{t("codes.unitInch")}</option>
          </select>
        </label>
        {(layout.paper === "custom" || layout.paper === "roll") && (
          <>
            {num(t("codes.paperWidth"), layout.paperWidthMm, (mm) => set({ paperWidthMm: mm }))}
            {num(t("codes.paperHeight"), layout.paperHeightMm, (mm) => set({ paperHeightMm: mm }))}
          </>
        )}
        {num(t("codes.labelWidth"), layout.labelWidthMm, (mm) => set({ labelWidthMm: mm }))}
        {num(t("codes.labelHeight"), layout.labelHeightMm, (mm) => set({ labelHeightMm: mm }))}
        {num(t("codes.marginTop"), layout.marginTopMm, (mm) => set({ marginTopMm: mm }))}
        {num(t("codes.marginBottom"), layout.marginBottomMm, (mm) => set({ marginBottomMm: mm }))}
        {num(t("codes.marginLeft"), layout.marginLeftMm, (mm) => set({ marginLeftMm: mm }))}
        {num(t("codes.marginRight"), layout.marginRightMm, (mm) => set({ marginRightMm: mm }))}
        {num(t("codes.gapX"), layout.gapXMm, (mm) => set({ gapXMm: mm }))}
        {num(t("codes.gapY"), layout.gapYMm, (mm) => set({ gapYMm: mm }))}
        <PlainNumField label={t("codes.columns")} value={layout.columns ?? 0} onChange={(n) => set({ columns: n > 0 ? n : undefined })} />
        <PlainNumField label={t("codes.rows")} value={layout.rows ?? 0} onChange={(n) => set({ rows: n > 0 ? n : undefined })} />
        <label className="flex flex-col gap-1">
          <span className={labelCls}>{t("codes.rotation")}</span>
          <select
            className={inputCls}
            value={layout.rotation}
            onChange={(e) => set({ rotation: Number(e.target.value) as PrintLayout["rotation"] })}
          >
            <option value={0}>0°</option>
            <option value={90}>90°</option>
            <option value={180}>180°</option>
            <option value={270}>270°</option>
          </select>
        </label>
        {num(t("codes.padding"), layout.paddingMm, (mm) => set({ paddingMm: mm }))}
      </div>

      <Toggle label={t("codes.border")} checked={layout.border} onChange={(v) => set({ border: v })} />

      <fieldset>
        <legend className="mb-2 text-xs font-medium text-foreground-muted">{t("codes.showFields")}</legend>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {SHOW_KEYS.map(({ key, labelKey }) => (
            <Toggle
              key={key}
              label={t(labelKey)}
              checked={layout.show[key]}
              onChange={(v) => set({ show: { ...layout.show, [key]: v } })}
            />
          ))}
        </div>
      </fieldset>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1">
          <span className={labelCls}>{t("codes.headerText")}</span>
          <input className={inputCls} value={layout.header} maxLength={80} onChange={(e) => set({ header: e.target.value })} />
        </label>
        <label className="flex flex-col gap-1">
          <span className={labelCls}>{t("codes.footerText")}</span>
          <input className={inputCls} value={layout.footer} maxLength={80} onChange={(e) => set({ footer: e.target.value })} />
        </label>
      </div>
    </div>
  );
}
