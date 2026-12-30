// Hardware / low-resource check for the shop device (master-prompt gap).
// Honest scope: the server can measure itself (CPU, RAM, disk, Node,
// database folder) and report configured printer settings. It CANNOT
// detect a webcam, USB barcode scanner or phone from the backend — those
// live in the browser/LAN and are reported as such, never faked as "ok".
const fs = require('fs');
const os = require('os');

const MB = 1024 * 1024;
const LOW_RAM_MB = 3072; // below this, recommend the low-end compose profile
const LOW_DISK_MB = 2048; // README minimum free disk

function diskFreeMb(dir) {
  try {
    const s = fs.statfsSync(dir);
    return Math.round((s.bavail * s.bsize) / MB);
  } catch {
    return null; // platform without statfs: unknown, not zero
  }
}

// Pure classification so tests can pin the thresholds without real hardware.
function classify({ totalMemMb, cpuCount, diskFreeMb: freeMb }) {
  const recommendations = [];
  if (totalMemMb != null && totalMemMb < LOW_RAM_MB) recommendations.push('use-lowend-profile');
  if (cpuCount != null && cpuCount <= 2) recommendations.push('dual-core-ok-keep-browser-tabs-low');
  if (freeMb != null && freeMb < LOW_DISK_MB) recommendations.push('free-disk-space-for-backups');
  return {
    lowResource: recommendations.includes('use-lowend-profile') || recommendations.includes('free-disk-space-for-backups'),
    recommendations,
  };
}

function systemCheck({ dataDir, settings } = {}) {
  const totalMemMb = Math.round(os.totalmem() / MB);
  const freeMemMb = Math.round(os.freemem() / MB);
  const cpuCount = os.cpus()?.length || null;
  const freeMb = dataDir ? diskFreeMb(dataDir) : null;
  const { lowResource, recommendations } = classify({ totalMemMb, cpuCount, diskFreeMb: freeMb });
  return {
    node: process.version,
    platform: os.platform(),
    arch: os.arch(),
    cpuCount,
    totalMemMb,
    freeMemMb,
    diskFreeMb: freeMb,
    uptimeSec: Math.round(process.uptime()),
    lowResource,
    recommendations,
    hardware: {
      // Configured, not probed: a test print (Settings > Print) is the verdict.
      printerMethod: settings?.autoPrintMethod || 'browser',
      printerWidthMm: settings?.usbPrinterWidth || 80,
      cashDrawer: Boolean(settings?.cashDrawer),
      cameraScanner: 'browser-device-not-detectable-from-server',
      usbScanner: 'keyboard-wedge-not-detectable-from-server',
      mobileScanner: 'lan-pairing-not-detectable-from-server',
    },
  };
}

module.exports = { systemCheck, classify, LOW_RAM_MB, LOW_DISK_MB };
