import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const read = (rel: string) => readFileSync(join(here, "..", rel), "utf8");
const readRoot = (rel: string) => readFileSync(join(here, "../..", rel), "utf8");

test("day-end: cash in/out form posts to /shifts/movement and lists movements", () => {
  const page = read("app/(app)/day-end/page.tsx");
  assert.match(page, /api\.post\("\/shifts\/movement"/);
  assert.match(page, /movementType/);
  assert.match(page, /dayEnd\.cashIn/);
  assert.match(page, /dayEnd\.cashOut/);
  assert.match(page, /shift\.movements/);
  assert.match(page, /dayEnd\.movementsEmpty/);
  // totals from /shifts/current are shown, not recomputed client-side
  assert.match(page, /shift\.cashIn/);
  assert.match(page, /shift\.cashOut/);
});

test("updates: unpublished images show honest state with disabled Update now", () => {
  const tab = read("app/(app)/settings/UpdatesTab.tsx");
  assert.match(tab, /imagesPublished === false/);
  assert.match(tab, /disabled/);
  assert.match(tab, /settings\.updates\.notPublishedYet/);
  const banner = read("components/UpdateBanner.tsx");
  assert.match(banner, /imagesPublished === false/);
  assert.match(banner, /updateBanner\.notPublishedYet/);
  const hook = read("hooks/useUpdate.ts");
  assert.match(hook, /imagesPublished/);
  assert.match(hook, /unpublishedImages/);
});

test("new locale keys exist in en/es/ne", () => {
  const keys = [
    "dayEnd.cashIn",
    "dayEnd.cashOut",
    "dayEnd.cashMovement",
    "dayEnd.movementAmount",
    "dayEnd.movementSave",
    "dayEnd.movements",
    "dayEnd.movementsEmpty",
    "settings.updates.notPublishedYet",
    "updateBanner.notPublishedYet",
  ];
  for (const loc of ["en", "es", "ne"]) {
    const src = read(`lib/locales/${loc}.ts`);
    for (const k of keys) assert.ok(src.includes(`"${k}":`), `${loc} missing ${k}`);
  }
});

test("print bridge: compose wiring, Linux profile, Windows native note", () => {
  const compose = readRoot("docker-compose.yml");
  assert.match(compose, /extra_hosts:\s*\n\s*- "host\.docker\.internal:host-gateway"/);
  assert.match(compose, /PRINT_BRIDGE_URL: "\$\{PRINT_BRIDGE_URL:-\}"/);
  assert.match(compose, /PRINT_BRIDGE_TOKEN: "\$\{PRINT_BRIDGE_TOKEN:-\}"/);
  assert.match(compose, /print-bridge:[\s\S]*?profiles:\s*\n\s*- print-bridge/);
  assert.match(compose, /\/run\/cups:\/run\/cups:ro/);
  assert.match(compose, /Windows: do NOT use this profile/);
  const env = readRoot(".env.example");
  assert.match(env, /PRINT_BRIDGE_URL=http:\/\/print-bridge:1995/);
  assert.match(env, /PRINT_BRIDGE_URL=http:\/\/host\.docker\.internal:1995/);
  assert.match(env, /PRINT_BRIDGE_TOKEN=/);
  const readme = readRoot("print-bridge/README.md");
  assert.match(readme, /--profile print-bridge/);
  assert.match(readme, /Windows: run the bridge natively/);
  assert.match(readme, /not\* reachable|not reachable/);
  const dockerfile = readRoot("print-bridge/Dockerfile");
  assert.match(dockerfile, /cups-client/);
});
