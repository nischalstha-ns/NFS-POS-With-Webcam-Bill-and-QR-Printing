'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PREFIX = 'nfs-print-bridge-';

/**
 * Write a print payload to a private temp file: a fresh mkdtemp directory
 * under os.tmpdir() with a random file name, mode 0600. Payload data never
 * influences the path. Returns { dir, filePath, cleanup, scheduleCleanup }.
 */
async function writeTempFile(buffer, extension) {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), PREFIX));
  const safeExt = /^[a-z0-9]{1,8}$/.test(extension || '') ? extension : 'bin';
  const filePath = path.join(dir, `${crypto.randomBytes(12).toString('hex')}.${safeExt}`);
  await fs.promises.writeFile(filePath, buffer, { mode: 0o600 });
  let cleaned = false;
  const cleanup = async () => {
    if (cleaned) return;
    cleaned = true;
    await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
  };
  return {
    dir,
    filePath,
    cleanup,
    // For Windows PDF PrintTo: the viewer reads the file asynchronously, so
    // deletion is deferred. unref() so it never keeps the bridge alive.
    scheduleCleanup(delayMs) {
      const timer = setTimeout(() => { cleanup(); }, delayMs);
      if (typeof timer.unref === 'function') timer.unref();
      return timer;
    },
  };
}

/** Remove stale bridge temp dirs (e.g. left by a crashed bridge) at startup. */
async function sweepOldTempDirs(maxAgeMs = 60 * 60 * 1000) {
  let entries;
  try {
    entries = await fs.promises.readdir(os.tmpdir());
  } catch {
    return 0;
  }
  let removed = 0;
  const cutoff = Date.now() - maxAgeMs;
  for (const entry of entries) {
    if (!entry.startsWith(PREFIX)) continue;
    const full = path.join(os.tmpdir(), entry);
    try {
      const stat = await fs.promises.stat(full);
      if (stat.isDirectory() && stat.mtimeMs < cutoff) {
        await fs.promises.rm(full, { recursive: true, force: true });
        removed += 1;
      }
    } catch {
      // Best effort only; a locked temp dir must not block startup.
    }
  }
  return removed;
}

module.exports = { writeTempFile, sweepOldTempDirs, PREFIX };
