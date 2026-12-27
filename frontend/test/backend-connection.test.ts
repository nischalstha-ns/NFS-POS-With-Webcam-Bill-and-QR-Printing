import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

test("backend-not-connected banner is removed; status dot replaces it", () => {
  const pwa = read("components/PwaManager.tsx");
  assert.ok(!pwa.includes("backendDown"), "PwaManager must not render a backend-down banner");
  assert.ok(!pwa.includes("pwa.backendDown"));
  // Install + update banners remain.
  assert.ok(pwa.includes("pwa.installTitle") && pwa.includes("pwa.updateTitle"));

  const shell = read("components/AppShell.tsx");
  assert.ok(shell.includes("shell.backendConnected") && shell.includes("shell.backendDisconnected"));
  assert.ok(shell.includes("/settings?tab=Backend"), "admin dot links to Backend settings");
  assert.ok(shell.includes("backendStatus"), "status dot rendered in shell headers");
});

test("Backend settings tab is registered with all four providers + test", () => {
  const page = read("app/(app)/settings/page.tsx");
  assert.ok(page.includes('"Backend"') && page.includes("BackendTab"));
  assert.ok(page.includes('"settings.tabs.backend"'));

  const tab = read("app/(app)/settings/BackendTab.tsx");
  for (const p of ["local", "supabase", "firebase", "custom"]) {
    assert.ok(tab.includes(`"${p}"`), `provider ${p} missing`);
  }
  assert.ok(tab.includes("/settings/backend-connection/test"), "test endpoint wired");
  assert.ok(tab.includes("/settings/backend-connection"), "save/load endpoint wired");
  assert.ok(tab.includes("withPasswordConfirm"), "save is password-confirmed");
  assert.ok(tab.includes('type="radio"'), "keyboard-operable provider radios");
  assert.ok(tab.includes("settings.backend.honestNote"), "offline-first honest note shown");
});

test("backend locale keys exist in en/es/ne with parity; banner keys gone", () => {
  const keys = [
    "shell.backendConnected",
    "shell.backendDisconnected",
    "settings.tabs.backend",
    "settings.backend.title",
    "settings.backend.honestNote",
    "settings.backend.statusTitle",
    "settings.backend.providerLocal",
    "settings.backend.providerSupabase",
    "settings.backend.providerFirebase",
    "settings.backend.providerCustom",
    "settings.backend.supabaseUrl",
    "settings.backend.supabaseKey",
    "settings.backend.firebaseProjectId",
    "settings.backend.firebaseApiKey",
    "settings.backend.firebaseRtdbUrl",
    "settings.backend.customUrl",
    "settings.backend.test",
    "settings.backend.save",
    "settings.backend.resultOk",
    "settings.backend.resultFail",
  ];
  for (const lang of ["en", "es", "ne"]) {
    const src = read(`lib/locales/${lang}.ts`);
    for (const k of keys) assert.ok(src.includes(`"${k}"`), `${lang} missing ${k}`);
    assert.ok(!src.includes('"pwa.backendDown"'), `${lang} still has banner key`);
    assert.ok(!src.includes('"pwa.backendRetry"'), `${lang} still has banner retry key`);
  }
});
