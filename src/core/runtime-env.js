'use strict';

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { createError, runtimeLogMessage } = require('./errors');

const INT64_MIN = -(1n << 63n);
const INT64_MAX = (1n << 63n) - 1n;
const INTEGER_RE = /^[+-]?[0-9]+$/;

/** Parse one decimal token into a signed 64-bit BigInt. */
function parseIntegerToken(raw) {
  const value = String(raw).trim();
  if (!INTEGER_RE.test(value)) {
    throw createError('E_INPUT_INVALID', null, null, { value: value.slice(0, 120) });
  }
  let parsed;
  try {
    parsed = BigInt(value);
  } catch {
    throw createError('E_INPUT_INVALID', null, null, { value: value.slice(0, 120) });
  }
  if (parsed < INT64_MIN || parsed > INT64_MAX) {
    throw createError('E_INPUT_RANGE', null, null, { value: value.slice(0, 120) });
  }
  return parsed;
}

/**
 * Normalize an input request from a host. Returns undefined when the host has
 * no value yet (the VM must pause), {eof:true} for end-of-input, or
 * {value: BigInt}.
 */
function normalizeInputValue(input) {
  if (input === undefined || input === null) return undefined;
  if (typeof input === 'object' && input.eof === true) return { eof: true };
  let raw = input;
  if (typeof input === 'object' && Object.prototype.hasOwnProperty.call(input, 'value')) raw = input.value;
  if (typeof raw === 'bigint') {
    if (raw < INT64_MIN || raw > INT64_MAX) {
      throw createError('E_INPUT_RANGE', null, null, { value: raw.toString() });
    }
    return { value: raw, eof: false };
  }
  return { value: parseIntegerToken(raw), eof: false };
}

const POWERSHELL_ENCODED_ARG_RE = /^[A-Za-z0-9+/=]+$/;

function buildElevationWrapper(encodedCommand) {
  if (!POWERSHELL_ENCODED_ARG_RE.test(encodedCommand)) {
    throw new Error('invalid encoded PowerShell command');
  }
  return `Start-Process -FilePath 'powershell.exe' -Verb RunAs -ArgumentList @('-NoProfile','-NoExit','-ExecutionPolicy','Bypass','-EncodedCommand','${encodedCommand}')`;
}

/** Start Windows PowerShell elevated through a hidden UAC launcher. */
function defaultRunAdmin(encodedCommand) {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      resolve('administrator mode is only available on Windows');
      return;
    }
    let wrapper;
    try {
      wrapper = buildElevationWrapper(encodedCommand);
    } catch (err) {
      resolve(err.message);
      return;
    }
    let settled = false;
    const done = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    let child;
    try {
      child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', wrapper], {
        windowsHide: true,
        stdio: 'ignore',
        detached: false
      });
    } catch (err) {
      done(err.message || String(err));
      return;
    }
    child.once('error', (err) => done(err.message || String(err)));
    child.once('exit', (code) => {
      if (code === 0) done('');
      else done('the UAC prompt was cancelled or PowerShell could not be started');
    });
  });
}

/** Best-effort default app launcher used by the standalone CLI. The IDE supplies its own. */
function defaultOpenPath(absPath) {
  if (process.platform !== 'win32') return Promise.resolve('default application launching is only implemented on Windows');
  try {
    const child = spawn('cmd.exe', ['/c', 'start', '', absPath], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true
    });
    child.once('error', () => {
      try {
        const fallback = spawn('notepad.exe', [absPath], { detached: true, stdio: 'ignore' });
        fallback.once('error', () => {});
        fallback.unref();
      } catch {
        // best effort
      }
    });
    child.unref();
    return Promise.resolve('');
  } catch (err) {
    try {
      const fallback = spawn('notepad.exe', [absPath], { detached: true, stdio: 'ignore' });
      fallback.once('error', () => {});
      fallback.unref();
      return Promise.resolve('');
    } catch {
      return Promise.resolve(err.message || String(err));
    }
  }
}

function defaultOpenUrl(url) {
  if (process.platform !== 'win32') return Promise.resolve('default browser launching is only implemented on Windows');
  try {
    const escaped = url.replace(/'/g, "''");
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', `Start-Process '${escaped}'`], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true
    });
    child.once('error', () => {});
    child.unref();
    return Promise.resolve('');
  } catch (err) {
    return Promise.resolve(err.message || String(err));
  }
}

/**
 * Host environment for the NeoX virtual machine.
 *
 * The IDE supplies callbacks for log/output/openPath/openUrl/runAdmin and an
 * inputProvider so that stdin prompts and file/URL actions integrate with the
 * application. The CLI and tests use the Windows defaults.
 */
class NodeRuntimeEnv {
  constructor(options = {}) {
    this.baseDir = path.resolve(options.baseDir || process.cwd());
    this.inputProvider = typeof options.inputProvider === 'function' ? options.inputProvider : null;
    this.inputTokens = Array.isArray(options.inputTokens) ? [...options.inputTokens] : [];
    this.output = typeof options.output === 'function' ? options.output : (text) => process.stdout.write(text);
    this.lang = options.lang || 'en';
    this.log = typeof options.log === 'function'
      ? options.log
      : (level, code, params) => {
          try {
            process.stderr.write(`[NeoX ${level}] ${runtimeLogMessage(code, this.lang, params)}\n`);
          } catch {
            // stderr closed
          }
        };
    this.openPathHook = typeof options.openPath === 'function' ? options.openPath : null;
    this.openUrlHook = typeof options.openUrl === 'function' ? options.openUrl : null;
    this.runAdminHook = typeof options.runAdmin === 'function' ? options.runAdmin : null;

    this.outFd = null;
    this.outPath = null;
    this.inputBuffer = null;
    this.inputPos = 0;
    this.inputPath = null;
  }

  emitLog(level, code, params = {}) {
    try {
      this.log(level, code, params);
    } catch {
      // Logging must never break execution.
    }
  }

  resolvePath(rawPath) {
    return path.resolve(this.baseDir, rawPath);
  }

  closeOutput() {
    if (this.outFd !== null) {
      try {
        fs.closeSync(this.outFd);
      } catch {
        // ignore close errors while switching or finishing
      }
      this.outFd = null;
      this.outPath = null;
    }
  }

  openOutput(rawPath) {
    const abs = this.resolvePath(rawPath);
    let fd;
    try {
      fd = fs.openSync(abs, 'w');
    } catch (err) {
      throw createError('E_OUTPUT_OPEN', null, null, { path: abs, detail: err.message });
    }
    this.closeOutput();
    this.outFd = fd;
    this.outPath = abs;
    this.emitLog('info', 'output_file', { path: abs });
  }

  writeOutput(text) {
    if (this.outFd !== null) {
      try {
        fs.writeSync(this.outFd, text, null, 'utf8');
      } catch (err) {
        throw createError('E_OUTPUT_WRITE', null, null, { path: this.outPath, detail: err.message });
      }
    } else {
      this.output(text);
    }
  }

  openInput(rawPath) {
    const abs = this.resolvePath(rawPath);
    let text;
    try {
      text = fs.readFileSync(abs, 'utf8');
    } catch (err) {
      throw createError('E_INPUT_OPEN', null, null, { path: abs, detail: err.message });
    }
    this.inputBuffer = text;
    this.inputPos = 0;
    this.inputPath = abs;
    this.emitLog('info', 'input_file', { path: abs });
  }

  requestInput(context) {
    if (this.inputBuffer !== null) {
      const text = this.inputBuffer;
      let pos = this.inputPos;
      while (pos < text.length && /\s/.test(text[pos])) pos++;
      if (pos >= text.length) {
        this.inputPos = pos;
        return { eof: true };
      }
      const start = pos;
      while (pos < text.length && !/\s/.test(text[pos])) pos++;
      this.inputPos = pos;
      // Errors carry no line; the VM copies the instruction line before reporting.
      return { value: parseIntegerToken(text.slice(start, pos)), eof: false };
    }

    if (this.inputProvider) {
      const result = this.inputProvider(context);
      if (result === undefined || result === null) return undefined;
      return normalizeInputValue(result);
    }

    if (this.inputTokens.length > 0) {
      return normalizeInputValue(this.inputTokens.shift());
    }
    return { eof: true };
  }

  deleteFile(rawPath) {
    const abs = this.resolvePath(rawPath);
    try {
      fs.unlinkSync(abs);
    } catch (err) {
      const detail = err && err.code === 'ENOENT' ? 'file does not exist' : (err.message || String(err));
      throw createError('E_FILE_DELETE', null, null, { path: abs, detail });
    }
    this.emitLog('info', 'file_deleted', { path: abs });
  }

  openFile(rawPath) {
    const abs = this.resolvePath(rawPath);
    let stat;
    try {
      stat = fs.statSync(abs);
    } catch {
      throw createError('E_FILE_OPEN_APP', null, null, { path: abs });
    }
    if (!stat.isFile()) {
      throw createError('E_FILE_OPEN_APP', null, null, { path: abs });
    }
    let pending;
    try {
      pending = this.openPathHook ? this.openPathHook(abs) : defaultOpenPath(abs);
    } catch (err) {
      this.emitLog('warn', 'open_failed', { path: abs, detail: err.message || String(err) });
      return;
    }
    Promise.resolve(pending).then((failure) => {
      if (failure) this.emitLog('warn', 'open_failed', { path: abs, detail: String(failure) });
      else this.emitLog('info', 'file_opened', { path: abs });
    }).catch((err) => {
      this.emitLog('warn', 'open_failed', { path: abs, detail: err.message || String(err) });
    });
  }

  openUrl(url) {
    let pending;
    try {
      pending = this.openUrlHook ? this.openUrlHook(url) : defaultOpenUrl(url);
    } catch (err) {
      this.emitLog('warn', 'url_failed', { url, detail: err.message || String(err) });
      return;
    }
    Promise.resolve(pending).then((failure) => {
      if (failure) this.emitLog('warn', 'url_failed', { url, detail: String(failure) });
      else this.emitLog('info', 'url_opened', { url });
    }).catch((err) => {
      this.emitLog('warn', 'url_failed', { url, detail: err.message || String(err) });
    });
  }

  runAdmin(encodedCommand) {
    let pending;
    try {
      pending = this.runAdminHook ? this.runAdminHook(encodedCommand) : defaultRunAdmin(encodedCommand);
    } catch (err) {
      this.emitLog('warn', 'admin_failed', { detail: err.message || String(err) });
      return;
    }
    Promise.resolve(pending).then((failure) => {
      if (failure) this.emitLog('warn', 'admin_failed', { detail: String(failure) });
      else this.emitLog('info', 'admin_started', {});
    }).catch((err) => {
      this.emitLog('warn', 'admin_failed', { detail: err.message || String(err) });
    });
  }

  /** Close the redirected output file. Safe to call more than once. */
  finish() {
    this.closeOutput();
  }
}

module.exports = {
  NodeRuntimeEnv,
  parseIntegerToken,
  normalizeInputValue,
  buildElevationWrapper,
  defaultRunAdmin,
  defaultOpenPath,
  defaultOpenUrl,
  INT64_MIN,
  INT64_MAX
};
