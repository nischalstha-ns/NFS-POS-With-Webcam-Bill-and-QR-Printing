'use strict';

// Linux uses CUPS (lpstat/lpoptions/lp/cancel) — see cups.js.
const { createCupsAdapter } = require('./cups');

function createLinuxAdapter(options = {}) {
  return createCupsAdapter({ ...options, platform: 'linux' });
}

module.exports = { createLinuxAdapter };
