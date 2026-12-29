// Offline face matching (audit 63): pure logic, unit-tested. Descriptors
// are 128-float vectors from the local tiny model; distance is Euclidean.
// Threshold is conservative (face-api.js default 0.6 is loose for money
// context — a wrong customer on udharo is worse than no match).
export const FACE_MATCH_THRESHOLD = 0.5;
export const FACE_DESCRIPTOR_LENGTH = 128;

export interface FaceCandidate {
  id: number;
  name: string;
  phone: string;
  imageFile: string | null;
  totalDue: number;
  creditBalance: number;
  descriptor: number[];
}

export interface FaceMatch extends Omit<FaceCandidate, "descriptor"> {
  distance: number;
}

export function isValidDescriptor(d: unknown): d is number[] {
  return (
    Array.isArray(d) &&
    d.length === FACE_DESCRIPTOR_LENGTH &&
    d.every((n) => typeof n === "number" && Number.isFinite(n))
  );
}

export function faceDistance(a: number[], b: number[]): number {
  if (!isValidDescriptor(a) || !isValidDescriptor(b)) return Number.POSITIVE_INFINITY;
  let sum = 0;
  for (let i = 0; i < FACE_DESCRIPTOR_LENGTH; i++) {
    const diff = a[i] - b[i];
    sum += diff * diff;
  }
  return Math.sqrt(sum);
}

/** Best matches under threshold, closest first. Empty = no match. */
export function matchFaces(
  probe: number[],
  enrolled: FaceCandidate[],
  threshold = FACE_MATCH_THRESHOLD,
  limit = 3
): FaceMatch[] {
  if (!isValidDescriptor(probe)) return [];
  return enrolled
    .map(({ descriptor, ...rest }) => ({ ...rest, distance: faceDistance(probe, descriptor) }))
    .filter((m) => m.distance <= threshold)
    .sort((x, y) => x.distance - y.distance)
    .slice(0, limit);
}
