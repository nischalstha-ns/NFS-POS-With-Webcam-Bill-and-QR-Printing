import type { ProductVariant } from "./types";

// Human label for a variant, e.g. "Size L · Red · Fabric: Cotton".
// Mirrors backend/src/lib/variants.js variantLabel.
export function variantLabel(v: ProductVariant | null | undefined): string | null {
  if (!v) return null;
  const parts: string[] = [];
  if (v.size) parts.push(`Size ${v.size}`);
  if (v.color) parts.push(v.color);
  if (v.customName && v.customValue) parts.push(`${v.customName}: ${v.customValue}`);
  else if (v.customValue) parts.push(v.customValue);
  return parts.length ? parts.join(" · ") : null;
}
