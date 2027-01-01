// "Is a newer NFS-POS published?" + "update me now".
//
// Latest version = `version` in backend/package.json on the master branch.
// Docker/CasaOS installs are then only told about it once the matching image
// tag actually exists on GHCR (CI publishes after the push, so the version
// can briefly be ahead of the image — updating in that window would be a no-op).
//
// Applying an update is delegated to the `updater` sidecar container
// (updater/server.js) because a container cannot safely replace
// itself, and giving this API the Docker socket would be far more privilege
// than a POS backend should hold. The sidecar is reachable only on the
// internal Docker network and only with UPDATER_TOKEN.
const pkg = require('../../package.json');
const { safeFetch } = require('./ssrf');

const REPO = process.env.UPDATE_REPO || 'nischalstha-ns/NFS-POS-With-Webcam-Bill-and-QR-Printing';
const BRANCH = process.env.UPDATE_BRANCH || 'main';
const IMAGE = process.env.UPDATE_IMAGE || `ghcr.io/${REPO.toLowerCase().split('/')[0]}/nfs-pos-backend`;
const FRONTEND_IMAGE =
  process.env.UPDATE_FRONTEND_IMAGE ||
  (IMAGE.includes('backend') ? IMAGE.replace('backend', 'frontend') : `ghcr.io/${REPO.toLowerCase().split('/')[0]}/nfs-pos-frontend`);
// An update replaces BOTH containers, so both published images must exist
// before "Update now" may be offered — checking only the backend let the
// updater pull a frontend tag that was not published yet and roll back.
const IMAGES = [
  { name: 'backend', image: IMAGE },
  { name: 'frontend', image: FRONTEND_IMAGE },
];
const CACHE_MS = 10 * 60 * 1000;

let cache = null; // { at, latest, imagesPublished, unpublishedImages, error }

function parse(v) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)/.exec(String(v || ''));
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

// > 0 when a is newer than b, < 0 when older, 0 when equal/unparseable.
function compareVersions(a, b) {
  const pa = parse(a);
  const pb = parse(b);
  if (!pa || !pb) return 0;
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
  return 0;
}

// The Windows Store edition is updated by the Microsoft Store only.
const STORE_EDITION = process.env.NODEDR_EDITION === 'store';

function updaterConfigured() {
  // Fail closed: without a per-install token the updater would reject us
  // anyway, so report "can't update" instead of offering a broken button.
  // Short tokens are refused too (audit 70) — launchers generate 64 hex.
  return !STORE_EDITION && !!process.env.UPDATER_URL && (process.env.UPDATER_TOKEN || '').length >= 32;
}

// Outbound version checks are opt-in so a default shop install makes no
// network calls (fully offline). Setting UPDATE_CHECK_URL explicitly also
// counts as opting in (used by tests / custom release channels).
function updateCheckEnabled() {
  return process.env.UPDATE_CHECK_ENABLED === 'true' || !!process.env.UPDATE_CHECK_URL;
}

async function imageTagExists(image, version) {
  // Anonymous pull token, then a manifest HEAD. Any failure other than a clear
  // 404 is treated as "can't tell" (null) and the caller trusts the version.
  const repo = image.replace(/^ghcr\.io\//, '');
  const tokRes = await safeFetch(`https://ghcr.io/token?scope=repository:${repo}:pull`, { timeoutMs: 6000, maxBytes: 64 * 1024, requireHttps: true });
  if (!tokRes.ok) return null;
  const { token } = await tokRes.json();
  const res = await safeFetch(`https://ghcr.io/v2/${repo}/manifests/${version}`, {
    method: 'HEAD',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json',
    },
    timeoutMs: 6000,
    maxBytes: 64 * 1024,
    requireHttps: true,
  });
  if (res.status === 404) return false;
  return res.ok ? true : null;
}

// Check every image the updater will pull. imagesPublished is false only on
// a clear 404 for at least one image; null means "couldn't tell" (offline /
// registry error) and must not block an update the version check approved.
async function checkImages(version, exists = imageTagExists) {
  const results = await Promise.all(
    IMAGES.map(async ({ name, image }) => ({ name, published: await exists(image, version).catch(() => null) })),
  );
  const unpublishedImages = results.filter((r) => r.published === false).map((r) => r.name);
  const imagesPublished = unpublishedImages.length ? false : results.every((r) => r.published === true) ? true : null;
  return { imagesPublished, unpublishedImages };
}

async function fetchLatest() {
  // Body-capped + redirect-refusing (audit 70). allowPrivate because
  // UPDATE_CHECK_URL is operator-configured (custom channel / tests on
  // loopback); the default GitHub URL is public https either way.
  const res = await safeFetch(process.env.UPDATE_CHECK_URL || `https://raw.githubusercontent.com/${REPO}/${BRANCH}/backend/package.json`, {
    timeoutMs: 8000,
    maxBytes: 256 * 1024,
    allowPrivate: true,
    headers: { 'Cache-Control': 'no-cache' },
  });
  if (!res.ok) throw new Error(`GitHub responded ${res.status}`);
  const latest = (await res.json()).version;
  if (!parse(latest)) throw new Error('could not read the latest version');
  // Honest state: a newer version whose images are not published yet is
  // still reported as the latest version (never hidden behind "you're on
  // the latest"); getStatus/applyUpdate disable updating until both the
  // backend and frontend image tags exist.
  let imagesPublished = null;
  let unpublishedImages = [];
  if (updaterConfigured() && !process.env.UPDATE_CHECK_URL && compareVersions(latest, pkg.version) > 0) {
    ({ imagesPublished, unpublishedImages } = await checkImages(latest));
  }
  return { latest, imagesPublished, unpublishedImages };
}

async function getStatus({ force = false } = {}) {
  if (!updateCheckEnabled()) {
    return {
      current: pkg.version,
      latest: null,
      updateAvailable: false,
      imagesPublished: null,
      unpublishedImages: [],
      canUpdate: updaterConfigured(),
      edition: STORE_EDITION ? 'store' : 'self-hosted',
      checkedAt: null,
      checkError: null,
      checkEnabled: false,
      releaseUrl: `https://github.com/${REPO}/releases`,
    };
  }
  if (force || !cache || Date.now() - cache.at > CACHE_MS) {
    try {
      cache = { at: Date.now(), ...(await fetchLatest()), error: null };
    } catch (err) {
      // Offline shops are the norm for this app — never an error state, just
      // "couldn't check". Keep the previous answer if we had one.
      cache = {
        at: Date.now(),
        latest: cache?.latest ?? null,
        imagesPublished: cache?.imagesPublished ?? null,
        unpublishedImages: cache?.unpublishedImages ?? [],
        error: err.message,
      };
    }
  }
  const { latest, error, imagesPublished, unpublishedImages } = cache;
  return {
    current: pkg.version,
    latest,
    // Store installs are updated by the Microsoft Store, never from inside the app.
    updateAvailable: !STORE_EDITION && !!latest && compareVersions(latest, pkg.version) > 0,
    // false = newer version announced but at least one image tag is not on
    // GHCR yet; null = couldn't tell. The UI shows the version with the
    // Update button disabled instead of claiming "latest" or offering a
    // pull that is guaranteed to fail/roll back.
    imagesPublished,
    unpublishedImages,
    canUpdate: updaterConfigured() && imagesPublished !== false,
    edition: STORE_EDITION ? 'store' : 'self-hosted',
    checkedAt: new Date(cache.at).toISOString(),
    checkEnabled: true,
    checkError: error,
    releaseUrl: `https://github.com/${REPO}/releases`,
  };
}

function updaterHeaders() {
  return { Authorization: `Bearer ${process.env.UPDATER_TOKEN || ''}`, 'Content-Type': 'application/json' };
}

function fail(message, status) {
  return Object.assign(new Error(message), { status });
}

// Asks the updater sidecar to move the app's containers to the latest
// published version. The updater answers 202 right away and carries on in
// the background (it restarts this very container), so the answer here only
// means "accepted"; progress is read back through getProgress().
async function applyUpdate() {
  if (!updaterConfigured()) throw fail(STORE_EDITION ? 'Updates for this edition are delivered by the Microsoft Store.' : 'This install has no updater. Update the app the way you installed it.', 501);
  const st = await getStatus({ force: true });
  if (!st.updateAvailable) throw fail('You are already on the latest version', 409);
  if (st.imagesPublished === false) {
    throw fail(
      `Version ${st.latest} is announced but its ${st.unpublishedImages.join(' and ')} image is not published yet. Try again in a few minutes.`,
      409,
    );
  }

  let res;
  try {
    res = await safeFetch(`${process.env.UPDATER_URL.replace(/\/$/, '')}/v1/update`, {
      method: 'POST',
      headers: updaterHeaders(),
      body: JSON.stringify({ version: st.latest }),
      // Redirects refused by default: updater token must not travel to a
      // Location host. allowPrivate: the sidecar is on the Docker LAN.
      timeoutMs: 10000,
      maxBytes: 64 * 1024,
      allowPrivate: true,
    });
  } catch {
    throw fail('Could not reach the updater container. Is "nfs-pos-updater" running?', 502);
  }
  if (res.status === 401) throw fail('The updater rejected the request (UPDATER_TOKEN mismatch)', 502);
  if (res.status === 409) throw fail('An update is already in progress', 409);
  if (!res.ok) {
    const msg = (await res.json().catch(() => ({}))).error;
    throw fail(`The updater refused: ${msg || res.status}`, 502);
  }
  return { version: st.latest };
}

// {state: idle|pulling|restarting|done|error, error?} — or state "unknown" when
// the updater can't be asked (e.g. no updater at all).
async function getProgress() {
  if (!updaterConfigured()) return { state: 'unknown' };
  try {
    const res = await safeFetch(`${process.env.UPDATER_URL.replace(/\/$/, '')}/v1/status`, { headers: updaterHeaders(), timeoutMs: 4000, maxBytes: 64 * 1024, allowPrivate: true });
    if (!res.ok) return { state: 'unknown' };
    const { state, error, version } = await res.json();
    return { state, error, version };
  } catch {
    return { state: 'unknown' };
  }
}

module.exports = { getStatus, applyUpdate, getProgress, compareVersions, updateCheckEnabled, updaterConfigured, checkImages, IMAGES };
