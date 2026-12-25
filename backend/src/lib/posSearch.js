// Pure POS search ranking + scan-payload parsing. The route (routes/products.js)
// does bounded candidate fetching; everything here is deterministic and
// unit-testable without a database.
//
// Rank order (lower wins):
//   barcode > sku > nfs > id > name (exact) > name-prefix > partial
//   > attribute (category / variant attribute) > typo
// Empty-query suggestions use matchKind 'frequent' | 'recent' (route-side).

const MATCH_RANK = {
  barcode: 0,
  sku: 1,
  nfs: 2,
  id: 3,
  name: 4,
  'name-prefix': 5,
  partial: 6,
  attribute: 7,
  typo: 8,
  frequent: 9,
  recent: 10,
};

const norm = (v) => String(v ?? '').trim().toLowerCase();
const tokensOf = (q) => norm(q).split(/[^a-z0-9]+/).filter(Boolean);

// Classic Levenshtein, capped early once a row minimum exceeds `max`.
function levenshtein(a, b, max = 2) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      rowMin = Math.min(rowMin, cur[j]);
    }
    if (rowMin > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

function variantText(v) {
  return [v.size, v.color, v.customName, v.customValue, v.barcode].filter(Boolean).join(' ').toLowerCase();
}

// Classify one product against a query. Returns { matchKind, rank, variantId? }
// or null when it does not match at all. `allowTypo` gates the fuzzy tier so
// the route can skip it when exact/partial results already fill the page.
function classifyProduct(product, q, { allowTypo = true } = {}) {
  const query = norm(q);
  if (!query) return null;
  const tokens = tokensOf(query);
  const variants = product.variants || [];

  if (norm(product.barcode) === query) return { matchKind: 'barcode', rank: MATCH_RANK.barcode };
  const variantBarcode = variants.find((v) => v.barcode && norm(v.barcode) === query);
  if (variantBarcode) return { matchKind: 'barcode', rank: MATCH_RANK.barcode, variantId: variantBarcode.id };
  if (product.sku && norm(product.sku) === query) return { matchKind: 'sku', rank: MATCH_RANK.sku };
  if (product.nfsCode && norm(product.nfsCode) === query) return { matchKind: 'nfs', rank: MATCH_RANK.nfs };
  if (/^\d+$/.test(query) && product.id === Number(query)) return { matchKind: 'id', rank: MATCH_RANK.id };

  const name = norm(product.name);
  if (name === query) return { matchKind: 'name', rank: MATCH_RANK.name };
  if (name.startsWith(query)) return { matchKind: 'name-prefix', rank: MATCH_RANK['name-prefix'] };

  if (tokens.length > 0) {
    const core = [product.name, product.sku, product.barcode, product.nfsCode]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    const attribute = [product.category, ...variants.map(variantText)].filter(Boolean).join(' ').toLowerCase();
    const inCore = tokens.every((t) => core.includes(t));
    const inAny = tokens.every((t) => core.includes(t) || attribute.includes(t));
    if (inAny) {
      // Exactly one variant matching any token pins the variant for the POS.
      const matchedVariants = variants.filter((v) => tokens.some((t) => variantText(v).includes(t)));
      const variantId = matchedVariants.length === 1 ? matchedVariants[0].id : undefined;
      const kind = inCore ? 'partial' : 'attribute';
      return { matchKind: kind, rank: MATCH_RANK[kind], ...(variantId ? { variantId } : {}) };
    }
  }

  if (allowTypo) {
    const nameTokens = tokensOf(product.name);
    let best = Infinity;
    for (const t of tokens) {
      if (t.length < 3) continue;
      for (const nt of nameTokens) {
        const d = levenshtein(t, nt, 2);
        if (d >= 1 && d <= 2) best = Math.min(best, d);
      }
    }
    if (best !== Infinity) return { matchKind: 'typo', rank: MATCH_RANK.typo, typoDistance: best };
  }
  return null;
}

// Rank candidate products for a query: classify, drop non-matches, sort by
// rank then typo distance then name then id, cap at limit.
function rankProducts(products, q, { limit = 10, allowTypo = true } = {}) {
  const scored = [];
  for (const product of products) {
    const hit = classifyProduct(product, q, { allowTypo });
    if (hit) scored.push({ product, ...hit });
  }
  scored.sort(
    (a, b) =>
      a.rank - b.rank ||
      (a.typoDistance ?? 0) - (b.typoDistance ?? 0) ||
      String(a.product.name).localeCompare(String(b.product.name)) ||
      a.product.id - b.product.id
  );
  return scored.slice(0, limit);
}

const NFS_RE = /\bNFS-\d+\b/i;

// Parse whatever a scanner read from a QR label into a product reference.
// Handles: plain NFS code (any case), JSON {"nfs":"NFS-001"} /
// {"nfsCode":...} / {"productId":123}, URLs with ?nfs= / ?productId= params
// or an NFS token in the path, and "product:123" style refs. Returns
// { nfsCode } and/or { productId }, or {} when nothing recognisable.
// Deliberately small and safe: no eval, bounded input, strict patterns.
function parseScanPayload(raw) {
  const code = String(raw ?? '').trim().slice(0, 512);
  if (!code) return {};

  if (code.startsWith('{')) {
    try {
      const obj = JSON.parse(code);
      if (obj && typeof obj === 'object') {
        const out = {};
        const nfs = obj.nfs ?? obj.nfsCode ?? obj.code;
        if (typeof nfs === 'string' && NFS_RE.test(nfs)) out.nfsCode = nfs.match(NFS_RE)[0].toUpperCase();
        const pid = obj.productId ?? obj.product_id ?? obj.id;
        if (Number.isInteger(pid) && pid > 0) out.productId = pid;
        else if (typeof pid === 'string' && /^\d+$/.test(pid)) out.productId = Number(pid);
        if (out.nfsCode || out.productId) return out;
      }
    } catch {
      // fall through to token scan
    }
  }

  if (/^https?:\/\//i.test(code)) {
    try {
      const url = new URL(code);
      const out = {};
      const nfsParam = url.searchParams.get('nfs') || url.searchParams.get('nfsCode');
      if (nfsParam && NFS_RE.test(nfsParam)) out.nfsCode = nfsParam.match(NFS_RE)[0].toUpperCase();
      const pidParam = url.searchParams.get('productId') || url.searchParams.get('product_id') || url.searchParams.get('id');
      if (pidParam && /^\d+$/.test(pidParam)) out.productId = Number(pidParam);
      if (out.nfsCode || out.productId) return out;
    } catch {
      // fall through to token scan
    }
  }

  const nfsMatch = code.match(NFS_RE);
  if (nfsMatch) return { nfsCode: nfsMatch[0].toUpperCase() };

  const pidMatch = code.match(/(?:productId|product_id|product)[:= ](\d{1,10})\b/i);
  if (pidMatch) return { productId: Number(pidMatch[1]) };

  return {};
}

module.exports = { MATCH_RANK, classifyProduct, rankProducts, parseScanPayload, levenshtein, tokensOf };
