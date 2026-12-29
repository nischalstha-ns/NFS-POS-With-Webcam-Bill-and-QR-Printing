// Advanced sales filters (SALES-005): invoice / date / customer / cashier /
// product / payment method, combinable, sent to GET /invoices?withTotals=1.

export interface SalesFilterState {
  q: string;
  invoice: string;
  customer: string;
  cashier: string;
  product: string;
  payment: string; // "" | CASH | CARD | ESEWA | FONEPAY | QR | SPLIT | UDHARO
  status: string; // "" | COMPLETED | CANCELLED
  from: string; // yyyy-mm-dd
  to: string;
  dueOnly: boolean;
}

export const emptySalesFilters: SalesFilterState = {
  q: "", invoice: "", customer: "", cashier: "", product: "",
  payment: "", status: "", from: "", to: "", dueOnly: false,
};

export function salesFilterQuery(filters: SalesFilterState): string {
  const params = new URLSearchParams({ withTotals: "1", limit: "300" });
  for (const key of ["q", "invoice", "customer", "cashier", "product", "payment", "status", "from", "to"] as const) {
    const value = filters[key].trim();
    if (value) params.set(key, value);
  }
  if (filters.dueOnly) params.set("dueOnly", "1");
  return params.toString();
}

export function activeFilterCount(filters: SalesFilterState): number {
  let count = 0;
  for (const key of ["invoice", "customer", "cashier", "product", "payment", "status", "from", "to"] as const) {
    if (filters[key].trim()) count++;
  }
  if (filters.dueOnly) count++;
  return count;
}
