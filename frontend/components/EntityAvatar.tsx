"use client";

// Round photo avatar for customers/suppliers with initials fallback
// (audit 63). Photo bytes come from the signed-in image endpoints.
export function customerPhotoSrc(file: string | null | undefined) {
  return file ? `/api/customers/image/${file}` : null;
}
export function supplierPhotoSrc(file: string | null | undefined) {
  return file ? `/api/purchasing/suppliers/image/${file}` : null;
}

export function initialsOf(name: string) {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("") || "?";
}

export function EntityAvatar({
  name,
  src,
  size = 36,
}: {
  name: string;
  src: string | null | undefined;
  size?: number;
}) {
  if (src) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- signed-in API image, not a static asset
      <img
        src={src}
        alt={name}
        width={size}
        height={size}
        className="shrink-0 rounded-full border border-border-subtle object-cover"
        style={{ width: size, height: size }}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className="flex shrink-0 items-center justify-center rounded-full bg-brand-soft font-semibold text-brand"
      style={{ width: size, height: size, fontSize: Math.max(11, Math.round(size * 0.38)) }}
    >
      {initialsOf(name)}
    </span>
  );
}
