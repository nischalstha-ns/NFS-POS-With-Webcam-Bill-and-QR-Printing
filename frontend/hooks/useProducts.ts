"use client";

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { Product } from "@/lib/types";
import { queryKeys } from "@/lib/queryKeys";
import { pageParams, type Paginated } from "@/lib/pagination";

export interface ProductInput {
  barcode: string;
  sku?: string;
  name: string;
  category?: string;
  hsn?: string;
  unit?: string;
  purchasePrice: number;
  sellingPrice: number;
  taxRate: number;
  discountType?: "percent" | "amount" | null;
  discountValue?: number;
  stock: number;
  trackSerial?: boolean;
  warrantyMonths?: number;
  reorderPoint?: number;
  supplierId?: number | null;
  // Photo: data URL to set, null to remove, omitted to leave unchanged.
  // Size/color/custom variants; omit to leave untouched on update.
  reservedNfsCode?: string;
  variants?: {
    id?: number;
    size?: string;
    color?: string;
    customName?: string;
    customValue?: string;
    barcode?: string;
    sellingPrice?: number | null;
    stock?: number;
  }[];
  image?: string | null;
  // Online-lookup suggestion; the server fetches it (allow-listed hosts only).
  imageUrl?: string;
}

/**
 * Server-paginated product list (audit 66: no silent 2000-row cap).
 * Infinite query: data.pages[i] is a { items, total, hasMore } envelope;
 * flatten with flattenPages() and show "Showing X of Y" + Load more.
 */
export function useProducts(
  search = "",
  opts: { lowStock?: boolean; sort?: string; category?: string; inStock?: boolean; pageSize?: number } = {}
) {
  const pageSize = opts.pageSize ?? 50;
  return useInfiniteQuery({
    queryKey: ["products", "list", search, opts.lowStock ?? false, opts.sort ?? "", opts.category ?? "", opts.inStock ?? false, pageSize],
    initialPageParam: 1,
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams();
      if (search) params.set("q", search);
      if (opts.lowStock) params.set("lowStock", "1");
      if (opts.sort) params.set("sort", opts.sort);
      if (opts.category) params.set("category", opts.category);
      if (opts.inStock) params.set("inStock", "1");
      pageParams(params, pageParam, pageSize);
      return api.get<Paginated<Product>>(`/products?${params.toString()}`);
    },
    getNextPageParam: (last) => (last.hasMore ? last.page + 1 : undefined),
  });
}

/** Every distinct catalog category (chips/suggestions, page-independent). */
export function useProductCategories() {
  return useQuery({
    queryKey: ["products", "categories"],
    queryFn: () => api.get<{ categories: string[] }>("/products/categories"),
    staleTime: 30_000,
  });
}

export function useLowStock() {
  return useQuery({
    queryKey: ["products", "low-stock"],
    queryFn: () => api.get<{ threshold: number; products: Product[] }>("/products/low-stock"),
    refetchInterval: 30_000,
  });
}

export function useCreateProduct() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: ProductInput) => api.post<Product>("/products", data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.products }),
  });
}

export function useUpdateProduct() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: number; data: Partial<ProductInput> }) =>
      api.put<Product>(`/products/${id}`, data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.products }),
  });
}

export function useDeleteProduct() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api.delete(`/products/${id}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.products }),
  });
}
