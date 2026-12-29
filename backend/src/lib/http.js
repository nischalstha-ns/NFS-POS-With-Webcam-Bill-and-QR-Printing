// Origin that links handed to customers and integrations point back to.
const publicBaseUrl = (req) => process.env.PUBLIC_BASE_URL || `${req.protocol}://${req.get('host')}`;

// An Error that carries the HTTP status routes answer with, plus an
// optional machine-readable `code` (e.g. EXCHANGE_VALIDITY_EXPIRED) that
// routes forward so the frontend can react without parsing the message.
const httpError = (message, status = 400, code) =>
  Object.assign(new Error(message), { status, ...(code ? { code } : {}) });

module.exports = { publicBaseUrl, httpError };
