'use strict';

/** Error with an HTTP status + stable machine-readable code for API replies. */
class BridgeError extends Error {
  constructor(statusCode, code, message) {
    super(message);
    this.name = 'BridgeError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

const badRequest = (code, message) => new BridgeError(400, code, message);
const unsupported = (code, message) => new BridgeError(501, code, message);
const unavailable = (code, message) => new BridgeError(503, code, message);

module.exports = { BridgeError, badRequest, unsupported, unavailable };
