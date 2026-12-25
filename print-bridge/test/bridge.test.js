'use strict';

// Run: node --test   (from print-bridge/)
// No real printer, CUPS or PowerShell is touched: adapter command execution
// is injected/stubbed everywhere.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
  createBridge,
  resolveToken,
  tokenMatches,
  isAllowedOrigin,
} = require('../server');
const cups = require('../adapters/cups');
const win = require('../adapters/windows');
const { makeTestPdf } = require('../lib/pdf');

const TOKEN = 'test-token-0123456789abcdef';

/* ------------------------------ fixtures ------------------------------ */

const LPSTAT_P = [
  'printer HP_LaserJet is idle.  enabled since Mon 22 Dec 2026 10:00:00 AM',
  'printer Zebra_ZD421 now printing Zebra_ZD421-42.  enabled since Mon 22 Dec 2026 10:01:00 AM',
  'printer Old_Epson disabled since Sun 21 Dec 2026 09:00:00 AM -',
  '\tPaused by user',
  'system default destination: HP_LaserJet',
].join('\n');

const LPSTAT_V = [
  'device for HP_LaserJet: usb://HP/LaserJet?serial=ABC',
  'device for Zebra_ZD421: socket://192.168.1.50:9100',
  'device for Old_Epson: lpd://192.168.1.60/queue',
].join('\n');

const LPOPTIONS = "copies=1 device-uri='usb://HP/LaserJet' finishings=3 " +
  "make-and-model='HP LaserJet Pro M404' printer-info='HP LaserJet (counter)' " +
  "printer-is-accepting-jobs=true printer-state=3";

const LPOPTIONS_L = [
  'PageSize/Media Size: *A4 Letter Legal A5',
  'ColorModel/Color Model: *Gray RGB CMYK',
  'Duplex/Double-Sided Printing: None *DuplexNoTumble DuplexTumble',
  'Resolution/Resolution: *600dpi 1200dpi',
  'InputSlot/Media Source: *Tray1 Tray2',
].join('\n');

const GET_PRINTER_JSON = JSON.stringify({
  defaultPrinter: 'HP LaserJet',
  printers: [
    {
      Name: 'HP LaserJet', DriverName: 'HP LaserJet Pro M404', PortName: 'USB001',
      PrinterStatus: 'Normal', Shared: true, ShareName: 'HP LaserJet',
    },
    {
      Name: 'Zebra ZD421', DriverName: 'ZDesigner ZD421', PortName: 'WSD-abc123',
      PrinterStatus: 'Printing', Shared: false, ShareName: null,
    },
  ],
});

const PRINT_CONFIG_JSON = JSON.stringify({
  Color: true, DuplexingMode: 'TwoSidedLongEdge', PaperSize: 'A4',
});

/** Stub runner: records calls, replies from a handler(file, args, options). */
function stubRun(handler) {
  const calls = [];
  const run = async (file, args, options = {}) => {
    calls.push({ file, args, options });
    const result = handler(file, args, options);
    if (result instanceof Error) throw result;
    return { stdout: result || '', stderr: '' };
  };
  run.calls = calls;
  return run;
}

/* --------------------------- CUPS parsers ----------------------------- */

test('parseLpstat: statuses, default, devices', () => {
  const printers = cups.parseLpstat(LPSTAT_P, LPSTAT_V);
  assert.equal(printers.length, 3);
  assert.deepEqual(
    printers.map((p) => [p.key, p.status, p.isDefault]),
    [
      ['HP_LaserJet', 'idle', true],
      ['Zebra_ZD421', 'printing', false],
      ['Old_Epson', 'disabled', false],
    ],
  );
  assert.equal(cups.connectionFromUri(printers[0].deviceUri), 'usb');
  assert.equal(cups.connectionFromUri(printers[1].deviceUri), 'network');
});

test('parseLpstat: no default destination', () => {
  const printers = cups.parseLpstat(
    'printer Solo is idle.  enabled since Mon\nno system default destination',
    '',
  );
  assert.equal(printers.length, 1);
  assert.equal(printers[0].isDefault, false);
  assert.equal(printers[0].deviceUri, null);
});

test('parseLpoptions: quoted make-and-model and printer-info', () => {
  const opts = cups.parseLpoptions(LPOPTIONS);
  assert.equal(opts['make-and-model'], 'HP LaserJet Pro M404');
  assert.equal(opts['printer-info'], 'HP LaserJet (counter)');
});

test('parseLpoptionsList: media, color, duplex, resolutions', () => {
  const caps = cups.parseLpoptionsList(LPOPTIONS_L);
  assert.deepEqual(caps.mediaSizes, ['A4', 'Letter', 'Legal', 'A5']);
  assert.deepEqual(caps.resolutions, ['600dpi', '1200dpi']);
  assert.equal(caps.color, true);
  assert.equal(caps.duplex, true);
});

test('parseLpoptionsList: mono + no duplex; empty output stays null', () => {
  const caps = cups.parseLpoptionsList(
    'PageSize/Media Size: *Letter\nColorModel/Color Model: *Gray\nDuplex/Double-Sided: *None',
  );
  assert.equal(caps.color, false);
  assert.equal(caps.duplex, false);
  assert.deepEqual(cups.parseLpoptionsList(''), {
    mediaSizes: null, resolutions: null, color: null, duplex: null, label: null,
  });
});

test('parseLpJobId', () => {
  assert.equal(cups.parseLpJobId('request id is HP_LaserJet-123 (1 file(s))'), 'HP_LaserJet-123');
  assert.equal(cups.parseLpJobId('something else'), null);
});

/* --------------------------- CUPS adapter ----------------------------- */

function cupsStubRun() {
  return stubRun((file, args) => {
    if (file === 'lpstat' && args[0] === '-p') return LPSTAT_P;
    if (file === 'lpstat' && args[0] === '-v') return LPSTAT_V;
    if (file === 'lpoptions' && args.includes('-l')) return LPOPTIONS_L;
    if (file === 'lpoptions') return LPOPTIONS;
    if (file === 'lp') return `request id is ${args[1]}-77 (1 file(s))`;
    if (file === 'lpstat' && args.includes('completed')) return 'HP_LaserJet-70 user 1024 Mon\n';
    if (file === 'lpstat') return 'HP_LaserJet-71 user 2048 Mon\n';
    if (file === 'cancel') return '';
    throw new Error(`unexpected command ${file} ${args.join(' ')}`);
  });
}

test('cups listPrinters: full shape with capabilities', async () => {
  const adapter = cups.createCupsAdapter({ run: cupsStubRun(), platform: 'linux' });
  const printers = await adapter.listPrinters();
  assert.equal(printers.length, 3);
  const hp = printers[0];
  assert.equal(hp.key, 'HP_LaserJet');
  assert.equal(hp.name, 'HP LaserJet (counter)');
  assert.equal(hp.model, 'HP LaserJet Pro M404');
  assert.equal(hp.connection, 'usb');
  assert.equal(hp.isDefault, true);
  assert.equal(hp.status, 'idle');
  assert.deepEqual(hp.capabilities.mediaSizes, ['A4', 'Letter', 'Legal', 'A5']);
  assert.equal(printers[1].capabilities.label, true); // Zebra hint
});

test('cups listPrinters: no destinations -> empty list, missing lpstat -> 503', async () => {
  const none = cups.createCupsAdapter({
    run: stubRun(() => {
      const e = new Error('lpstat: No destinations added.');
      e.stderr = 'lpstat: No destinations added.';
      return e;
    }),
  });
  assert.deepEqual(await none.listPrinters(), []);

  const missing = cups.createCupsAdapter({
    run: stubRun(() => {
      const e = new Error('spawn lpstat ENOENT');
      e.code = 'ENOENT';
      return e;
    }),
  });
  await assert.rejects(missing.listPrinters(), (e) => e.statusCode === 503);
});

test('cups print pdf: fixed lp args, media, copies, job id, temp cleanup', async () => {
  const run = cupsStubRun();
  const adapter = cups.createCupsAdapter({ run, platform: 'linux' });
  const printer = { key: 'HP_LaserJet', name: 'HP' };
  const result = await adapter.print({
    printer, kind: 'pdf', buffer: makeTestPdf(['hi']), copies: 2, media: 'A4',
  });
  assert.deepEqual(result, { jobId: 'HP_LaserJet-77', status: 'SUBMITTED' });
  const lp = run.calls.find((c) => c.file === 'lp');
  assert.deepEqual(lp.args.slice(0, 8),
    ['-d', 'HP_LaserJet', '-n', '2', '-t', 'NFS-POS', '-o', 'media=A4']);
  assert.ok(lp.args[8].endsWith('.pdf'));
  assert.equal(fs.existsSync(lp.args[8]), false); // temp file cleaned up
});

test('cups print raw: -o raw and no media option', async () => {
  const run = cupsStubRun();
  const adapter = cups.createCupsAdapter({ run, platform: 'darwin' });
  const result = await adapter.print({
    printer: { key: 'Zebra_ZD421', name: 'Zebra' },
    kind: 'raw', language: 'zpl', buffer: Buffer.from('^XA^XZ'), copies: 1,
  });
  assert.equal(result.status, 'SUBMITTED');
  const lp = run.calls.find((c) => c.file === 'lp');
  assert.ok(lp.args.includes('raw'));
  assert.ok(!lp.args.some((a) => a.startsWith('media=')));
});

test('cups jobStatus queued/completed/unknown + cancel + bad id rejected', async () => {
  const run = cupsStubRun();
  const adapter = cups.createCupsAdapter({ run, platform: 'linux' });
  assert.deepEqual(await adapter.jobStatus('HP_LaserJet-71'),
    { jobId: 'HP_LaserJet-71', status: 'QUEUED' });
  assert.deepEqual(await adapter.jobStatus('HP_LaserJet-70'),
    { jobId: 'HP_LaserJet-70', status: 'COMPLETED' });
  assert.deepEqual(await adapter.jobStatus('HP_LaserJet-999'),
    { jobId: 'HP_LaserJet-999', status: 'UNKNOWN' });
  assert.deepEqual(await adapter.cancelJob('HP_LaserJet-71'),
    { jobId: 'HP_LaserJet-71', status: 'CANCEL_REQUESTED' });
  assert.deepEqual(run.calls.at(-1), { file: 'cancel', args: ['HP_LaserJet-71'], options: {} });
  await assert.rejects(adapter.jobStatus('-oProxyCommand=evil'), (e) => e.statusCode === 400);
  await assert.rejects(adapter.cancelJob('../../etc/passwd'), (e) => e.statusCode === 400);
});

test('makeTestPdf produces a real PDF header and escapes text', () => {
  const pdf = makeTestPdf(['Test (printer) \\ name']);
  assert.equal(pdf.subarray(0, 5).toString('latin1'), '%PDF-');
  assert.ok(pdf.toString('latin1').includes('\\(printer\\)'));
});

/* -------------------------- Windows parsers --------------------------- */

test('parseGetPrinterJson: wrapped, bare array, single object, empty', () => {
  const wrapped = win.parseGetPrinterJson(GET_PRINTER_JSON);
  assert.equal(wrapped.defaultPrinter, 'HP LaserJet');
  assert.equal(wrapped.printers.length, 2);
  assert.equal(win.parseGetPrinterJson('[{"Name":"Solo"}]').printers.length, 1);
  assert.equal(win.parseGetPrinterJson('{"Name":"Solo"}').printers.length, 1);
  assert.deepEqual(win.parseGetPrinterJson(''), { defaultPrinter: null, printers: [] });
});

test('parsePrintConfigurationJson + status mapping', () => {
  const caps = win.parsePrintConfigurationJson(PRINT_CONFIG_JSON);
  assert.equal(caps.color, true);
  assert.equal(caps.duplex, true);
  assert.deepEqual(caps.mediaSizes, ['A4']);
  assert.equal(win.parsePrintConfigurationJson('{"Color":false,"DuplexingMode":"OneSided"}').duplex, false);
  assert.equal(win.mapPrinterStatus('Normal'), 'idle');
  assert.equal(win.mapPrinterStatus('Offline'), 'disabled');
  assert.equal(win.mapJobStatus('Printing'), 'PRINTING');
  assert.equal(win.mapJobStatus('Spooling'), 'QUEUED');
  assert.equal(win.mapJobStatus('Whatever'), 'UNKNOWN');
});

/* -------------------------- Windows adapter --------------------------- */

function windowsStubRun(overrides = {}) {
  return stubRun((file, args, options) => {
    assert.equal(file, 'powershell.exe');
    assert.deepEqual(args.slice(0, 3), ['-NoProfile', '-NonInteractive', '-Command']);
    const script = args[3];
    // The printer name must never be interpolated into the fixed script.
    if (options.env && options.env.BRIDGE_PRINTER) {
      assert.ok(!script.includes(options.env.BRIDGE_PRINTER),
        'printer name leaked into PowerShell script');
    }
    if (script === win.SCRIPTS.listPrinters) return GET_PRINTER_JSON;
    if (script === win.SCRIPTS.printConfiguration) return PRINT_CONFIG_JSON;
    if (script === win.SCRIPTS.jobStatus) return '{"Id":7,"JobStatus":"Printing"}';
    if (overrides[script]) return overrides[script];
    return '';
  });
}

test('windows listPrinters: shape, default, connection, capabilities', async () => {
  const adapter = win.createWindowsAdapter({ run: windowsStubRun() });
  const printers = await adapter.listPrinters();
  assert.equal(printers.length, 2);
  assert.equal(printers[0].key, 'HP LaserJet');
  assert.equal(printers[0].isDefault, true);
  assert.equal(printers[0].connection, 'usb');
  assert.equal(printers[0].status, 'idle');
  assert.equal(printers[0].capabilities.color, true);
  assert.equal(printers[1].connection, 'network');
  assert.equal(printers[1].capabilities.label, true);
});

test('windows print pdf: SUBMITTED with null jobId; copies/media rejected', async () => {
  const run = windowsStubRun();
  const adapter = win.createWindowsAdapter({ run, pdfCleanupDelayMs: 0 });
  const printer = { key: 'HP LaserJet', name: 'HP LaserJet' };
  const result = await adapter.print({
    printer, kind: 'pdf', buffer: makeTestPdf(['hi']), copies: 1,
  });
  assert.equal(result.status, 'SUBMITTED');
  assert.equal(result.jobId, null);
  const call = run.calls.at(-1);
  assert.equal(call.args[3], win.SCRIPTS.printPdf);
  assert.equal(call.options.env.BRIDGE_PRINTER, 'HP LaserJet');
  assert.ok(call.options.env.BRIDGE_FILE.endsWith('.pdf'));

  await assert.rejects(
    adapter.print({ printer, kind: 'pdf', buffer: makeTestPdf(['hi']), copies: 2 }),
    (e) => e.code === 'UNSUPPORTED_ON_WINDOWS',
  );
  await assert.rejects(
    adapter.print({ printer, kind: 'pdf', buffer: makeTestPdf(['hi']), copies: 1, media: 'A4' }),
    (e) => e.code === 'UNSUPPORTED_ON_WINDOWS',
  );
});

test('windows raw: copy to share per copy; strict name validation', async () => {
  const run = windowsStubRun();
  const adapter = win.createWindowsAdapter({ run });
  const result = await adapter.print({
    printer: { key: 'Zebra ZD421', name: 'Zebra ZD421' },
    kind: 'raw', language: 'zpl', buffer: Buffer.from('^XA^XZ'), copies: 3,
  });
  assert.equal(result.status, 'SUBMITTED');
  assert.equal(run.calls.filter((c) => c.args[3] === win.SCRIPTS.printRaw).length, 3);
  assert.throws(() => win.validatePrinterName('Evil"; Remove-Item C:\\'),
    (e) => e.code === 'INVALID_PRINTER_NAME');
  assert.throws(() => win.validatePrinterName('\\\\server\\share'),
    (e) => e.code === 'INVALID_PRINTER_NAME');
});

test('windows test page, job status and cancel need printerKey', async () => {
  const run = windowsStubRun();
  const adapter = win.createWindowsAdapter({ run });
  const printer = { key: 'HP LaserJet', name: 'HP LaserJet' };
  assert.deepEqual(await adapter.test(printer), { jobId: null, status: 'SUBMITTED' });
  assert.equal(run.calls.at(-1).args[3], win.SCRIPTS.testPage);
  assert.deepEqual(await adapter.jobStatus('7', 'HP LaserJet'),
    { jobId: '7', status: 'PRINTING' });
  assert.deepEqual(await adapter.cancelJob('7', 'HP LaserJet'),
    { jobId: '7', status: 'CANCEL_REQUESTED' });
  await assert.rejects(adapter.jobStatus('7'), (e) => e.code === 'PRINTER_KEY_REQUIRED');
  await assert.rejects(adapter.cancelJob('7; evil', 'HP LaserJet'),
    (e) => e.code === 'INVALID_JOB_ID');
});

/* ------------------------------ token --------------------------------- */

test('resolveToken: env wins, short env rejected, file generated 0600 and reused', () => {
  assert.deepEqual(
    resolveToken({ env: { BRIDGE_TOKEN: 'x'.repeat(20) } }),
    { token: 'x'.repeat(20), source: 'env' },
  );
  assert.throws(() => resolveToken({ env: { BRIDGE_TOKEN: 'short' } }), /too short/);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-token-test-'));
  const tokenFile = path.join(dir, '.bridge-token');
  try {
    const first = resolveToken({ env: {}, tokenFile });
    assert.equal(first.source, 'generated');
    assert.equal(first.token.length, 64);
    if (process.platform !== 'win32') {
      assert.equal(fs.statSync(tokenFile).mode & 0o777, 0o600);
    }
    const second = resolveToken({ env: {}, tokenFile });
    assert.deepEqual(second, { token: first.token, source: 'file' });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('tokenMatches and isAllowedOrigin', () => {
  assert.equal(tokenMatches(TOKEN, TOKEN), true);
  assert.equal(tokenMatches('wrong', TOKEN), false);
  assert.equal(tokenMatches(undefined, TOKEN), false);
  assert.equal(isAllowedOrigin('http://localhost:3000'), true);
  assert.equal(isAllowedOrigin('http://127.0.0.1:1995'), true);
  assert.equal(isAllowedOrigin('https://evil.example.com'), false);
  assert.equal(isAllowedOrigin('http://localhost.evil.example.com'), false);
  assert.equal(isAllowedOrigin('not a url'), false);
});

/* ------------------------------ server -------------------------------- */

function stubAdapter() {
  const printer = {
    key: 'HP_LaserJet', name: 'HP LaserJet', model: 'M404', connection: 'usb',
    isDefault: true, status: 'idle',
    capabilities: {
      mediaSizes: ['A4', 'Letter'], resolutions: ['600dpi'],
      color: true, duplex: true, label: null,
    },
  };
  const calls = { print: [], test: [], jobStatus: [], cancelJob: [] };
  return {
    platform: 'linux',
    calls,
    async listPrinters() { return [printer]; },
    async print(payload) {
      calls.print.push(payload);
      return { jobId: 'HP_LaserJet-99', status: 'SUBMITTED' };
    },
    async test(p) {
      calls.test.push(p);
      return { jobId: 'HP_LaserJet-100', status: 'SUBMITTED' };
    },
    async jobStatus(jobId, printerKey) {
      calls.jobStatus.push([jobId, printerKey]);
      return { jobId, status: 'QUEUED' };
    },
    async cancelJob(jobId, printerKey) {
      calls.cancelJob.push([jobId, printerKey]);
      return { jobId, status: 'CANCEL_REQUESTED' };
    },
  };
}

async function withBridge(options, fn) {
  const bridge = createBridge({
    adapter: stubAdapter(), token: TOKEN, host: '127.0.0.1', port: 0,
    logger: { log() {}, warn() {} }, ...options,
  });
  const address = await bridge.listen();
  const base = `http://127.0.0.1:${address.port}`;
  try {
    await fn(base, bridge);
  } finally {
    await bridge.close();
  }
}

const auth = { 'x-bridge-token': TOKEN, 'Content-Type': 'application/json' };

test('GET /health: no auth, exact shape', async () => {
  await withBridge({}, async (base) => {
    const res = await fetch(`${base}/health`);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true, platform: 'linux', version: '1.0.0' });
  });
});

test('auth: missing/wrong token rejected, correct token accepted', async () => {
  await withBridge({}, async (base) => {
    assert.equal((await fetch(`${base}/printers`)).status, 401);
    assert.equal((await fetch(`${base}/printers`, {
      headers: { 'x-bridge-token': 'wrong-token-value' },
    })).status, 401);
    const ok = await fetch(`${base}/printers`, { headers: auth });
    assert.equal(ok.status, 200);
    const body = await ok.json();
    assert.equal(body.printers[0].key, 'HP_LaserJet');
    assert.deepEqual(Object.keys(body.printers[0]).sort(),
      ['capabilities', 'connection', 'isDefault', 'key', 'model', 'name', 'status']);
  });
});

test('origin: foreign origin rejected even with token, localhost allowed', async () => {
  await withBridge({}, async (base) => {
    const evil = await fetch(`${base}/printers`, {
      headers: { ...auth, Origin: 'https://evil.example.com' },
    });
    assert.equal(evil.status, 403);
    const local = await fetch(`${base}/printers`, {
      headers: { ...auth, Origin: 'http://localhost:3000' },
    });
    assert.equal(local.status, 200);
  });
});

test('POST /print pdf: happy path reaches adapter with decoded buffer', async () => {
  await withBridge({}, async (base, bridge) => {
    const pdf = makeTestPdf(['label']);
    const res = await fetch(`${base}/print`, {
      method: 'POST', headers: auth,
      body: JSON.stringify({
        printerKey: 'HP_LaserJet', kind: 'pdf',
        dataBase64: pdf.toString('base64'), copies: 2, media: 'A4',
      }),
    });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { jobId: 'HP_LaserJet-99', status: 'SUBMITTED' });
    const payload = bridge.adapter.calls.print[0];
    assert.ok(Buffer.compare(payload.buffer, pdf) === 0);
    assert.equal(payload.copies, 2);
    assert.equal(payload.media, 'A4');
  });
});

test('POST /print raw: language gate', async () => {
  await withBridge({}, async (base, bridge) => {
    const dataBase64 = Buffer.from('^XA^XZ').toString('base64');
    for (const language of [undefined, 'pcl', 'ESC/POS', '']) {
      const res = await fetch(`${base}/print`, {
        method: 'POST', headers: auth,
        body: JSON.stringify({ printerKey: 'HP_LaserJet', kind: 'raw', language, dataBase64 }),
      });
      assert.equal(res.status, 400, `language=${language}`);
      assert.equal((await res.json()).error.code, 'RAW_LANGUAGE_REQUIRED');
    }
    const ok = await fetch(`${base}/print`, {
      method: 'POST', headers: auth,
      body: JSON.stringify({
        printerKey: 'HP_LaserJet', kind: 'raw', language: 'zpl', dataBase64,
      }),
    });
    assert.equal(ok.status, 200);
    assert.equal(bridge.adapter.calls.print.length, 1);
  });
});

test('POST /print validation: unknown printer, bad pdf, bad copies, bad media', async () => {
  await withBridge({}, async (base, bridge) => {
    const pdf64 = makeTestPdf(['x']).toString('base64');
    const post = (body) => fetch(`${base}/print`, {
      method: 'POST', headers: auth, body: JSON.stringify(body),
    });

    let res = await post({ printerKey: 'Not_A_Printer', kind: 'pdf', dataBase64: pdf64 });
    assert.equal(res.status, 404);
    assert.equal((await res.json()).error.code, 'PRINTER_NOT_FOUND');

    res = await post({
      printerKey: 'HP_LaserJet', kind: 'pdf',
      dataBase64: Buffer.from('not a pdf').toString('base64'),
    });
    assert.equal(res.status, 400);

    res = await post({ printerKey: 'HP_LaserJet', kind: 'pdf', dataBase64: '!!!' });
    assert.equal(res.status, 400);

    res = await post({ printerKey: 'HP_LaserJet', kind: 'pdf', dataBase64: pdf64, copies: 0 });
    assert.equal(res.status, 400);

    res = await post({
      printerKey: 'HP_LaserJet', kind: 'pdf', dataBase64: pdf64, media: 'A4 -o evil',
    });
    assert.equal(res.status, 400);

    res = await post({
      printerKey: 'HP_LaserJet', kind: 'pdf', dataBase64: pdf64, media: 'Tabloid',
    });
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error.code, 'MEDIA_NOT_SUPPORTED');

    assert.equal(bridge.adapter.calls.print.length, 0); // nothing reached a printer
  });
});

test('POST /test, GET /jobs/:id, POST /jobs/:id/cancel', async () => {
  await withBridge({}, async (base, bridge) => {
    let res = await fetch(`${base}/test`, {
      method: 'POST', headers: auth, body: JSON.stringify({ printerKey: 'HP_LaserJet' }),
    });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).status, 'SUBMITTED');

    res = await fetch(`${base}/test`, {
      method: 'POST', headers: auth, body: JSON.stringify({ printerKey: 'Nope' }),
    });
    assert.equal(res.status, 404);

    res = await fetch(`${base}/jobs/HP_LaserJet-99`, { headers: auth });
    assert.deepEqual(await res.json(), { jobId: 'HP_LaserJet-99', status: 'QUEUED' });

    res = await fetch(`${base}/jobs/HP_LaserJet-99/cancel`, {
      method: 'POST', headers: auth, body: JSON.stringify({}),
    });
    assert.deepEqual(await res.json(),
      { jobId: 'HP_LaserJet-99', status: 'CANCEL_REQUESTED' });
    assert.equal(bridge.adapter.calls.cancelJob.length, 1);
  });
});

test('body size cap and unknown routes', async () => {
  await withBridge({ maxBodyBytes: 1024 }, async (base) => {
    const res = await fetch(`${base}/print`, {
      method: 'POST', headers: auth,
      body: JSON.stringify({
        printerKey: 'HP_LaserJet', kind: 'pdf', dataBase64: 'A'.repeat(4096),
      }),
    });
    assert.equal(res.status, 413);

    const notFound = await fetch(`${base}/nope`, { headers: auth });
    assert.equal(notFound.status, 404);
    const wrongMethod = await fetch(`${base}/printers`, { method: 'DELETE', headers: auth });
    assert.equal(wrongMethod.status, 405);
  });
});
