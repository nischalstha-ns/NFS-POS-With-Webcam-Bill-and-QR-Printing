// Server pagination contract (audit 66 HIGH: silent truncation past
// 2000 products / 500 customers / 1000 udharo rows). List routes return
// this envelope when asked with ?page=N; the UI always shows
// "Showing X of Y" and a Load more button while hasMore, so a partial
// list is never mistaken for the whole list.

export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
  hasMore: boolean;
  totalPages: number;
}

/** Append page/limit (and drop empty values) to a query string builder. */
export function pageParams(
  params: URLSearchParams,
  page: number,
  limit: number
): URLSearchParams {
  params.set("page", String(Math.max(1, Math.floor(page) || 1)));
  params.set("limit", String(Math.max(1, Math.floor(limit) || 1)));
  return params;
}

/**
 * Merge a freshly loaded page into the rows already shown ("load more"
 * accumulation), deduped by id so a refetch/overlap never doubles a row.
 * Page 1 replaces; later pages append in server order.
 */
export function mergePage<T extends { id: number }>(
  existing: T[],
  page: Paginated<T> | undefined
): T[] {
  if (!page) return existing;
  if (page.page <= 1) return page.items;
  const seen = new Set(existing.map((r) => r.id));
  return [...existing, ...page.items.filter((r) => !seen.has(r.id))];
}

/** Flatten react-query infinite pages into one deduped row list. */
export function flattenPages<T extends { id: number }>(
  pages: Paginated<T>[] | undefined
): T[] {
  let rows: T[] = [];
  for (const page of pages ?? []) rows = mergePage(rows, page);
  return rows;
}
