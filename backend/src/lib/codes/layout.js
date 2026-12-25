// Label sheet layout calculation for the Codes Center PDF engine.
// All dimensions in millimetres; the PDF layer converts to points.
const PAPER_MM = {
  A4: [210, 297], A5: [148, 210], A3: [297, 420],
  Letter: [215.9, 279.4], Legal: [215.9, 355.6],
};
const MODES = ['barcode', 'qr', 'both', 'info'];
const MAX_LABELS_PER_JOB = 5000;

const num = (v, fallback, min, max) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
};

const DEFAULT_LAYOUT = {
  paper: 'A4', paperWidthMm: null, paperHeightMm: null, orientation: 'portrait',
  labelWidthMm: 50, labelHeightMm: 30,
  marginTopMm: 10, marginBottomMm: 10, marginLeftMm: 10, marginRightMm: 10,
  gapXMm: 2, gapYMm: 2, columns: null, rows: null,
  rotation: 0, border: true, paddingMm: 2,
  show: { name: true, sku: true, nfs: true, barcodeText: true, price: true, variant: true, logo: false },
  header: '', footer: '', scale100: true,
};

// Normalise + validate a layout object from the API/template. Throws an
// Error with a user-facing message on impossible geometry.
function normalizeLayout(input = {}) {
  const src = input && typeof input === 'object' ? input : {};
  const paperRaw = String(src.paper || 'A4');
  const paper = Object.keys(PAPER_MM).find((k) => k.toLowerCase() === paperRaw.toLowerCase())
    || (['custom', 'roll'].includes(paperRaw.toLowerCase()) ? paperRaw.toLowerCase() : null);
  if (!paper) throw new Error(`Unknown paper "${paperRaw}" (expected A4, A5, A3, Letter, Legal, custom or roll)`);

  const layout = {
    paper,
    paperWidthMm: src.paperWidthMm == null ? null : num(src.paperWidthMm, null, 20, 1000),
    paperHeightMm: src.paperHeightMm == null ? null : num(src.paperHeightMm, null, 20, 2000),
    orientation: src.orientation === 'landscape' ? 'landscape' : 'portrait',
    labelWidthMm: num(src.labelWidthMm, DEFAULT_LAYOUT.labelWidthMm, 10, 500),
    labelHeightMm: num(src.labelHeightMm, DEFAULT_LAYOUT.labelHeightMm, 8, 500),
    marginTopMm: num(src.marginTopMm, 10, 0, 100),
    marginBottomMm: num(src.marginBottomMm, 10, 0, 100),
    marginLeftMm: num(src.marginLeftMm, 10, 0, 100),
    marginRightMm: num(src.marginRightMm, 10, 0, 100),
    gapXMm: num(src.gapXMm, 2, 0, 50),
    gapYMm: num(src.gapYMm, 2, 0, 50),
    columns: src.columns == null ? null : Math.floor(num(src.columns, 1, 1, 50)),
    rows: src.rows == null ? null : Math.floor(num(src.rows, 1, 1, 100)),
    rotation: Number(src.rotation) === 90 ? 90 : 0,
    border: src.border !== false,
    paddingMm: num(src.paddingMm, 2, 0, 20),
    show: { ...DEFAULT_LAYOUT.show },
    header: String(src.header || '').slice(0, 120),
    footer: String(src.footer || '').slice(0, 120),
    scale100: src.scale100 !== false,
  };
  if (src.show && typeof src.show === 'object') {
    for (const k of Object.keys(layout.show)) {
      if (typeof src.show[k] === 'boolean') layout.show[k] = src.show[k];
    }
  }
  if (paper === 'custom' && (!layout.paperWidthMm || !layout.paperHeightMm)) {
    throw new Error('Custom paper needs paperWidthMm and paperHeightMm');
  }
  return layout;
}

function paperSizeMm(layout) {
  let w;
  let h;
  if (layout.paper === 'roll') {
    // One label per page; page is exactly label + margins (thermal roll).
    w = layout.paperWidthMm || layout.labelWidthMm + layout.marginLeftMm + layout.marginRightMm;
    h = layout.paperHeightMm || layout.labelHeightMm + layout.marginTopMm + layout.marginBottomMm;
    return [w, h];
  }
  if (layout.paper === 'custom') {
    [w, h] = [layout.paperWidthMm, layout.paperHeightMm];
  } else {
    [w, h] = PAPER_MM[layout.paper];
    if (layout.paperWidthMm) w = layout.paperWidthMm;
    if (layout.paperHeightMm) h = layout.paperHeightMm;
  }
  if (layout.orientation === 'landscape' && w < h) [w, h] = [h, w];
  if (layout.orientation === 'portrait' && layout.paper === 'custom' && w > h && layout.paperWidthMm > layout.paperHeightMm) {
    // Explicit custom dimensions are respected as given.
  }
  return [w, h];
}

// Full geometry for `totalLabels` labels: page size, grid, page count and
// the position (mm, top-left) of label index i.
function computeLayout(input, totalLabels = 0) {
  const layout = normalizeLayout(input);
  const [pageWidthMm, pageHeightMm] = paperSizeMm(layout);
  const usableW = pageWidthMm - layout.marginLeftMm - layout.marginRightMm;
  const usableH = pageHeightMm - layout.marginTopMm - layout.marginBottomMm;
  if (usableW < layout.labelWidthMm || usableH < layout.labelHeightMm) {
    throw new Error(
      `Label ${layout.labelWidthMm}x${layout.labelHeightMm}mm does not fit the usable area `
      + `${usableW.toFixed(1)}x${usableH.toFixed(1)}mm of ${layout.paper} with these margins`,
    );
  }
  const fitCols = Math.max(1, Math.floor((usableW + layout.gapXMm) / (layout.labelWidthMm + layout.gapXMm)));
  const fitRows = Math.max(1, Math.floor((usableH + layout.gapYMm) / (layout.labelHeightMm + layout.gapYMm)));
  const columns = layout.paper === 'roll' ? 1 : Math.min(layout.columns || fitCols, fitCols);
  const rows = layout.paper === 'roll' ? 1 : Math.min(layout.rows || fitRows, fitRows);
  const perPage = columns * rows;
  const total = Math.max(0, Math.floor(totalLabels) || 0);
  const pages = total === 0 ? 1 : Math.ceil(total / perPage);
  return {
    layout, pageWidthMm, pageHeightMm, usableW, usableH,
    columns, rows, perPage, pages, totalLabels: total,
    position(index) {
      const onPage = index % perPage;
      const col = onPage % columns;
      const row = Math.floor(onPage / columns);
      return {
        page: Math.floor(index / perPage),
        xMm: layout.marginLeftMm + col * (layout.labelWidthMm + layout.gapXMm),
        yMm: layout.marginTopMm + row * (layout.labelHeightMm + layout.gapYMm),
      };
    },
  };
}

const normalizeMode = (m, fallback = 'both') => (MODES.includes(String(m || '').toLowerCase()) ? String(m).toLowerCase() : fallback);

module.exports = { PAPER_MM, MODES, MAX_LABELS_PER_JOB, DEFAULT_LAYOUT, normalizeLayout, paperSizeMm, computeLayout, normalizeMode };
