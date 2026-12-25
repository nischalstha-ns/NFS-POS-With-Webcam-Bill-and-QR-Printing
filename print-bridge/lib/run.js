'use strict';

const { execFile } = require('node:child_process');

/**
 * Default command runner: execFile with a fixed argument array.
 * NEVER a shell, NEVER string interpolation of caller data into a command.
 * Adapters accept an injectable `run` with this same signature so tests can
 * stub OS command execution completely.
 *
 * run(file, args, { env, timeoutMs }) -> Promise<{ stdout, stderr }>
 * Rejects with an Error carrying .code (exit code / errno), .stdout, .stderr.
 */
function defaultRun(file, args, options = {}) {
  return new Promise((resolve, reject) => {
    execFile(
      file,
      args,
      {
        shell: false,
        timeout: options.timeoutMs || 30000,
        maxBuffer: 4 * 1024 * 1024,
        windowsHide: true,
        env: options.env || process.env,
      },
      (error, stdout, stderr) => {
        if (error) {
          error.stdout = stdout ? stdout.toString() : '';
          error.stderr = stderr ? stderr.toString() : '';
          reject(error);
          return;
        }
        resolve({ stdout: stdout.toString(), stderr: stderr.toString() });
      },
    );
  });
}

module.exports = { defaultRun };
