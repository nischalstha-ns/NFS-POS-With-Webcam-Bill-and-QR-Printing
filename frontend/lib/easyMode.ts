// Easy Mode / सजिलो मोड: for an operator who has not studied much.
// Big touch buttons, icons + pictures, Nepali labels, tap chips instead of
// typing, color-coded actions. Persisted per device/user; advanced keyboard
// flow is untouched when it is off.
export const EASY_MODE_KEY = "nfs-pos-easy-mode";
export const EASY_MODE_EVENT = "nfs-pos-easy-mode-change";

export function easyModeKey(userId?: number | null) {
  return userId ? `${EASY_MODE_KEY}-${userId}` : EASY_MODE_KEY;
}

export function loadEasyMode(userId?: number | null): boolean {
  try {
    return localStorage.getItem(easyModeKey(userId)) === "on";
  } catch {
    return false;
  }
}

export function saveEasyMode(on: boolean, userId?: number | null) {
  try {
    localStorage.setItem(easyModeKey(userId), on ? "on" : "off");
  } catch {
    /* non-fatal */
  }
  applyEasyMode(on);
  window.dispatchEvent(new CustomEvent(EASY_MODE_EVENT, { detail: on }));
}

export function applyEasyMode(on: boolean) {
  document.documentElement.classList.toggle("easy-mode", on);
}

/**
 * Easy Mode navigation (report 48): only the sections a shop operator uses
 * every day, in this order. /udharo and /day-end are Phase B pages; they
 * are listed here so Easy Mode picks them up as soon as those routes land.
 * Permission/admin rules still apply on top (see lib/nav.ts), so a cashier
 * without the reports right simply sees a shorter list.
 */
export const EASY_NAV_HREFS = [
  "/pos",
  "/inventory",
  "/sales",
  "/customers",
  "/udharo",
  "/reports",
  "/day-end",
  "/settings",
] as const;

/** Common clothing sizes as tap chips (no typing). */
export const SIZE_CHIPS = ["XS", "S", "M", "L", "XL", "XXL", "Free", "28", "30", "32", "34", "36"] as const;

/** Common fancy-store colors with a dot the operator can recognize by sight. */
export const COLOR_CHIPS: { name: string; dot: string }[] = [
  { name: "Red", dot: "#dc2626" },
  { name: "Blue", dot: "#2563eb" },
  { name: "Green", dot: "#16a34a" },
  { name: "Black", dot: "#111827" },
  { name: "White", dot: "#f9fafb" },
  { name: "Pink", dot: "#ec4899" },
  { name: "Yellow", dot: "#eab308" },
  { name: "Maroon", dot: "#7f1d1d" },
  { name: "Cream", dot: "#fef3c7" },
  { name: "Grey", dot: "#6b7280" },
  { name: "Brown", dot: "#92400e" },
  { name: "Purple", dot: "#9333ea" },
];

export function colorDot(color: string): string | null {
  const found = COLOR_CHIPS.find((c) => c.name.toLowerCase() === color.trim().toLowerCase());
  return found?.dot ?? null;
}
