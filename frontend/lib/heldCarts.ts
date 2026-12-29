// Held / parked POS carts (SALES-001) client helpers. The backend
// (POST/GET/DELETE /invoices/held-carts, POST .../:id/resume) stores named
// holds with expiry; resume re-prices against the live catalog. POS wiring:
// call holdCart() with the current cart lines, render <HeldCartsPanel
// onResume={...} /> and load the returned items into the cart.
import { api } from "./api.ts";

export interface HeldCartItem {
  productId: number;
  variantId: number | null;
  quantity: number;
  name: string | null;
  variantLabel: string | null;
  price: number | null;
  unitCodes?: string[];
}

export interface HeldCart {
  id: number;
  name: string;
  customerName: string | null;
  customerPhone: string | null;
  items: HeldCartItem[];
  itemCount: number;
  estimatedTotal: number;
  note: string | null;
  status: "HELD" | "RESUMED" | "DISCARDED";
  expired: boolean;
  expiresAt: string;
  createdByName: string | null;
  createdAt: string;
}

export interface ResumedLine extends HeldCartItem {
  stock?: number;
  available: boolean;
  problem: string | null;
}

/** Default hold name: customer name, else a time label. */
export function defaultHoldName(customerName?: string | null, now = new Date()): string {
  const name = customerName?.trim();
  if (name) return name.slice(0, 80);
  return `Hold ${now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
}

/** Human expiry label: "expires in 3h", "expired". */
export function expiryLabel(expiresAt: string, now = new Date()): string {
  const ms = new Date(expiresAt).getTime() - now.getTime();
  if (ms <= 0) return "expired";
  const minutes = Math.round(ms / 60000);
  if (minutes < 60) return `expires in ${minutes}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `expires in ${hours}h`;
  return `expires in ${Math.round(hours / 24)}d`;
}

export const fetchHeldCarts = () =>
  api.get<{ holds: HeldCart[]; count: number }>("/invoices/held-carts");

export const holdCart = (body: {
  name?: string;
  customerName?: string;
  customerPhone?: string;
  note?: string;
  holdHours?: number;
  items: HeldCartItem[];
}) => api.post<HeldCart>("/invoices/held-carts", body);

export const resumeHeldCart = (id: number) =>
  api.post<{ hold: HeldCart; items: ResumedLine[]; allAvailable: boolean }>(
    `/invoices/held-carts/${id}/resume`,
    {}
  );

export const discardHeldCart = (id: number) =>
  api.delete<HeldCart>(`/invoices/held-carts/${id}`);
