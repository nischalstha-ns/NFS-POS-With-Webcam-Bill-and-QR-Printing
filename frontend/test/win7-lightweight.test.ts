import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const root = join(process.cwd(), "..");

test("windows7 verdict doc is honest", () => {
  const doc = readFileSync(join(root, "docs/WINDOWS7-LIGHTWEIGHT.md"), "utf8");
  assert.match(doc, /does NOT run/);
  assert.match(doc, /Firefox 115 ESR/);
  assert.match(doc, /antiX/);
  assert.match(doc, /NOT TESTED/);
});

test("win7 terminal launcher exists and targets port 1994", () => {
  const bat = join(root, "NFS-POS-Win7-Terminal.bat");
  assert.equal(existsSync(bat), true);
  assert.match(readFileSync(bat, "utf8"), /:1994/);
});
