// Codes Center code engine: validation, check digits and module encoders
// for every supported symbology. Pure functions, no DB, no I/O.
//
// GTIN rule (audit 25, frozen): EAN13/EAN8/UPCA/UPCE accept real GTIN
// digits only, with a correct GS1 check digit. A GTIN is NEVER derived
// from an NFS id or any other internal identifier — non-GTIN input is
// rejected. (The legacy lib/nfsLabel.js normalizeEan13() path is untouched
// for compatibility and is not used here, except its ISO EAN-13 module
// encoder for already-validated 13-digit values.)
const { encodeEan13 } = require('../nfsLabel');

const TYPES = ['NFS', 'CODE128', 'CODE39', 'EAN13', 'EAN8', 'UPCA', 'UPCE', 'QR'];
const GTIN_TYPES = ['EAN13', 'EAN8', 'UPCA', 'UPCE'];
const STATUSES = ['ACTIVE', 'DEACTIVATED', 'ARCHIVED'];

const normalizeType = (t) => {
  const s = String(t || '').toUpperCase().replace(/[\s_-]/g, '');
  const map = { NFS: 'NFS', CODE128: 'CODE128', C128: 'CODE128', CODE39: 'CODE39', C39: 'CODE39', EAN13: 'EAN13', EAN8: 'EAN8', UPCA: 'UPCA', UPCE: 'UPCE', QR: 'QR', QRCODE: 'QR' };
  return map[s] || null;
};

// ---- GS1 check digit -------------------------------------------------------
// Weight 3 on every second digit counting from the right (the digit just
// left of the check digit is weighted 3), for any GTIN length.
function gtinCheckDigit(body) {
  const d = String(body);
  let sum = 0;
  for (let i = 0; i < d.length; i++) {
    const fromRight = d.length - 1 - i;
    sum += Number(d[i]) * (fromRight % 2 === 0 ? 3 : 1);
  }
  return String((10 - (sum % 10)) % 10);
}

// UPC-E (8 digits: number-system 0|1, six data digits, check) expands to a
// 12-digit UPC-A; the check digit is the UPC-A check digit of the expansion.
function expandUpcE(value) {
  const v = String(value);
  if (!/^[01]\d{6}\d?$/.test(v)) return null;
  const ns = v[0];
  const d = v.slice(1, 7);
  const last = d[5];
  let manufacturer;
  let product;
  if ('012'.includes(last)) {
    manufacturer = d[0] + d[1] + last + '00';
    product = '00' + d[2] + d[3] + d[4];
  } else if (last === '3') {
    manufacturer = d.slice(0, 3) + '00';
    product = '000' + d[3] + d[4];
  } else if (last === '4') {
    manufacturer = d.slice(0, 4) + '0';
    product = '0000' + d[4];
  } else {
    manufacturer = d.slice(0, 5);
    product = '0000' + last;
  }
  const body = ns + manufacturer + product; // 11 digits
  return body + gtinCheckDigit(body);
}

const GTIN_LENGTHS = { EAN13: 13, EAN8: 8, UPCA: 12, UPCE: 8 };

function validateGtin(type, raw) {
  const value = String(raw ?? '').trim();
  const full = GTIN_LENGTHS[type];
  if (!/^\d+$/.test(value)) {
    return { valid: false, errors: [`${type} must be digits only (a real GTIN); internal codes such as NFS ids cannot be converted to a GTIN`] };
  }
  if (value.length !== full && value.length !== full - 1) {
    return { valid: false, errors: [`${type} must be ${full} digits (or ${full - 1} digits without the check digit), got ${value.length}`] };
  }
  if (type === 'UPCE') {
    if (!'01'.includes(value[0])) return { valid: false, errors: ['UPC-E number system digit must be 0 or 1'] };
    const expanded = expandUpcE(value);
    const check = expanded[11];
    if (value.length === full && value[7] !== check) {
      return { valid: false, errors: [`UPC-E check digit is ${check}, not ${value[7]} (expanded UPC-A ${expanded})`], checkDigit: check, expanded };
    }
    return { valid: true, normalizedValue: value.length === full ? value : value + check, checkDigit: check, expanded, errors: [] };
  }
  const body = value.slice(0, full - 1);
  const check = gtinCheckDigit(body);
  if (value.length === full && value[full - 1] !== check) {
    return { valid: false, errors: [`${type} check digit is ${check}, not ${value[full - 1]}`], checkDigit: check };
  }
  return { valid: true, normalizedValue: body + check, checkDigit: check, errors: [] };
}

// ---- CODE39 ----------------------------------------------------------------
const CODE39_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. $/+%';
const code39CheckChar = (value) => {
  let sum = 0;
  for (const ch of String(value)) sum += CODE39_CHARS.indexOf(ch);
  return CODE39_CHARS[sum % 43];
};

// 12-module patterns (narrow=1, wide=2; 9 elements, 3 wide), start/stop '*'.
const CODE39_PATTERNS = {
  0: '101001101101', 1: '110100101011', 2: '101100101011', 3: '110110010101',
  4: '101001101011', 5: '110100110101', 6: '101100110101', 7: '101001011011',
  8: '110100101101', 9: '101100101101',
  A: '110101001011', B: '101101001011', C: '110110100101', D: '101011001011',
  E: '110101100101', F: '101101100101', G: '101010011011', H: '110101001101',
  I: '101101001101', J: '101011001101', K: '110101010011', L: '101101010011',
  M: '110110101001', N: '101011010011', O: '110101101001', P: '101101101001',
  Q: '101010110011', R: '110101011001', S: '101101011001', T: '101011011001',
  U: '110010101011', V: '100110101011', W: '110011010101', X: '100101101011',
  Y: '110010110101', Z: '100110110101',
  '-': '100101011011', '.': '110010101101', ' ': '100110101101',
  $: '100100100101', '/': '100100101001', '+': '100101001001', '%': '101001001001',
  '*': '100101101101',
};

function encodeCode39(value, { checkDigit = false } = {}) {
  const data = String(value).toUpperCase() + (checkDigit ? code39CheckChar(String(value).toUpperCase()) : '');
  // '*' start/stop, one-module inter-character gap.
  return ('*' + data + '*').split('').map((ch) => CODE39_PATTERNS[ch]).join('0');
}

// ---- CODE128 (subset B) ----------------------------------------------------
// Element widths for values 0..106 (start B = 104, stop = 106).
const CODE128_WIDTHS = (
  '212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 ' +
  '221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 ' +
  '221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 ' +
  '212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 ' +
  '231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 ' +
  '231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 ' +
  '314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 ' +
  '112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 ' +
  '111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 ' +
  '214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 ' +
  '114131 311141 411131 211412 211214 211232 2331112'
).split(' ');

const widthsToBits = (widths) => {
  let bits = '';
  let bar = true;
  for (const w of widths) {
    bits += (bar ? '1' : '0').repeat(Number(w));
    bar = !bar;
  }
  return bits;
};

function code128Values(value) {
  const data = [...String(value)].map((ch) => ch.charCodeAt(0) - 32);
  let sum = 104; // start B
  data.forEach((v, i) => { sum += v * (i + 1); });
  return [104, ...data, sum % 103, 106];
}

const encodeCode128 = (value) => code128Values(value).map((v) => widthsToBits(CODE128_WIDTHS[v])).join('');

// ---- EAN-8 / UPC-A / UPC-E module encoders ---------------------------------
const EAN_L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
const EAN_G = ['0100111', '0110011', '0011011', '0100001', '0011101', '0111001', '0000101', '0010001', '0001001', '0010111'];
const EAN_R = ['1110010', '1100110', '1101100', '1000010', '1011100', '1001110', '1010000', '1000100', '1001000', '1110100'];

function encodeEan8(value) {
  const d = String(value);
  let bits = '101';
  for (let i = 0; i < 4; i++) bits += EAN_L[Number(d[i])];
  bits += '01010';
  for (let i = 4; i < 8; i++) bits += EAN_R[Number(d[i])];
  return bits + '101'; // 67 modules
}

function encodeUpcA(value) {
  const d = String(value);
  let bits = '101';
  for (let i = 0; i < 6; i++) bits += EAN_L[Number(d[i])];
  bits += '01010';
  for (let i = 6; i < 12; i++) bits += EAN_R[Number(d[i])];
  return bits + '101'; // 95 modules
}

// Parity (O = L/odd, E = G/even) of the six UPC-E data digits, selected by
// number-system digit and check digit.
const UPCE_PARITY = {
  0: ['EEEOOO', 'OOOEEE'], 1: ['EEOEOO', 'OOEOEE'], 2: ['EEOOEO', 'OOEEOE'],
  3: ['EEOOOE', 'OOEEEO'], 4: ['EOEEOO', 'OEOOEE'], 5: ['EOOEEO', 'OEEOOE'],
  6: ['EOOOEE', 'OEEEOO'], 7: ['EOEOEO', 'OEOEOE'], 8: ['EOEOOE', 'OEOEEO'],
  9: ['EOOEOE', 'OEEOEO'],
};

function encodeUpcE(value) {
  const d = String(value);
  const parity = UPCE_PARITY[Number(d[7])][Number(d[0])];
  let bits = '101';
  for (let i = 0; i < 6; i++) bits += (parity[i] === 'O' ? EAN_L : EAN_G)[Number(d[1 + i])];
  return bits + '010101'; // 51 modules, no trailing guard (end pattern)
}

// Encode a validated value to a '0'/'1' module string. Throws on invalid.
function encodeBarcode(type, value, opts = {}) {
  const t = normalizeType(type);
  const v = validateCode(t, value, opts);
  if (!v.valid) throw new Error(v.errors.join('; '));
  const val = v.normalizedValue;
  switch (t) {
    case 'NFS':
    case 'CODE128': return { bits: encodeCode128(val), value: val, quietModules: 10 };
    case 'CODE39': return { bits: encodeCode39(val, opts), value: val, quietModules: 10 };
    case 'EAN13': return { bits: encodeEan13(val), value: val, quietModules: 11 };
    case 'EAN8': return { bits: encodeEan8(val), value: val, quietModules: 7 };
    case 'UPCA': return { bits: encodeUpcA(val), value: val, quietModules: 9 };
    case 'UPCE': return { bits: encodeUpcE(val), value: val, quietModules: 9 };
    default: throw new Error(`${t} is not a linear barcode symbology`);
  }
}

// ---- Validation ------------------------------------------------------------
function validateCode(type, rawValue, opts = {}) {
  const t = normalizeType(type);
  if (!t) return { valid: false, type: null, errors: [`Unknown code type: ${type}. Expected one of ${TYPES.join(', ')}`] };
  const value = rawValue == null ? '' : String(rawValue).trim();
  if (GTIN_TYPES.includes(t)) {
    const r = validateGtin(t, value);
    return { ...r, type: t, value, normalizedValue: r.normalizedValue || null };
  }
  switch (t) {
    case 'NFS': {
      if (!/^NFS-\d{3,}$/.test(value)) return { valid: false, type: t, value, errors: ['NFS code must look like NFS-001'] };
      return { valid: true, type: t, value, normalizedValue: value, errors: [] };
    }
    case 'CODE128': {
      if (!value) return { valid: false, type: t, value, errors: ['CODE128 value is empty'] };
      if (value.length > 80) return { valid: false, type: t, value, errors: ['CODE128 value is too long (max 80 characters)'] };
      const bad = [...value].filter((ch) => ch.charCodeAt(0) < 32 || ch.charCodeAt(0) > 126);
      if (bad.length) return { valid: false, type: t, value, errors: [`CODE128 (subset B) cannot encode: ${[...new Set(bad)].join(' ')}`] };
      const values = code128Values(value);
      return { valid: true, type: t, value, normalizedValue: value, checkValue: values[values.length - 2], errors: [] };
    }
    case 'CODE39': {
      const upper = value.toUpperCase();
      if (!upper) return { valid: false, type: t, value, errors: ['CODE39 value is empty'] };
      if (upper.length > 60) return { valid: false, type: t, value, errors: ['CODE39 value is too long (max 60 characters)'] };
      const bad = [...upper].filter((ch) => !CODE39_CHARS.includes(ch));
      if (bad.length) return { valid: false, type: t, value, errors: [`CODE39 cannot encode: ${[...new Set(bad)].join(' ')} (allowed: ${CODE39_CHARS})`] };
      const check = code39CheckChar(upper);
      if (opts.checkDigit && opts.expectCheckDigit && upper.length > 1) {
        // Caller supplied value already including its mod-43 check character.
        const body = upper.slice(0, -1);
        if (code39CheckChar(body) !== upper[upper.length - 1]) {
          return { valid: false, type: t, value, checkDigit: code39CheckChar(body), errors: [`CODE39 mod-43 check character is ${code39CheckChar(body)}, not ${upper[upper.length - 1]}`] };
        }
      }
      return { valid: true, type: t, value: upper, normalizedValue: upper, checkDigit: check, errors: [] };
    }
    case 'QR': {
      if (!value) return { valid: false, type: t, value, errors: ['QR payload is empty'] };
      if (value.length > 1024) return { valid: false, type: t, value, errors: ['QR payload is too long (max 1024 characters)'] };
      return { valid: true, type: t, value, normalizedValue: value, errors: [] };
    }
    default:
      return { valid: false, type: t, value, errors: [`Unsupported type ${t}`] };
  }
}

// ---- QR payload ------------------------------------------------------------
const DEFAULT_QR_CONFIG = {
  includeNfs: true, includeSku: false, includeName: false,
  includePrice: false, includeUrl: false, baseUrl: '', urlTemplate: '', compact: true,
};

function normalizeQrConfig(input = {}) {
  const c = { ...DEFAULT_QR_CONFIG };
  if (input && typeof input === 'object') {
    for (const k of ['includeNfs', 'includeSku', 'includeName', 'includePrice', 'includeUrl', 'compact']) {
      if (typeof input[k] === 'boolean') c[k] = input[k];
    }
    if (typeof input.baseUrl === 'string') c.baseUrl = input.baseUrl.trim().slice(0, 500);
    if (typeof input.urlTemplate === 'string') c.urlTemplate = input.urlTemplate.trim().slice(0, 500);
  }
  return c;
}

// Build the QR payload for a product from the settings config. Compact
// default: NFS only -> the bare NFS code (matches the existing sidebar QR).
// Multiple fields -> compact JSON with short keys, or labelled lines when
// compact is off. A single field is always the bare value.
function buildQrPayload(product = {}, config = {}) {
  const c = normalizeQrConfig(config);
  const fields = [];
  if (c.includeNfs && product.nfsCode) fields.push(['n', 'NFS', String(product.nfsCode)]);
  if (c.includeSku && product.sku) fields.push(['s', 'SKU', String(product.sku)]);
  if (c.includeName && product.name) fields.push(['t', 'Name', String(product.name)]);
  if (c.includePrice && product.sellingPrice != null && Number.isFinite(Number(product.sellingPrice))) {
    fields.push(['p', 'Price', Number(product.sellingPrice).toFixed(2)]);
  }
  if (c.includeUrl && (c.urlTemplate || c.baseUrl)) {
    let url;
    if (c.urlTemplate) {
      url = c.urlTemplate
        .replaceAll('{nfs}', encodeURIComponent(product.nfsCode || ''))
        .replaceAll('{sku}', encodeURIComponent(product.sku || ''))
        .replaceAll('{id}', encodeURIComponent(product.id ?? ''));
    } else {
      const sep = c.baseUrl.includes('?') ? '&' : '?';
      url = `${c.baseUrl}${sep}nfs=${encodeURIComponent(product.nfsCode || '')}`;
    }
    fields.push(['u', 'URL', url]);
  }
  if (fields.length === 0) return String(product.nfsCode || product.sku || product.barcode || '');
  if (fields.length === 1) return fields[0][2];
  if (c.compact) return JSON.stringify(Object.fromEntries(fields.map(([k, , v]) => [k, v])));
  return fields.map(([, label, v]) => `${label}: ${v}`).join('\n');
}

module.exports = {
  TYPES, GTIN_TYPES, STATUSES, normalizeType,
  gtinCheckDigit, expandUpcE, validateCode, validateGtin,
  CODE39_CHARS, code39CheckChar, encodeCode39,
  CODE128_WIDTHS, code128Values, encodeCode128,
  encodeEan8, encodeUpcA, encodeUpcE, encodeBarcode,
  DEFAULT_QR_CONFIG, normalizeQrConfig, buildQrPayload,
};
