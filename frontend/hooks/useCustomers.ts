"use client";

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { Customer } from "@/lib/types";
import { queryKeys } from "@/lib/queryKeys";
import { pageParams, type Paginated } from "@/lib/pagination";

/**
 * Server-paginated customer list (audit 66: no silent 500-row cap).
 * Infinite query of { items, total, hasMore } envelopes; flatten with
 * flattenPages() and show "Showing X of Y" + Load more.
 */
export function useCustomers(search = "", opts: { pageSize?: number; sort?: string } = {}) {
  const pageSize = opts.pageSize ?? 50;
  return useInfiniteQuery({
    queryKey: ["customers", "list", search, opts.sort ?? "", pageSize],
    initialPageParam: 1,
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams();
      if (search) params.set("q", search);
      if (opts.sort) params.set("sort", opts.sort);
      pageParams(params, pageParam, pageSize);
      return api.get<Paginated<Customer>>(`/customers?${params.toString()}`);
    },
    getNextPageParam: (last) => (last.hasMore ? last.page + 1 : undefined),
  });
}

export interface DueSummary {
  totalDue: number;
  customersWithDue: number;
}

export function useDueSummary() {
  return useQuery({
    queryKey: ["customers", "due-summary"],
    queryFn: () => api.get<DueSummary>("/customers/due-summary"),
  });
}

export function useTopDueCustomers(limit = 5) {
  return useQuery({
    queryKey: ["customers", "top-due", limit],
    queryFn: () => api.get<Customer[]>(`/customers/top-due?limit=${limit}`),
  });
}

export interface CustomerInput {
  name: string;
  phone: string;
  email?: string;
  gstin?: string;
  panNumber?: string;
  address?: string;
  image?: string | null;
}

export function useCreateCustomer() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: CustomerInput) => api.post<Customer>("/customers", data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.customers }),
  });
}

export function useSettleDue() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, amount, note }: { id: number; amount: number; note?: string }) =>
      api.post<Customer>(`/customers/${id}/settle-due`, { amount, note }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.customers }),
  });
}
