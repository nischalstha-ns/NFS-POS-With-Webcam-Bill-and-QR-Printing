import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

test("manifest is an installable NFS-POS PWA manifest", () => {
  const m = JSON.parse(read("public/manifest.webmanifest"));
  assert.equal(m.short_name, "NFS-POS");
  assert.match(m.name, /NFS-POS/);
  assert.equal(m.display, "standalone");
  assert.equal(m.start_url, "/");
  assert.equal(m.scope, "/");
  assert.ok(m.theme_color && m.background_color);
  const sizes = m.icons.map((i: { sizes: string }) => i.sizes);
  assert.ok(sizes.includes("192x192") && sizes.includes("512x512"));
  assert.ok(m.icons.some((i: { purpose?: string }) => i.purpose === "maskable"));
  for (const icon of m.icons) {
    assert.ok(existsSync(join(root, "public", icon.src)), `missing icon ${icon.src}`);
  }
});

test("service worker caches shell, never caches API, has offline fallback", () => {
  const sw = read("public/sw.js");
  assert.match(sw, /nfs-pos-shell-/);
  assert.match(sw, /\/offline\.html/);
  assert.match(sw, /startsWith\("\/api\/"\)/);
  assert.match(sw, /BACKEND_UNREACHABLE/);
  assert.match(sw, /SKIP_WAITING/);
  // No cache write may happen on the API path: the api branch returns
  // before any caches.open/put for that request.
  const apiBranch = sw.slice(sw.indexOf('startsWith("/api/")'), sw.indexOf('if (req.method !== "GET") return;', sw.indexOf('startsWith("/api/")')));
  assert.ok(!apiBranch.includes("caches.open"), "API branch must not open a cache");
  assert.ok(existsSync(join(root, "public/offline.html")));
});

test("PWA locale keys exist in en/es/ne with parity", () => {
  // No pwa.backendDown/backendRetry: the blocking backend banner was removed
  // in favour of the AppShell status dot + Settings > Backend.
  const keys = ["pwa.installTitle", "pwa.install", "pwa.dismiss", "pwa.updateTitle", "pwa.update"];
  for (const lang of ["en", "es", "ne"]) {
    const src = read(`lib/locales/${lang}.ts`);
    for (const k of keys) assert.ok(src.includes(`"${k}"`), `${lang} missing ${k}`);
  }
});
