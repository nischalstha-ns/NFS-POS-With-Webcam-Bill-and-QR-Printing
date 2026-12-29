const express = require('express');
const { z } = require('zod');
const prisma = require('../lib/prisma');
const { requireAuth, requireAdmin, requireManagerOrAdmin, requireSettingsUnlock, readSession, verifyPassword, issueSettingsUnlock, readSettingsUnlock, revokeSettingsUnlock } = require('../middleware/auth');
const { audit } = require('../lib/audit');
const { CURRENCIES, symbolFor } = require('../lib/currency');
const { saveSignature } = require('../lib/signatures');
const { savePaymentQr, readPaymentQr, NAME_RE: QR_NAME_RE } = require('../lib/paymentQr');
const { NEPAL_METHODS } = require('../lib/nepalPayments');

const { getSettings } = require('../lib/settings');
const { hasValidSetupToken } = require('../lib/setupToken');
const { encryptJson, decryptJson } = require('../lib/secretBox');
const {
  validateBackendConfig,
  maskedBackendConfig,
  mergeWithStored,
  storedSecretToNewDestination,
  probeBackend,
} = require('../lib/backendConnection');
const router = express.Router();

// Field validators with NO `.default()` — shared by both schemas below.
// Zod's `.default()` fires whenever a key is absent, which is exactly
// wrong for a partial PATCH-style update: `settingsSchema.partial()` would
// still silently fill in every omitted field with its default, resetting
// it in the database rather than leaving it untouched. (Confirmed via
// `z.object({x: z.boolean().default(false)}).partial().safeParse({})` ->
// `{x: false}` — the key is present with the default, not absent.)
const fields = {
  shopName: z.string().trim().min(1).max(120),
  legalName: z.string().trim().max(160).optional().or(z.literal('')),
  address1: z.string().trim().min(1).max(200),
  address2: z.string().trim().max(200).optional().or(z.literal('')),
  city: z.string().trim().max(80).optional().or(z.literal('')),
  state: z.string().trim().max(80).optional().or(z.literal('')),
  pincode: z.string().trim().max(10).optional().or(z.literal('')),
  phone: z.string().trim().max(30).optional().or(z.literal('')),
  email: z.string().trim().max(200).optional().or(z.literal('')),
  currencyCode: z.enum(Object.keys(CURRENCIES)),
  gstEnabled: z.boolean(),
  gstNumber: z.string().trim().max(20).optional().or(z.literal('')),
  // Nepal PAN is exactly 9 digits; a legacy Indian PAN (AAAAA9999A) is
  // still accepted so existing GST shops are not locked out of saving.
  panNumber: z
    .string()
    .trim()
    .regex(/^([0-9]{9}|[A-Za-z]{5}[0-9]{4}[A-Za-z])$/, 'PAN must be a 9-digit Nepal PAN')
    .optional()
    .or(z.literal('')),
  // Nepal billing (Settings > Nepal Billing / PAN).
  vatRegistered: z.boolean(),
  billPrefix: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9]{1,12}$/, 'Bill prefix must be letters/digits, max 12')
    .optional()
    .or(z.literal('')),
  billStartNumber: z.number().int().min(1).max(999999).nullable().optional(),
  billStartFiscalYear: z.string().trim().regex(/^[0-9]{4}\/[0-9]{2}$/).optional().or(z.literal('')),
  showBsDate: z.boolean(),
  defaultTaxRate: z.number().min(0).max(100),
  loyaltyEnabled: z.boolean(),
  pointsPerUnit: z.number().min(0).max(1000),
  pointValue: z.number().min(0).max(10000),
  receiptHeader: z.string().trim().max(200).optional().or(z.literal('')),
  receiptFooter: z.string().trim().max(200),
  showGst: z.boolean(),
  autoPrintReceipt: z.boolean(),
  usbPrinterWidth: z.union([z.literal(58), z.literal(80)]),
  autoPrintMethod: z.enum(['browser', 'usb']),
  lowStockAlert: z.number().int().min(0).max(100000),
  allowNegativeStock: z.boolean(),
  signatoryName: z.string().trim().max(100).optional().or(z.literal('')),
  invoiceLayout: z.enum(['receipt', 'a4', 'a5']),
  // No upiId field: UPI was removed as a tender method. The DB column is
  // kept for legacy rows, but writes naming upiId are stripped by zod
  // (unknown key) and never persist or change the stored value.
  termsText: z.string().trim().max(600).optional().or(z.literal('')),
  cashDrawer: z.boolean(),
  serialTracking: z.boolean(),
  // Nepal payments (eSewa / FonePay / generic QR): admin-configured public
  // merchant details shown at checkout. QR image files are uploaded via
  // PUT /settings/payment-qr/:method, never through this schema.
  esewaEnabled: z.boolean(),
  esewaLabel: z.string().trim().max(60).optional().or(z.literal('')),
  esewaAccountId: z.string().trim().max(60).optional().or(z.literal('')),
  esewaMerchantName: z.string().trim().max(120).optional().or(z.literal('')),
  esewaInstructions: z.string().trim().max(300).optional().or(z.literal('')),
  fonepayEnabled: z.boolean(),
  fonepayLabel: z.string().trim().max(60).optional().or(z.literal('')),
  fonepayAccountId: z.string().trim().max(60).optional().or(z.literal('')),
  fonepayMerchantName: z.string().trim().max(120).optional().or(z.literal('')),
  fonepayInstructions: z.string().trim().max(300).optional().or(z.literal('')),
  qrEnabled: z.boolean(),
  qrLabel: z.string().trim().max(60).optional().or(z.literal('')),
  qrAccountId: z.string().trim().max(60).optional().or(z.literal('')),
  qrMerchantName: z.string().trim().max(120).optional().or(z.literal('')),
  qrInstructions: z.string().trim().max(300).optional().or(z.literal('')),
  // Exchange validity window in days (0 = unlimited) and the advanced-
  // features switch that hides bloat sections in the frontend. Both are
  // admin-only via PUT /settings (requireAdmin + password confirm).
  exchangeValidityDays: z.number().int().min(0).max(3650),
  advancedFeaturesEnabled: z.boolean(),
};

// POST (onboarding, create-once): every field required or defaulted.
const createSchema = z.object({
  ...fields,
  currencyCode: fields.currencyCode.default('INR'),
  gstEnabled: fields.gstEnabled.default(false),
  defaultTaxRate: fields.defaultTaxRate.default(0),
  loyaltyEnabled: fields.loyaltyEnabled.default(false),
  pointsPerUnit: fields.pointsPerUnit.default(0),
  pointValue: fields.pointValue.default(0),
  receiptFooter: fields.receiptFooter.default('Thank You! Visit Again.'),
  showGst: fields.showGst.default(true),
  autoPrintReceipt: fields.autoPrintReceipt.default(false),
  usbPrinterWidth: fields.usbPrinterWidth.default(80),
  autoPrintMethod: fields.autoPrintMethod.default('browser'),
  lowStockAlert: fields.lowStockAlert.default(5),
  allowNegativeStock: fields.allowNegativeStock.default(false),
  invoiceLayout: fields.invoiceLayout.default('receipt'),
  cashDrawer: fields.cashDrawer.default(false),
  serialTracking: fields.serialTracking.default(false),
  esewaEnabled: fields.esewaEnabled.default(false),
  fonepayEnabled: fields.fonepayEnabled.default(false),
  qrEnabled: fields.qrEnabled.default(false),
  exchangeValidityDays: fields.exchangeValidityDays.default(7),
  advancedFeaturesEnabled: fields.advancedFeaturesEnabled.default(false),
  vatRegistered: fields.vatRegistered.default(false),
  showBsDate: fields.showBsDate.default(true),
});

// PUT (partial update): no defaults anywhere, so an omitted key is simply
// absent from parsed.data and never touches that column.
const updateSchema = z.object(fields).partial();

// Derive the currency symbol from the code so the two never drift apart.
function withSymbol(data) {
  return { ...data, currencySymbol: symbolFor(data.currencyCode) };
}

const { isValidNepalPan } = require('../lib/nepalBilling');

// Nepal billing normalization, shared by create + update. `existing` is the
// stored row (null on create) so partial updates validate the merged state.
// Returns an error string, or null after mutating `data` into shape:
//  - VAT-registered requires a 9-digit PAN (the VAT number is the PAN),
//    turns tax computation on, and defaults the tax rate to 13%.
//  - Saving Nepal billing as PAN-only (VAT off, 9-digit PAN, no explicit
//    gstEnabled in the payload) turns GST/VAT charging off — a PAN-only
//    business must not charge VAT. An explicit gstEnabled (Tax tab) wins.
function normalizeNepalBilling(data, existing) {
  const merged = { ...existing, ...data };
  if (merged.vatRegistered && !isValidNepalPan(merged.panNumber)) {
    return 'VAT registration needs a 9-digit Nepal PAN (the VAT number is the same PAN)';
  }
  if (data.vatRegistered === true) {
    data.gstEnabled = true;
    if (data.defaultTaxRate == null && !(existing?.defaultTaxRate > 0)) data.defaultTaxRate = 13;
  } else if (
    data.vatRegistered === false &&
    isValidNepalPan(merged.panNumber) &&
    data.gstEnabled == null
  ) {
    data.gstEnabled = false;
  }
  if (data.billPrefix) data.billPrefix = data.billPrefix.toUpperCase();
  if (data.billPrefix === '') data.billPrefix = null;
  if (data.billStartFiscalYear === '') data.billStartFiscalYear = null;
  return null;
}

// ---- Settings unlock (1-hour password grace) ------------------------------
// POST /unlock with the admin/manager password starts the hour; settings
// saves inside the hour skip the prompt, after it the API answers 401
// SETTINGS_UNLOCK_REQUIRED and the UI asks once and retries. Cashiers
// cannot unlock. Wrong passwords share verifyPassword's rate limit.
router.post('/unlock', requireAuth, requireManagerOrAdmin, async (req, res) => {
  const ok = await verifyPassword(req.user.id, req.body?.password ?? req.body?.confirmPassword, req);
  if (!ok) return res.status(401).json({ error: 'Wrong password', code: 'PASSWORD_CONFIRM_REQUIRED' });
  const user = await prisma.user.findUnique({ where: { id: req.user.id } });
  const { expiresAt } = issueSettingsUnlock(user, req, res);
  audit(req, 'settings.unlock', 'User', req.user.id, { via: 'unlock-endpoint', ttlMinutes: 60 });
  res.json({ unlocked: true, expiresAt: new Date(expiresAt).toISOString(), remainingSeconds: 3600 });
});

router.get('/unlock/status', requireAuth, requireManagerOrAdmin, async (req, res) => {
  const unlock = await readSettingsUnlock(req);
  res.json(unlock
    ? { unlocked: true, expiresAt: new Date(unlock.expiresAt).toISOString(), remainingSeconds: unlock.remainingSeconds }
    : { unlocked: false, expiresAt: null, remainingSeconds: 0 });
});

router.post('/unlock/lock', requireAuth, requireManagerOrAdmin, async (req, res) => {
  revokeSettingsUnlock(req, res);
  audit(req, 'settings.lock', 'User', req.user.id, {});
  res.json({ unlocked: false, expiresAt: null, remainingSeconds: 0 });
});

// GET /api/settings/currencies — currency options for the settings UI
router.get('/currencies', (req, res) => {
  res.json(CURRENCIES);
});

// GET /api/settings — branding/receipt config is read before login (login and
// onboarding screens), so this stays public. But the full row carries tax
// identifiers (GSTIN, PAN) that anonymous callers on the shop LAN have no
// reason to see, so those are stripped unless the request is authenticated.
// Columns that hold encrypted third-party credentials or sync secrets are
// NEVER sent to any client — not even an admin's browser needs them back
// (the Settings tabs show "stored" instead).
const SECRET_COLUMNS = ['terminalConfigEnc', 'smtpConfigEnc', 'syncSecretEnc', 'vfCertEnc', 'vfCertPassEnc', 'backendConfigEnc'];
// What an anonymous caller (login / onboarding / QR-menu screens) may see.
const PUBLIC_COLUMNS = ['id', 'shopName', 'legalName', 'address1', 'address2', 'city', 'state', 'phone', 'currencyCode', 'currencySymbol', 'receiptFooter', 'loyaltyEnabled', 'invoiceLayout', 'gstEnabled', 'showGst', 'exchangeValidityDays', 'advancedFeaturesEnabled', 'vatRegistered', 'showBsDate'];

// Staff-safe view for a signed-in non-admin (cashier): only what the till
// and receipt need. Infrastructure/integration state (sync hub, backend
// connection, card terminal, report e-mail, VERI*FACTU certificate, legacy
// UPI id, signature file, bill-number seed) is admin/manager business and
// stays out of a cashier session (audit 60, High 1). The shop PAN stays: it
// is printed on every bill handed to a customer.
const STAFF_COLUMNS = [
  ...PUBLIC_COLUMNS,
  'pincode', 'email', 'gstNumber', 'panNumber', 'defaultTaxRate',
  'pointsPerUnit', 'pointValue', 'receiptHeader', 'autoPrintReceipt',
  'usbPrinterWidth', 'autoPrintMethod', 'lowStockAlert', 'allowNegativeStock',
  'signatoryName', 'termsText', 'cashDrawer', 'serialTracking',
  'esewaEnabled', 'esewaLabel', 'esewaAccountId', 'esewaMerchantName', 'esewaQrFile', 'esewaInstructions',
  'fonepayEnabled', 'fonepayLabel', 'fonepayAccountId', 'fonepayMerchantName', 'fonepayQrFile', 'fonepayInstructions',
  'qrEnabled', 'qrLabel', 'qrAccountId', 'qrMerchantName', 'qrQrFile', 'qrInstructions',
  'vfEnabled', 'billPrefix',
];

// `session` is the readSession() payload (null when anonymous).
function clientView(settings, session) {
  if (!session) return Object.fromEntries(PUBLIC_COLUMNS.map((k) => [k, settings[k]]));
  if (session === true || session.role === 'admin' || session.role === 'manager') {
    const out = { ...settings };
    for (const k of SECRET_COLUMNS) delete out[k];
    return out;
  }
  return Object.fromEntries(STAFF_COLUMNS.map((k) => [k, settings[k]]));
}

router.get('/', async (req, res) => {
  const settings = await getSettings();
  if (!settings) return res.json(null);
  res.json(clientView(settings, await readSession(req)));
});

// POST /api/settings — onboarding step 2, only once. Same first-boot gate
// as /auth/register: the caller must be the just-created admin (normal
// onboarding flow) or present the setup token, so an unauthenticated caller
// cannot pre-configure a fresh install.
router.post('/', async (req, res) => {
  if (await getSettings()) {
    return res.status(403).json({ error: 'Shop settings already configured; use PUT /api/settings' });
  }
  const session = await readSession(req);
  if (session?.role !== 'admin' && !hasValidSetupToken(req)) {
    return res.status(403).json({
      error: 'Sign in as the admin or provide the setup token to finish first-time setup.',
      code: 'SETUP_TOKEN_REQUIRED',
    });
  }
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });
  }
  const nepalError = normalizeNepalBilling(parsed.data, null);
  if (nepalError) return res.status(400).json({ error: nepalError });
  // Count+create in one transaction (same create-once race as /auth/register):
  // two concurrent onboarding posts must not leave two ShopSettings rows for
  // getSettings() to choose between.
  const created = await prisma.$transaction(async (tx) => {
    if ((await tx.shopSettings.count()) > 0) return null;
    return tx.shopSettings.create({ data: withSymbol(parsed.data) });
  });
  if (!created) {
    return res.status(403).json({ error: 'Shop settings already configured; use PUT /api/settings' });
  }
  res.status(201).json(clientView(created, true));
});

// PUT /api/settings — admins edit company/currency/tax/loyalty/receipt config
router.put('/', requireAuth, requireAdmin, requireSettingsUnlock, async (req, res) => {
  const existing = await getSettings();
  if (!existing) return res.status(404).json({ error: 'No shop settings to update' });

  const parsed = updateSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });
  }
  const data = { ...parsed.data };
  if (data.currencyCode) data.currencySymbol = symbolFor(data.currencyCode);
  const nepalError = normalizeNepalBilling(data, existing);
  if (nepalError) return res.status(400).json({ error: nepalError });

  const updated = await prisma.shopSettings.update({ where: { id: existing.id }, data });
  audit(req, 'settings.update', 'ShopSettings', existing.id, { fields: Object.keys(data) });
  res.json(clientView(updated, true));
});

// PUT /api/settings/signature — upload the authorised signatory's signature
// (PNG/JPEG data URL, max 300 KB). Printed on A4 invoices and receipts.
router.put('/signature', requireAuth, requireAdmin, requireSettingsUnlock, async (req, res) => {
  const existing = await getSettings();
  if (!existing) return res.status(404).json({ error: 'No shop settings' });
  try {
    const file = saveSignature(req.body?.image);
    const updated = await prisma.shopSettings.update({ where: { id: existing.id }, data: { signatureFile: file } });
    res.json({ signatureFile: updated.signatureFile });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

router.delete('/signature', requireAuth, requireAdmin, requireSettingsUnlock, async (req, res) => {
  const existing = await getSettings();
  if (!existing) return res.status(404).json({ error: 'No shop settings' });
  await prisma.shopSettings.update({ where: { id: existing.id }, data: { signatureFile: null } });
  res.status(204).end();
});

// ---- Nepal payment QR images (eSewa / FonePay / generic QR) ----------------
// Admin uploads the merchant QR (PNG/JPEG/WebP data URL, max 800 KB, magic
// bytes checked); any signed-in user (cashier included) can read it back for
// the checkout display. The QR is a public merchant code, not a secret.
const qrColumnFor = (method) => {
  const meta = NEPAL_METHODS.find((m) => m.method === String(method || '').toUpperCase());
  return meta ? `${meta.prefix}QrFile` : null;
};

router.put('/payment-qr/:method', requireAuth, requireAdmin, requireSettingsUnlock, async (req, res) => {
  const column = qrColumnFor(req.params.method);
  if (!column) return res.status(400).json({ error: 'Unknown payment method' });
  const existing = await getSettings();
  if (!existing) return res.status(404).json({ error: 'No shop settings' });
  try {
    const file = savePaymentQr(req.body?.image);
    const updated = await prisma.shopSettings.update({ where: { id: existing.id }, data: { [column]: file } });
    res.json({ method: req.params.method.toUpperCase(), qrFile: updated[column] });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

router.delete('/payment-qr/:method', requireAuth, requireAdmin, requireSettingsUnlock, async (req, res) => {
  const column = qrColumnFor(req.params.method);
  if (!column) return res.status(400).json({ error: 'Unknown payment method' });
  const existing = await getSettings();
  if (!existing) return res.status(404).json({ error: 'No shop settings' });
  await prisma.shopSettings.update({ where: { id: existing.id }, data: { [column]: null } });
  res.status(204).end();
});

// GET /api/settings/payment-qr/:name — serves a stored merchant QR image.
// Names are content hashes, so the response is immutable and safely
// cacheable by the signed-in browser (private, never shared).
router.get('/payment-qr/:name', requireAuth, (req, res) => {
  const name = req.params.name;
  const buf = QR_NAME_RE.test(name) ? readPaymentQr(name) : null;
  if (!buf) return res.status(404).json({ error: 'Not found' });
  res.set('Cache-Control', 'private, max-age=31536000, immutable');
  res.type(name.endsWith('.png') ? 'image/png' : name.endsWith('.webp') ? 'image/webp' : 'image/jpeg');
  res.set('X-Content-Type-Options', 'nosniff');
  res.send(buf);
});

// ---- Backend Connection (Settings > Backend) ------------------------------
// Admin-only. Keys are stored encrypted and returned masked only; a cashier
// session gets 403 here and never sees backendConfigEnc via GET /settings.
// Saving a cloud provider records + verifies the connection — the billing
// database stays on the shop device (see lib/backendConnection.js).

function backendView(settings) {
  const provider = settings.backendProvider || 'local';
  const cfg = decryptJson(settings.backendConfigEnc) || {};
  return {
    provider,
    config: maskedBackendConfig(provider, cfg),
    lastTest: settings.backendLastTestAt
      ? {
          at: settings.backendLastTestAt,
          ok: Boolean(settings.backendLastTestOk),
          detail: settings.backendLastTestDetail || '',
        }
      : null,
  };
}

router.get('/backend-connection', requireAuth, requireAdmin, async (req, res) => {
  const settings = await getSettings();
  if (!settings) return res.status(404).json({ error: 'No shop settings' });
  res.json(backendView(settings));
});

router.put('/backend-connection', requireAuth, requireAdmin, requireSettingsUnlock, async (req, res) => {
  const settings = await getSettings();
  if (!settings) return res.status(404).json({ error: 'No shop settings' });
  const provider = req.body?.provider;
  // The stored blob belongs to the saved provider only; never merge a key
  // across a provider switch. Saving already requires password confirm,
  // which is what authorises reusing a stored key at a changed destination.
  const stored = provider === (settings.backendProvider || 'local') ? decryptJson(settings.backendConfigEnc) || {} : {};
  let cfg;
  try {
    cfg = validateBackendConfig(provider, mergeWithStored(provider, req.body?.config, stored));
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
  const updated = await prisma.shopSettings.update({
    where: { id: settings.id },
    data: {
      backendProvider: provider,
      backendConfigEnc: provider === 'local' ? null : encryptJson(cfg),
      // A changed config invalidates the previous test result.
      backendLastTestAt: null,
      backendLastTestOk: null,
      backendLastTestDetail: null,
    },
  });
  res.json(backendView(updated));
});

// Test the values currently in the form (saved or not). Admin-only because
// the server fetches the supplied address. When the tested config matches
// the saved provider, the result is recorded for the status card.
router.post('/backend-connection/test', requireAuth, requireAdmin, async (req, res) => {
  const settings = await getSettings();
  if (!settings) return res.status(404).json({ error: 'No shop settings' });
  const provider = req.body?.provider || settings.backendProvider || 'local';
  const stored = provider === (settings.backendProvider || 'local') ? decryptJson(settings.backendConfigEnc) || {} : {};
  // Never send the stored key to a changed destination on session alone:
  // re-entering the key, or confirming the admin password, is required.
  if (storedSecretToNewDestination(provider, req.body?.config, stored)) {
    const ok = await verifyPassword(req.user.id, req.body?.confirmPassword, req);
    if (!ok) {
      return res.status(401).json({
        error: 'The saved key would be sent to a different address. Re-enter the key, or confirm your password to continue.',
        code: 'PASSWORD_CONFIRM_REQUIRED',
      });
    }
    audit(req, 'settings.backend-secret-new-destination', 'ShopSettings', settings.id, { provider, via: 'connection-test' });
  }
  let cfg;
  try {
    cfg = validateBackendConfig(provider, mergeWithStored(provider, req.body?.config, stored));
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
  const result = await probeBackend(provider, cfg, {
    localCheck: () => prisma.$queryRaw`SELECT 1`,
  });
  if (provider === (settings.backendProvider || 'local')) {
    await prisma.shopSettings.update({
      where: { id: settings.id },
      data: {
        backendLastTestAt: new Date(),
        backendLastTestOk: result.ok,
        backendLastTestDetail: result.detail,
      },
    }).catch(() => {});
  }
  res.json({ provider, ...result, testedAt: new Date().toISOString() });
});

module.exports = router;
