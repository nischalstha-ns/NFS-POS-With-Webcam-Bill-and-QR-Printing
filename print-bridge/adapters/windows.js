'use strict';

/**
 * Windows adapter. Every operation is a FIXED PowerShell script passed as one
 * argument to `powershell.exe -NoProfile -NonInteractive -Command <script>`.
 * Printer names, file paths and job ids travel ONLY via environment variables
 * (BRIDGE_PRINTER / BRIDGE_FILE / BRIDGE_JOB_ID) — never string-interpolated
 * into the script. No shell is involved anywhere.
 *
 * Known Windows limitations (documented, never papered over):
 * - PDF printing uses the shell "PrintTo" verb, which needs a default PDF
 *   viewer registered for printing. The bridge can only report SUBMITTED
 *   (handed to the viewer/spooler), never COMPLETED, and gets no spooler
 *   job id back (jobId: null). Copies/media cannot be controlled through
 *   PrintTo, so copies != 1 or a media choice is rejected, not ignored.
 * - Raw (ESC/POS/ZPL/TSPL) printing copies bytes to the printer's network
 *   share \\localhost\<printer>. The printer must be shared under exactly
 *   its printer name for this to work.
 * - Get-PrintJob / Remove-PrintJob need the printer name, so job status and
 *   cancel on Windows require the caller to pass printerKey as well.
 */

const { defaultRun } = require('../lib/run');
const { writeTempFile } = require('../lib/temp');
const { BridgeError, badRequest, unavailable } = require('../lib/errors');
const { emptyCapabilities, guessLabel } = require('./cups');

// Strict printer-name allowlist for any Windows operation. The name has
// already been matched against Get-Printer discovery by the server; this
// additionally keeps quotes/backslashes/UNC tricks out of PrintTo and the
// \\localhost\<printer> raw path. Rename such a printer in Windows settings.
const WINDOWS_PRINTER_NAME = /^[A-Za-z0-9][A-Za-z0-9 _.\-()+[\]]*$/;

const SCRIPTS = Object.freeze({
  listPrinters:
    "$ErrorActionPreference='Stop';" +
    '$default=(Get-CimInstance Win32_Printer | Where-Object {$_.Default} | ' +
    'Select-Object -First 1).Name;' +
    '$printers=@(Get-Printer | ForEach-Object {[pscustomobject]@{' +
    'Name=$_.Name;DriverName=$_.DriverName;PortName=$_.PortName;' +
    'PrinterStatus=$_.PrinterStatus.ToString();Shared=[bool]$_.Shared;' +
    'ShareName=$_.ShareName}});' +
    '[pscustomobject]@{defaultPrinter=$default;printers=$printers} | ConvertTo-Json -Depth 4',
  printConfiguration:
    "$ErrorActionPreference='Stop';" +
    'Get-PrintConfiguration -PrinterName $env:BRIDGE_PRINTER | ' +
    'ForEach-Object {[pscustomobject]@{Color=[bool]$_.Color;' +
    'DuplexingMode=$_.DuplexingMode.ToString();PaperSize=$_.PaperSize.ToString()}} | ' +
    'ConvertTo-Json',
  printPdf:
    "$ErrorActionPreference='Stop';" +
    'Start-Process -FilePath $env:BRIDGE_FILE -Verb PrintTo ' +
    "-ArgumentList ('\"' + $env:BRIDGE_PRINTER + '\"')",
  printRaw:
    "$ErrorActionPreference='Stop';" +
    "$destination='\\\\localhost\\' + $env:BRIDGE_PRINTER;" +
    'Copy-Item -LiteralPath $env:BRIDGE_FILE -Destination $destination -Force',
  testPage:
    "$ErrorActionPreference='Stop';" +
    "@('NFS-POS print bridge test'," +
    "'Printer: ' + $env:BRIDGE_PRINTER," +
    "'Time: ' + (Get-Date -Format o)," +
    "'If you can read this, the bridge can reach this printer.') | " +
    'Out-Printer -Name $env:BRIDGE_PRINTER',
  jobStatus:
    "$ErrorActionPreference='Stop';" +
    'Get-PrintJob -PrinterName $env:BRIDGE_PRINTER | ' +
    'Where-Object {$_.Id -eq [int]$env:BRIDGE_JOB_ID} | ' +
    'ForEach-Object {[pscustomobject]@{Id=$_.Id;JobStatus=$_.JobStatus.ToString()}} | ' +
    'ConvertTo-Json',
  cancelJob:
    "$ErrorActionPreference='Stop';" +
    'Remove-PrintJob -PrinterName $env:BRIDGE_PRINTER -ID ([int]$env:BRIDGE_JOB_ID)',
});

function validatePrinterName(name) {
  if (typeof name !== 'string' || name.length > 128 || !WINDOWS_PRINTER_NAME.test(name)) {
    throw badRequest(
      'INVALID_PRINTER_NAME',
      `printer name "${name}" contains characters the bridge will not pass to Windows; ` +
        'rename the printer using letters, digits, spaces and - _ . ( ) + [ ] only',
    );
  }
}

function connectionFromPort(portName) {
  if (!portName) return null;
  const port = String(portName).toUpperCase();
  if (port.startsWith('USB')) return 'usb';
  if (/^(WSD-|IP_|TCP|IPP|HTTP)/.test(port)) return 'network';
  if (/^(LPT|COM|FILE|NUL)/.test(port)) return 'local';
  return null;
}

function mapPrinterStatus(status) {
  switch (String(status || '').toLowerCase()) {
    case 'normal':
    case 'idle':
      return 'idle';
    case 'printing':
    case 'busy':
    case 'processing':
    case 'ioactive':
      return 'printing';
    case 'paused':
    case 'offline':
    case 'error':
    case 'paperjam':
    case 'paperout':
    case 'notavailable':
    case 'dooropen':
      return 'disabled';
    default:
      return 'unknown';
  }
}

function mapJobStatus(status) {
  switch (String(status || '').toLowerCase()) {
    case 'printing':
      return 'PRINTING';
    case 'completed':
      return 'COMPLETED';
    case 'spooling':
    case 'retained':
      return 'QUEUED';
    case 'paused':
      return 'PAUSED';
    case 'error':
    case 'paperout':
    case 'offline':
      return 'ERROR';
    case 'deleting':
    case 'deleted':
      return 'CANCELLED';
    default:
      return 'UNKNOWN';
  }
}

/**
 * Parse Get-Printer JSON. Accepts the bridge's wrapped shape
 * {defaultPrinter, printers:[...]} and, defensively, a bare array or a
 * single printer object (ConvertTo-Json unwraps one-element pipelines).
 */
function parseGetPrinterJson(text) {
  const trimmed = String(text || '').trim();
  if (!trimmed) return { defaultPrinter: null, printers: [] };
  const parsed = JSON.parse(trimmed);
  if (Array.isArray(parsed)) return { defaultPrinter: null, printers: parsed };
  if (parsed && Array.isArray(parsed.printers)) {
    return { defaultPrinter: parsed.defaultPrinter || null, printers: parsed.printers };
  }
  if (parsed && typeof parsed.Name === 'string') {
    return { defaultPrinter: null, printers: [parsed] };
  }
  return { defaultPrinter: null, printers: [] };
}

/** Parse Get-PrintConfiguration JSON into capabilities. Pure; fixture-tested. */
function parsePrintConfigurationJson(text) {
  const capabilities = emptyCapabilities();
  const trimmed = String(text || '').trim();
  if (!trimmed) return capabilities;
  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return capabilities;
  }
  if (Array.isArray(parsed)) parsed = parsed[0];
  if (!parsed || typeof parsed !== 'object') return capabilities;
  if (typeof parsed.Color === 'boolean') capabilities.color = parsed.Color;
  if (typeof parsed.DuplexingMode === 'string') {
    capabilities.duplex = !/^onesided$/i.test(parsed.DuplexingMode);
  }
  if (typeof parsed.PaperSize === 'string' && parsed.PaperSize) {
    // Only the currently configured size is exposed this way; report just it.
    capabilities.mediaSizes = [parsed.PaperSize];
  }
  return capabilities;
}

function createWindowsAdapter(options = {}) {
  const run = options.run || defaultRun;
  const pdfCleanupDelayMs =
    options.pdfCleanupDelayMs !== undefined ? options.pdfCleanupDelayMs : 10 * 60 * 1000;

  function powershell(script, extraEnv = {}) {
    return run(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { env: { ...process.env, ...extraEnv }, timeoutMs: 60000 },
    );
  }

  async function listPrinters() {
    let stdout;
    try {
      stdout = (await powershell(SCRIPTS.listPrinters)).stdout;
    } catch (error) {
      throw unavailable(
        'PRINTER_DISCOVERY_FAILED',
        `Windows printer discovery failed (Get-Printer): ${(error.stderr || error.message || '').trim()}`,
      );
    }
    let discovered;
    try {
      discovered = parseGetPrinterJson(stdout);
    } catch {
      throw unavailable('PRINTER_DISCOVERY_FAILED', 'Get-Printer returned unparseable output');
    }

    const printers = [];
    for (const entry of discovered.printers) {
      if (!entry || typeof entry.Name !== 'string' || !entry.Name) continue;
      let capabilities = emptyCapabilities();
      if (WINDOWS_PRINTER_NAME.test(entry.Name)) {
        try {
          const config = await powershell(SCRIPTS.printConfiguration, {
            BRIDGE_PRINTER: entry.Name,
          });
          capabilities = parsePrintConfigurationJson(config.stdout);
        } catch {
          capabilities = emptyCapabilities(); // undetectable stays null
        }
      }
      capabilities.label = guessLabel(entry.Name, entry.DriverName);
      printers.push({
        key: entry.Name,
        name: entry.Name,
        model: entry.DriverName || null,
        connection: connectionFromPort(entry.PortName),
        isDefault: discovered.defaultPrinter !== null && entry.Name === discovered.defaultPrinter,
        status: mapPrinterStatus(entry.PrinterStatus),
        capabilities,
      });
    }
    return printers;
  }

  async function print({ printer, kind, buffer, copies = 1, media = null }) {
    validatePrinterName(printer.key);
    if (kind === 'pdf') {
      if (copies !== 1 || media) {
        throw badRequest(
          'UNSUPPORTED_ON_WINDOWS',
          'Windows PDF printing via the PrintTo verb cannot control copies or media; ' +
            'send copies=1 without media, or print from a PDF viewer',
        );
      }
      const temp = await writeTempFile(buffer, 'pdf');
      try {
        await powershell(SCRIPTS.printPdf, {
          BRIDGE_PRINTER: printer.key,
          BRIDGE_FILE: temp.filePath,
        });
      } catch (error) {
        await temp.cleanup();
        throw new BridgeError(
          502,
          'PRINT_SUBMIT_FAILED',
          `Windows PrintTo failed for "${printer.key}" (is a default PDF viewer installed?): ` +
            `${(error.stderr || error.message || '').trim()}`,
        );
      }
      // The viewer reads the file asynchronously; delete it later.
      temp.scheduleCleanup(pdfCleanupDelayMs);
      return {
        jobId: null,
        status: 'SUBMITTED',
        warning:
          'handed to the default PDF viewer via PrintTo; Windows gives no spooler job id, ' +
          'so completion cannot be tracked',
      };
    }

    // Raw: copy bytes to the printer share, once per copy.
    const temp = await writeTempFile(buffer, 'bin');
    try {
      for (let i = 0; i < copies; i += 1) {
        await powershell(SCRIPTS.printRaw, {
          BRIDGE_PRINTER: printer.key,
          BRIDGE_FILE: temp.filePath,
        });
      }
    } catch (error) {
      throw new BridgeError(
        502,
        'PRINT_SUBMIT_FAILED',
        `raw copy to \\\\localhost\\${printer.key} failed (is the printer shared under ` +
          `exactly that name?): ${(error.stderr || error.message || '').trim()}`,
      );
    } finally {
      await temp.cleanup();
    }
    return {
      jobId: null,
      status: 'SUBMITTED',
      warning: 'raw bytes copied to the printer share; no spooler job id is available',
    };
  }

  async function test(printer) {
    validatePrinterName(printer.key);
    try {
      await powershell(SCRIPTS.testPage, { BRIDGE_PRINTER: printer.key });
    } catch (error) {
      throw new BridgeError(
        502,
        'PRINT_SUBMIT_FAILED',
        `Windows test page (Out-Printer) failed for "${printer.key}": ` +
          `${(error.stderr || error.message || '').trim()}`,
      );
    }
    return { jobId: null, status: 'SUBMITTED' };
  }

  function validateJobArgs(jobId, printerKey) {
    if (!/^\d{1,10}$/.test(String(jobId))) {
      throw badRequest('INVALID_JOB_ID', 'Windows job id must be a number');
    }
    if (!printerKey) {
      throw badRequest(
        'PRINTER_KEY_REQUIRED',
        'Windows job lookup needs printerKey (Get-PrintJob is per-printer)',
      );
    }
    validatePrinterName(printerKey);
  }

  async function jobStatus(jobId, printerKey) {
    validateJobArgs(jobId, printerKey);
    let stdout;
    try {
      stdout = (await powershell(SCRIPTS.jobStatus, {
        BRIDGE_PRINTER: printerKey,
        BRIDGE_JOB_ID: String(jobId),
      })).stdout;
    } catch (error) {
      throw new BridgeError(
        502,
        'JOB_STATUS_FAILED',
        `Get-PrintJob failed: ${(error.stderr || error.message || '').trim()}`,
      );
    }
    const trimmed = stdout.trim();
    if (!trimmed) return { jobId: String(jobId), status: 'UNKNOWN' }; // gone/purged
    try {
      const parsed = JSON.parse(trimmed);
      const job = Array.isArray(parsed) ? parsed[0] : parsed;
      return { jobId: String(jobId), status: mapJobStatus(job && job.JobStatus) };
    } catch {
      return { jobId: String(jobId), status: 'UNKNOWN' };
    }
  }

  async function cancelJob(jobId, printerKey) {
    validateJobArgs(jobId, printerKey);
    try {
      await powershell(SCRIPTS.cancelJob, {
        BRIDGE_PRINTER: printerKey,
        BRIDGE_JOB_ID: String(jobId),
      });
    } catch (error) {
      throw new BridgeError(
        502,
        'CANCEL_FAILED',
        `Remove-PrintJob failed: ${(error.stderr || error.message || '').trim()}`,
      );
    }
    return { jobId: String(jobId), status: 'CANCEL_REQUESTED' };
  }

  return { platform: 'win32', listPrinters, print, test, jobStatus, cancelJob };
}

module.exports = {
  createWindowsAdapter,
  parseGetPrinterJson,
  parsePrintConfigurationJson,
  mapPrinterStatus,
  mapJobStatus,
  connectionFromPort,
  validatePrinterName,
  WINDOWS_PRINTER_NAME,
  SCRIPTS,
};
