import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { isVercelShellHost } from "../lib/vercelShell.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

test("landing hero is Nepal copy: PAN/VAT format, Rs, eSewa/FonePay/QR, no GST/India/NODEDR", () => {
  const page = read("app/page.tsx");
  const hero = read("components/ReceiptHero.tsx");
  for (const src of [page, hero]) {
    assert.doesNotMatch(src, /GST|India|Indian|UPI|₹|INR|NODEDR|NodeDR/);
  }
  assert.match(page, /Nepal PAN\/VAT/);
  assert.match(page, /not IRD-approved/);
  assert.match(page, /eSewa, FonePay and QR/);
  assert.match(page, /bills in\s+Rs/);
  assert.match(hero, /PAN\/VAT billing \(Nepal\)/);
  assert.match(hero, /Rs\. 0\.00/);
});

test("Vercel shell notice: clear do-not-bill, real billing local shop localhost:1994", () => {
  const page = read("app/page.tsx");
  const notice = read("components/VercelShellNotice.tsx");
  assert.match(page, /VercelShellNotice serverDetected=\{process\.env\.VERCEL === "1"\}/);
  assert.match(notice, /Preview shell only — do not bill here/);
  assert.match(notice, /Vercel-hosted copy has no shop database/);
  assert.match(notice, /Real billing runs\s+locally on the shop computer/);
  assert.match(notice, /localhost:1994/);
  assert.equal(isVercelShellHost("nfs-pos.vercel.app"), true);
  assert.equal(isVercelShellHost("nfs-pos-git-main-x.vercel.app"), true);
  assert.equal(isVercelShellHost("localhost"), false);
  assert.equal(isVercelShellHost("192.168.1.10"), false);
  assert.equal(isVercelShellHost("notvercel.app"), false);
  assert.equal(isVercelShellHost("vercel.app.evil.example"), false);
});

test("AGPL footer credit stays and is explicit", () => {
  const footer = read("components/BrandFooter.tsx");
  assert.match(footer, /NodeDR POS \(Raktim Ranjit\)/);
  assert.match(footer, /https:\/\/github\.com\/Raktim94\/nodedr-pos/);
  assert.match(footer, /AGPL-3\.0/);
});

test("dark-mode logo contrast: black transparent logo inverted in dark, applied at UI sites", () => {
  const css = read("app/globals.css");
  assert.match(css, /\[data-theme="dark"\] \.brand-logo \{\s*filter: invert\(1\);/);
  for (const p of ["app/page.tsx", "app/login/page.tsx", "app/onboarding/page.tsx"]) {
    assert.match(read(p), /brand-logo[^"]*object-contain/, p);
  }
  const shell = read("components/AppShell.tsx");
  assert.equal(shell.match(/brand-logo/g)?.length, 2);
  // Label previews stay black-on-white paper in both themes.
  assert.doesNotMatch(read("components/codes/shared.tsx"), /brand-logo/);
});

test("layout/llms public copy: NPR, no USD/invented publisher/GST", () => {
  const layout = read("app/layout.tsx");
  assert.match(layout, /priceCurrency: "NPR"/);
  assert.doesNotMatch(layout, /USD|Infotech|nfs-pos\.com/);
  assert.match(layout, /not IRD-approved/);
  const llms = read("public/llms.txt");
  assert.doesNotMatch(llms, /GST|Infotech|nfs-pos\.com/);
  assert.match(llms, /eSewa, FonePay and QR/);
  assert.match(llms, /not IRD-approved or CBMS-connected/);
  assert.match(llms, /NodeDR POS by Raktim Ranjit/);
  assert.match(llms, /localhost:1994/);
});
