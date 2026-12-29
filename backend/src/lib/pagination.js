// Shared list pagination (audit 66 HIGH: silent truncation past
// 2000 products / 500 customers / 1000 udharo rows).
//
// Contract: a list route returns the paginated envelope
//   { items, total, page, limit, hasMore, totalPages }
// when the caller asks for it with `?page=N` (or `?paginate=1`).
// Without `page`, legacy callers keep the bare-array response they
// already parse — but never silently: X-Total-Count / X-Truncated
// headers always say whether rows were left out, so a capped legacy
// response is detectable instead of invisible.

function intParam(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.floor(n) : fallback;
}

/**
 * Parse page/limit from a query object.
 * paginated: true only when `page` (or paginate=1) is present, so
 * existing `?limit=500` array callers keep working unchanged.
 */
function parsePagination(query = {}, { defaultLimit = 50, maxLimit = 200 } = {}) {
  const paginated = query.page !== undefined || ['1', 'true'].includes(String(query.paginate));
  const page = Math.max(1, intParam(query.page, 1));
  const limit = Math.min(maxLimit, Math.max(1, intParam(query.limit, defaultLimit)));
  return { paginated, page, limit, offset: (page - 1) * limit };
}

/** Envelope for a paginated response. */
function pageEnvelope(items, total, { page, limit }) {
  return {
    items,
    total,
    page,
    limit,
    hasMore: page * limit < total,
    totalPages: Math.max(1, Math.ceil(total / limit)),
  };
}

/** Truncation headers on every list response, paginated or legacy. */
function setPageHeaders(res, { total, returned, offset = 0 }) {
  res.set('X-Total-Count', String(total));
  res.set('X-Truncated', offset + returned < total ? 'true' : 'false');
}

/** Parse an `ids=1,2,3` param into deduped positive ints (capped). */
function parseIds(value, cap = 1000) {
  if (value === undefined || value === null || value === '') return null;
  const ids = [...new Set(String(value).split(',').map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n > 0))];
  return ids.slice(0, cap);
}

module.exports = { parsePagination, pageEnvelope, setPageHeaders, parseIds };
