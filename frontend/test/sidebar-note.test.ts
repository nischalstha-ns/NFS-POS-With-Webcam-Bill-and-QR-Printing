import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseCartDraft, serializeCartDraft } from "../lib/cartDraft.ts";
import { DEFAULT_LAYOUT_PREFS, parseLayoutPrefs } from "../lib/posLayout.ts";
import { en } from "../lib/locales/en.ts";
import { ne } from "../lib/locales/ne.ts";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

// Audit 58: sidebar Note section.

test("note section exists in layout prefs, collapsed by default", () => {
  assert.equal(DEFAULT_LAYOUT_PREFS.sections.note, false);
  const prefs = parseLayoutPrefs(JSON.stringify({ sections: { note: true } }));
  assert.equal(prefs.sections.note, true);
});

test("note auto-saves in cart draft and restores", () => {
  const raw = serializeCartDraft({ cart: [], note: "Alteration Friday" });
  const draft = parseCartDraft(raw);
  assert.equal(draft?.note, "Alteration Friday");
  const long = parseCartDraft(serializeCartDraft({ cart: [], note: "x".repeat(600) }));
  assert.equal(long?.note.length, 500);
});

test("POS page wires note section, Enter newline, payload", () => {
  const page = read("app/(app)/pos/page.tsx");
  assert.ok(page.includes('id="note"'));
  assert.ok(page.includes('t("pos.note")'));
  assert.ok(page.includes("billNote.trim() ? { note: billNote.trim().slice(0, 500) }"));
  assert.ok(page.includes("setBillNote(draft.note"));
  assert.equal(en["pos.note"], "Note");
  assert.equal(ne["pos.note"], "नोट");
});

test("sales drawer shows and edits note", () => {
  const page = read("app/(app)/sales/page.tsx");
  assert.ok(page.includes("invoice.note"));
  assert.ok(page.includes("/note`"));
  assert.ok(page.includes('me?.role === "admin"'));
});

test("udharo book lina/dena tabs + exchange dena baki label", () => {
  const page = read("app/(app)/udharo/page.tsx");
  assert.ok(page.includes('tt("udharo.linaBaki")'));
  assert.ok(page.includes('tt("udharo.denaBaki")'));
  assert.ok(page.includes("/customers/dena-baki"));
  assert.ok(page.includes("dena-baki-pay"));
  assert.ok(en["pos.storeCreditBtn"].includes("Dena Baki"));
  assert.ok(ne["udharo.denaBaki"].includes("दिन बाँकी"));
});
