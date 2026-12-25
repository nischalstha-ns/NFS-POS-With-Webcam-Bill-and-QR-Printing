'use strict';

/**
 * CUPS adapter shared by Linux and macOS.
 * Discovery: `lpstat -p -d`, `lpstat -v`, `lpoptions -p <printer> [-l]`.
 * Printing:  `lp -d <printer> -n <copies> [-o media=...] <tempfile>`,
 *            raw via `lp -d <printer> -o raw ...`.
 * Jobs:      `lpstat -o` / `lpstat -W completed -o`, `cancel <job-id>`.
 * Every command runs through execFile with a fixed argument array (no shell).
 * The printer name reaching these commands has already been validated by the
 * server against the discovered printer list.
 */

const { defaultRun } = require('../lib/run');
const { writeTempFile } = require('../lib/temp');
const { makeTestPdf } = require('../lib/pdf');
const { BridgeError, badRequest, unavailable } = require('../lib/errors');

const LABEL_HINT = /(label|zebra|tsc|dymo|brother\s*ql|ql-\d|xprinter|godex|hprt|munbyn|rollo|niimbot)/i;
const JOB_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]*-\d+$/;

function emptyCapabilities() {
  return { mediaSizes: null, resolutions: null, color: null, duplex: null, label: null };
}

function guessLabel(name, model) {
  return LABEL_HINT.test(`${name || ''} ${model || ''}`) ? true : null;
}

/** Parse `lpstat -p -d` plus `lpstat -v` output. Pure; fixture-tested. */
function parseLpstat(printersOut, devicesOut) {
  const devices = new Map();
  for (const line of String(devicesOut || '').split(/\r?\n/)) {
    const match = line.match(/^device for (\S+):\s*(\S+)\s*$/);
    if (match) devices.set(match[1], match[2]);
  }

  let defaultPrinter = null;
  const printers = [];
  for (const line of String(printersOut || '').split(/\r?\n/)) {
    const defaultMatch = line.match(/^system default destination:\s*(\S+)\s*$/);
    if (defaultMatch) {
      defaultPrinter = defaultMatch[1];
      continue;
    }
    const match = line.match(/^printer\s+(\S+)\s+(.*)$/);
    if (!match) continue;
    const [, name, rest] = match;
    let status = 'unknown';
    if (/^disabled\b/.test(rest)) status = 'disabled';
    else if (/^now printing\b/.test(rest)) status = 'printing';
    else if (/^is idle\b/.test(rest)) status = 'idle';
    printers.push({ key: name, name, status, deviceUri: devices.get(name) || null });
  }
  for (const printer of printers) {
    printer.isDefault = defaultPrinter !== null && printer.key === defaultPrinter;
  }
  return printers;
}

/** Parse `lpoptions -p <printer>` (key=value pairs, values may be quoted). */
function parseLpoptions(output) {
  const options = {};
  const pattern = /([\w-]+)=('([^']*)'|(\S+))/g;
  let match;
  while ((match = pattern.exec(String(output || ''))) !== null) {
    options[match[1]] = match[3] !== undefined ? match[3] : match[4];
  }
  return options;
}

/** Parse `lpoptions -p <printer> -l` into capabilities. Pure; fixture-tested. */
function parseLpoptionsList(output) {
  const choices = new Map();
  for (const line of String(output || '').split(/\r?\n/)) {
    const match = line.match(/^([\w-]+)\/[^:]*:\s*(.+)$/);
    if (!match) continue;
    const values = match[2].trim().split(/\s+/).map((v) => v.replace(/^\*/, ''));
    choices.set(match[1], values);
  }

  const media = choices.get('PageSize') || choices.get('MediaSize') || choices.get('PageRegion');
  const resolutions = choices.get('Resolution');
  const colorModel = choices.get('ColorModel') || choices.get('ColorMode');
  const duplexChoices = choices.get('Duplex') || choices.get('sides');

  let color = null;
  if (colorModel) {
    color = colorModel.some((v) => /^(rgb|cmyk|color|colour)$/i.test(v));
  }
  let duplex = null;
  if (duplexChoices) {
    duplex = duplexChoices.some((v) => !/^(none|one-sided|off)$/i.test(v));
  }
  return {
    mediaSizes: media && media.length ? media : null,
    resolutions: resolutions && resolutions.length ? resolutions : null,
    color,
    duplex,
    label: null, // filled by caller from name/model heuristic
  };
}

function connectionFromUri(uri) {
  if (!uri) return null;
  const scheme = uri.split(':')[0].toLowerCase();
  if (scheme === 'usb') return 'usb';
  if (['ipp', 'ipps', 'socket', 'lpd', 'http', 'https', 'dnssd', 'mdns'].includes(scheme)) {
    return 'network';
  }
  if (['file', 'parallel', 'serial', 'bluetooth'].includes(scheme)) return 'local';
  return null;
}

/** Extract the CUPS job id from `lp` output: "request id is NAME-123 (1 file(s))". */
function parseLpJobId(output) {
  const match = String(output || '').match(/request id is\s+(\S+-\d+)/);
  return match ? match[1] : null;
}

function isNoDestinations(error) {
  const text = `${error.stderr || ''} ${error.stdout || ''} ${error.message || ''}`;
  return /no destinations added|no printers|no default destination/i.test(text) &&
    !/command not found|ENOENT/i.test(text);
}

function createCupsAdapter(options = {}) {
  const run = options.run || defaultRun;
  const platform = options.platform || process.platform;

  async function listPrinters() {
    let printersOut;
    try {
      printersOut = (await run('lpstat', ['-p', '-d'])).stdout;
    } catch (error) {
      if (isNoDestinations(error)) return [];
      throw unavailable(
        'PRINTER_DISCOVERY_FAILED',
        `CUPS printer discovery failed (lpstat): ${error.stderr || error.message}`.trim(),
      );
    }
    let devicesOut = '';
    try {
      devicesOut = (await run('lpstat', ['-v'])).stdout;
    } catch {
      devicesOut = ''; // connection type stays null; discovery itself worked
    }

    const found = parseLpstat(printersOut, devicesOut);
    const printers = [];
    for (const entry of found) {
      let model = null;
      let displayName = entry.name;
      let capabilities = emptyCapabilities();
      try {
        const opts = parseLpoptions((await run('lpoptions', ['-p', entry.key])).stdout);
        model = opts['make-and-model'] || null;
        if (opts['printer-info']) displayName = opts['printer-info'];
      } catch {
        // model/name stay at defaults; never invent them
      }
      try {
        capabilities = parseLpoptionsList(
          (await run('lpoptions', ['-p', entry.key, '-l'])).stdout,
        );
      } catch {
        capabilities = emptyCapabilities();
      }
      capabilities.label = guessLabel(`${entry.key} ${displayName}`, model);
      printers.push({
        key: entry.key,
        name: displayName,
        model,
        connection: connectionFromUri(entry.deviceUri),
        isDefault: entry.isDefault,
        status: entry.status,
        capabilities,
      });
    }
    return printers;
  }

  async function submit(printer, buffer, extension, lpOptions, copies) {
    const temp = await writeTempFile(buffer, extension);
    try {
      const args = ['-d', printer.key, '-n', String(copies), '-t', 'NFS-POS', ...lpOptions, temp.filePath];
      const { stdout } = await run('lp', args);
      const jobId = parseLpJobId(stdout);
      return {
        jobId,
        status: 'SUBMITTED',
        ...(jobId ? {} : { warning: 'lp accepted the job but its job id could not be parsed' }),
      };
    } catch (error) {
      throw new BridgeError(
        502,
        'PRINT_SUBMIT_FAILED',
        `lp failed for printer "${printer.key}": ${(error.stderr || error.message || '').trim()}`,
      );
    } finally {
      await temp.cleanup(); // lp has copied the job into the spooler by now
    }
  }

  async function print({ printer, kind, buffer, copies = 1, media = null }) {
    if (kind === 'raw') {
      return submit(printer, buffer, 'bin', ['-o', 'raw'], copies);
    }
    const lpOptions = media ? ['-o', `media=${media}`] : [];
    return submit(printer, buffer, 'pdf', lpOptions, copies);
  }

  async function test(printer) {
    const pdf = makeTestPdf([
      'NFS-POS print bridge test',
      `Printer: ${printer.name} (${printer.key})`,
      `Platform: ${platform}`,
      `Time: ${new Date().toISOString()}`,
      'If you can read this, the bridge can reach this printer.',
    ]);
    return submit(printer, pdf, 'pdf', [], 1);
  }

  function validateJobId(jobId) {
    if (typeof jobId !== 'string' || !JOB_ID_PATTERN.test(jobId)) {
      throw badRequest('INVALID_JOB_ID', 'job id must look like <printer>-<number>');
    }
  }

  async function jobStatus(jobId) {
    validateJobId(jobId);
    const queued = (await run('lpstat', ['-o'])).stdout;
    if (queued.split(/\r?\n/).some((line) => line.startsWith(`${jobId} `) || line === jobId)) {
      return { jobId, status: 'QUEUED' };
    }
    let completed = '';
    try {
      completed = (await run('lpstat', ['-W', 'completed', '-o'])).stdout;
    } catch {
      completed = '';
    }
    if (completed.split(/\r?\n/).some((line) => line.startsWith(`${jobId} `) || line === jobId)) {
      return { jobId, status: 'COMPLETED' };
    }
    // Purged from history or never existed: say so, never guess COMPLETED.
    return { jobId, status: 'UNKNOWN' };
  }

  async function cancelJob(jobId) {
    validateJobId(jobId);
    try {
      await run('cancel', [jobId]);
    } catch (error) {
      throw new BridgeError(
        502,
        'CANCEL_FAILED',
        `cancel failed for job "${jobId}": ${(error.stderr || error.message || '').trim()}`,
      );
    }
    return { jobId, status: 'CANCEL_REQUESTED' };
  }

  return { platform, listPrinters, print, test, jobStatus, cancelJob };
}

module.exports = {
  createCupsAdapter,
  parseLpstat,
  parseLpoptions,
  parseLpoptionsList,
  parseLpJobId,
  connectionFromUri,
  emptyCapabilities,
  guessLabel,
  JOB_ID_PATTERN,
};
