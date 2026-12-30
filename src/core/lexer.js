'use strict';

const { createError } = require('./errors');

const MAX_SOURCE_CHARS = 32 * 1024 * 1024;
const CORE_OPS = new Set(['+', '-', '<', '>', '^', '\\', ':', ';', '~', '.']);
const PUNCTUATION = {
  '[': 'LBRACKET', ']': 'RBRACKET', '(': 'LPAREN', ')': 'RPAREN',
  '{': 'LBRACE', '}': 'RBRACE', '|': 'PIPE', '$': 'DOLLAR',
  '&': 'AMP', '*': 'STAR', '@': 'AT'
};

function normalizeSource(source) {
  return String(source == null ? '' : source).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
}

/**
 * Turn NeoX source into a flat token stream. Comments and whitespace are
 * discarded. Directives that consume the rest of a line (!, ?, `, %p, %f, %u)
 * become single tokens with their argument as `value`.
 */
function tokenize(source) {
  const input = normalizeSource(source);
  if (input.length > MAX_SOURCE_CHARS) {
    throw createError('E_PROGRAM_LIMIT', 1, 1, { kind: 'source', limit: '32 MB' });
  }

  const tokens = [];
  const n = input.length;
  let i = 0;
  let line = 1;
  let column = 1;

  const advance = (count = 1) => {
    for (let k = 0; k < count && i < n; k++) {
      if (input[i] === '\n') {
        line++;
        column = 1;
      } else {
        column++;
      }
      i++;
    }
  };

  // Absolute source index of the token currently being scanned.
  let tokenStart = 0;
  const push = (type, value, startLine, startCol, extra = {}) => {
    tokens.push({ type, value, line: startLine, column: startCol, length: Math.max(1, i - tokenStart), ...extra });
  };

  const fail = (code, params, startLine = line, startCol = column, length = 1) => {
    throw createError(code, startLine, startCol, params, length);
  };

  const skipHorizontal = () => {
    while (i < n && (input[i] === ' ' || input[i] === '\t')) advance();
  };

  const skipRestOfLine = () => {
    while (i < n && input[i] !== '\n') advance();
  };

  /**
   * Read a directive argument from the current position up to the end of the
   * line. A quoted argument has to be closed on the same line; after the
   * closing quote only horizontal whitespace may follow.
   */
  const readArgument = (opLabel, startLine, startCol) => {
    skipHorizontal();
    if (i >= n || input[i] === '\n') {
      fail('E_DIRECTIVE_ARG', { op: opLabel }, startLine, startCol);
    }
    const quote = input[i];
    if (quote === '"' || quote === "'") {
      advance();
      let value = '';
      while (i < n && input[i] !== '\n' && input[i] !== quote) {
        value += input[i];
        advance();
      }
      if (i >= n || input[i] !== quote) {
        fail('E_DIRECTIVE_QUOTE', { op: opLabel }, startLine, startCol);
      }
      advance(); // closing quote
      skipHorizontal();
      if (i < n && input[i] !== '\n') {
        fail('E_DIRECTIVE_TRAILING', { op: opLabel }, startLine, startCol);
      }
      if (value.trim() === '') {
        fail('E_DIRECTIVE_ARG', { op: opLabel }, startLine, startCol);
      }
      return value;
    }

    let value = '';
    while (i < n && input[i] !== '\n') {
      value += input[i];
      advance();
    }
    value = value.trimEnd();
    if (value.trim() === '') {
      fail('E_DIRECTIVE_ARG', { op: opLabel }, startLine, startCol);
    }
    return value;
  };

  const readRest = (opLabel, startLine, startCol) => {
    let value = '';
    while (i < n && input[i] !== '\n') {
      value += input[i];
      advance();
    }
    value = value.trimEnd();
    if (value === '') {
      fail('E_DIRECTIVE_ARG', { op: opLabel }, startLine, startCol);
    }
    return value;
  };

  while (i < n) {
    const ch = input[i];

    // Whitespace
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\f' || ch === '\v') {
      advance();
      continue;
    }

    // Line comments
    if (ch === '#' || (ch === '/' && input[i + 1] === '/')) {
      skipRestOfLine();
      continue;
    }

    // Block comments
    if (ch === '/' && input[i + 1] === '*') {
      const startLine = line;
      const startCol = column;
      advance(2);
      let closed = false;
      while (i < n) {
        if (input[i] === '*' && input[i + 1] === '/') {
          advance(2);
          closed = true;
          break;
        }
        advance();
      }
      if (!closed) fail('E_COMMENT_UNTERMINATED', {}, startLine, startCol, 2);
      continue;
    }

    tokenStart = i;
    const startLine = line;
    const startCol = column;

    // File and system directives
    if (ch === '!' || ch === '?' || ch === '`') {
      advance();
      const value = readArgument(ch, startLine, startCol);
      if (ch === '!') push('SET_OUTPUT', value, startLine, startCol);
      else if (ch === '?') push('SET_INPUT', value, startLine, startCol);
      else push('DELETE_FILE', value, startLine, startCol);
      continue;
    }

    if (ch === '%') {
      advance();
      const mode = i < n ? input[i] : '';
      if (mode !== 'p' && mode !== 'f' && mode !== 'u') {
        fail('E_UNKNOWN_PERCENT', { mode: mode === '\n' ? '' : mode }, startLine, startCol);
      }
      advance(); // mode letter
      if (i < n && (input[i] === ' ' || input[i] === '\t')) {
        skipHorizontal();
      } else if (i >= n || input[i] === '\n') {
        fail('E_DIRECTIVE_ARG', { op: '%' + mode }, startLine, startCol, i - tokenStart);
      } else {
        fail('E_DIRECTIVE_SPACE', { mode }, startLine, startCol, i - tokenStart);
      }

      if (mode === 'p') {
        const command = readRest('%p', startLine, startCol);
        // PowerShell -EncodedCommand expects Base64 of UTF-16LE text.
        const encoded = Buffer.from(command, 'utf16le').toString('base64');
        push('RUN_ADMIN', encoded, startLine, startCol, { command });
      } else if (mode === 'f') {
        const value = readArgument('%f', startLine, startCol);
        push('OPEN_FILE', value, startLine, startCol);
      } else {
        const value = readArgument('%u', startLine, startCol);
        let candidate = value.trim();
        if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(candidate)) candidate = 'https://' + candidate;
        let parsed;
        try {
          parsed = new URL(candidate);
        } catch {
          fail('E_URL_INVALID', { value }, startLine, startCol);
        }
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          fail('E_URL_INVALID', { value }, startLine, startCol);
        }
        push('OPEN_URL', parsed.href, startLine, startCol, { rawUrl: value });
      }
      continue;
    }

    if (ch === '"' || ch === "'") {
      fail('E_UNEXPECTED_QUOTE', {}, startLine, startCol);
    }

    // Identifier (function name or call)
    if (/[A-Za-z_]/.test(ch)) {
      let value = '';
      while (i < n && /[A-Za-z0-9_]/.test(input[i])) {
        value += input[i];
        advance();
      }
      push('IDENT', value, startLine, startCol);
      continue;
    }

    // Digits (not valid as standalone values; reported by the parser)
    if (/[0-9]/.test(ch)) {
      let value = '';
      while (i < n && /[0-9]/.test(input[i])) {
        value += input[i];
        advance();
      }
      push('NUMBER', value, startLine, startCol);
      continue;
    }

    if (Object.prototype.hasOwnProperty.call(PUNCTUATION, ch)) {
      advance();
      push(PUNCTUATION[ch], ch, startLine, startCol);
      continue;
    }

    if (CORE_OPS.has(ch)) {
      advance();
      push('OP', ch, startLine, startCol);
      continue;
    }

    fail('E_UNEXPECTED_CHAR', { char: ch }, startLine, startCol);
  }

  return tokens;
}

module.exports = { tokenize, normalizeSource, MAX_SOURCE_CHARS };
