'use strict';

// macOS ships CUPS (lpstat/lpoptions/lp/cancel) — see cups.js.
const { createCupsAdapter } = require('./cups');

function createMacosAdapter(options = {}) {
  return createCupsAdapter({ ...options, platform: 'darwin' });
}

module.exports = { createMacosAdapter };
