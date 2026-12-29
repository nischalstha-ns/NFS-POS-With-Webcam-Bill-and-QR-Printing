// POS checkout layout preferences (audit 44): pure logic for the resizable /
// collapsible right checkout sidebar so width clamping, persistence parsing
// and drawer decisions are unit-testable without a browser. No business
// logic lives here — layout only.

export const SIDEBAR_MIN_WIDTH = 300;
export const SIDEBAR_MAX_WIDTH = 560;
export const SIDEBAR_DEFAULT_WIDTH = 384;
/** Below this viewport width the checkout panel becomes a drawer. */
export const DRAWER_BREAKPOINT = 1024;

export type CheckoutSectionId = "customer" | "exchange" | "discount" | "payment" | "note";

export interface PosLayoutPrefs {
  width: number;
  collapsed: boolean;
  sections: Record<CheckoutSectionId, boolean>;
}

export const DEFAULT_LAYOUT_PREFS: PosLayoutPrefs = {
  width: SIDEBAR_DEFAULT_WIDTH,
  collapsed: false,
  sections: { customer: true, exchange: false, discount: false, payment: true, note: false },
};

/** Clamp a sidebar width to bounds, and never wider than 45% of viewport. */
export function clampSidebarWidth(width: number, viewportWidth?: number): number {
  if (!Number.isFinite(width)) return SIDEBAR_DEFAULT_WIDTH;
  const viewportCap =
    viewportWidth && Number.isFinite(viewportWidth) && viewportWidth > 0
      ? Math.max(SIDEBAR_MIN_WIDTH, Math.floor(viewportWidth * 0.45))
      : SIDEBAR_MAX_WIDTH;
  const max = Math.min(SIDEBAR_MAX_WIDTH, viewportCap);
  return Math.round(Math.min(max, Math.max(SIDEBAR_MIN_WIDTH, width)));
}

/** Pointer drag: dragging the handle left (negative dx) widens the panel. */
export function widthFromDrag(startWidth: number, dx: number, viewportWidth?: number): number {
  return clampSidebarWidth(startWidth - dx, viewportWidth);
}

/** Keyboard resize on the drag handle. Returns null for unrelated keys. */
export function widthFromKey(current: number, key: string, viewportWidth?: number): number | null {
  switch (key) {
    case "ArrowLeft":
      return clampSidebarWidth(current + 16, viewportWidth);
    case "ArrowRight":
      return clampSidebarWidth(current - 16, viewportWidth);
    case "Home":
      return clampSidebarWidth(SIDEBAR_MIN_WIDTH, viewportWidth);
    case "End":
      return clampSidebarWidth(SIDEBAR_MAX_WIDTH, viewportWidth);
    default:
      return null;
  }
}

export function isDrawerViewport(viewportWidth: number): boolean {
  return viewportWidth < DRAWER_BREAKPOINT;
}

export function toggleSection(
  sections: Record<CheckoutSectionId, boolean>,
  id: CheckoutSectionId
): Record<CheckoutSectionId, boolean> {
  return { ...sections, [id]: !sections[id] };
}

export function layoutStorageKey(userId: number | string | null | undefined): string {
  return `nfs-pos-layout:${userId ?? "anon"}`;
}

/** Defensive parse of persisted prefs: anything malformed falls back. */
export function parseLayoutPrefs(raw: string | null | undefined): PosLayoutPrefs {
  if (!raw) return { ...DEFAULT_LAYOUT_PREFS, sections: { ...DEFAULT_LAYOUT_PREFS.sections } };
  try {
    const data = JSON.parse(raw) as Partial<PosLayoutPrefs> | null;
    if (!data || typeof data !== "object") return parseLayoutPrefs(null);
    const sections = { ...DEFAULT_LAYOUT_PREFS.sections };
    if (data.sections && typeof data.sections === "object") {
      for (const id of Object.keys(sections) as CheckoutSectionId[]) {
        if (typeof data.sections[id] === "boolean") sections[id] = data.sections[id];
      }
    }
    return {
      width: clampSidebarWidth(typeof data.width === "number" ? data.width : SIDEBAR_DEFAULT_WIDTH),
      collapsed: data.collapsed === true,
      sections,
    };
  } catch {
    return parseLayoutPrefs(null);
  }
}

export function serializeLayoutPrefs(prefs: PosLayoutPrefs): string {
  return JSON.stringify({
    width: clampSidebarWidth(prefs.width),
    collapsed: prefs.collapsed,
    sections: prefs.sections,
  });
}
