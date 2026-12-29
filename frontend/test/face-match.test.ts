import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  FACE_MATCH_THRESHOLD,
  faceDistance,
  isValidDescriptor,
  matchFaces,
  type FaceCandidate,
} from "../lib/faceMatch.ts";

const vec = (fill: number) => Array.from({ length: 128 }, () => fill);
const cand = (id: number, descriptor: number[]): FaceCandidate => ({
  id, name: `C${id}`, phone: "98", imageFile: null, totalDue: 0, creditBalance: 0, descriptor,
});

test("descriptor validation: exactly 128 finite numbers", () => {
  assert.equal(isValidDescriptor(vec(0.1)), true);
  assert.equal(isValidDescriptor(vec(0.1).slice(0, 127)), false);
  assert.equal(isValidDescriptor([...vec(0.1).slice(0, 127), Number.NaN]), false);
  assert.equal(isValidDescriptor("nope"), false);
});

test("distance: identical = 0, far apart > threshold", () => {
  assert.equal(faceDistance(vec(0.2), vec(0.2)), 0);
  assert.ok(faceDistance(vec(0), vec(0.1)) > FACE_MATCH_THRESHOLD);
  assert.equal(faceDistance(vec(0), [1, 2]), Number.POSITIVE_INFINITY);
});

test("match: conservative threshold, closest first, no-match empty", () => {
  const probe = vec(0);
  const near = vec(0.01); // distance ~0.113
  const borderline = vec(0.04); // ~0.45, under 0.5
  const far = vec(0.06); // ~0.68, over threshold
  const found = matchFaces(probe, [cand(3, far), cand(2, borderline), cand(1, near)]);
  assert.deepEqual(found.map((f) => f.id), [1, 2]);
  assert.deepEqual(matchFaces(probe, [cand(3, far)]), []);
  assert.deepEqual(matchFaces([1], [cand(1, near)]), []);
  // Descriptor never leaks into match result objects.
  assert.equal("descriptor" in found[0], false);
});

test("engine loads models only from local /models (no CDN/cloud)", () => {
  const src = readFileSync(new URL("../lib/faceRecognition.ts", import.meta.url), "utf8");
  assert.match(src, /\/models\/face-api\.min\.js/);
  assert.match(src, /loadFromUri\("\/models"\)/);
  assert.doesNotMatch(src, /https?:\/\//);
  const modal = readFileSync(new URL("../components/pos/FaceRecognizeModal.tsx", import.meta.url), "utf8");
  assert.match(modal, /face-recognize-confirm/);
  assert.match(modal, /stopCamera/);
});
