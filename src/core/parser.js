'use strict';

const { createError } = require('./errors');

const MAX_CELLS = 1000000;
const MAX_FUNCTIONS = 10000;
const FUNC_NAME_RE = /^[A-Za-z_]+$/;

/**
 * Recursive-descent parser for NeoX Code.
 *
 * Array definitions live at the very top of the program:
 *   - one row of '&' followed by an optional row of '*' => width x height
 *   - several equal-width rows of '&' (classic matrix layout, height = rows)
 * Both spellings are accepted. '*' on its own is never valid.
 */
class Parser {
  constructor(tokens, lineCount = 1) {
    this.tokens = tokens;
    this.pos = 0;
    this.lineCount = lineCount;
    this.functions = [];
    this.functionNames = new Set();
    this.calls = [];
  }

  peek(offset = 0) {
    return this.tokens[this.pos + offset] || null;
  }

  next() {
    return this.tokens[this.pos++] || null;
  }

  eof() {
    return this.pos >= this.tokens.length;
  }

  fail(code, token, params = {}, length = 1) {
    const line = token && token.line ? token.line : 1;
    const column = token && token.column ? token.column : 1;
    throw createError(code, line, column, params, length);
  }

  /**
   * Consume the leading definition rows. Returns {width, height, mode, rows,
   * starLine?}. Rows of '&' always come first; a single '&' row may be
   * followed by one '*' row to give the height explicitly.
   */
  parseDefinition() {
    const tokens = this.tokens;
    if (tokens.length === 0) {
      this.fail('E_DEF_MISSING', { line: 1, column: 1 }, {}, 1);
    }
    const first = tokens[0];
    if (first.type === 'STAR') this.fail('E_DEF_CHAR', first, {}, first.length);
    if (first.type !== 'AMP') this.fail('E_DEF_MISSING', first, {}, first.length || 1);

    const ampRows = [];
    let expectedWidth = null;

    while (!this.eof() && this.peek().type === 'AMP') {
      const rowStart = this.peek();
      const rowLine = rowStart.line;
      let width = 0;
      let last = rowStart;
      while (!this.eof() && this.peek().type === 'AMP' && this.peek().line === rowLine) {
        last = this.next();
        width++;
      }
      if (!this.eof() && this.peek().line === rowLine) {
        // A definition row cannot contain '*' or executable code.
        this.fail('E_DEF_MIXED', this.peek(), {}, 1);
      }
      if (expectedWidth === null) expectedWidth = width;
      else if (expectedWidth !== width) {
        this.fail('E_DEF_WIDTH', rowStart, { expected: expectedWidth, actual: width }, width);
      }
      ampRows.push({
        line: rowLine,
        column: rowStart.column,
        width,
        endColumn: last.column + 1
      });
    }

    // Canonical two-row spelling: exactly one '&' row plus one '*' row.
    if (ampRows.length === 1 && !this.eof() && this.peek().type === 'STAR') {
      const starStart = this.peek();
      const starLine = starStart.line;
      let height = 0;
      let last = starStart;
      while (!this.eof() && this.peek().type === 'STAR' && this.peek().line === starLine) {
        last = this.next();
        height++;
      }
      if (!this.eof() && this.peek().line === starLine) {
        this.fail('E_DEF_MIXED', this.peek(), {}, 1);
      }
      const width = expectedWidth;
      const cells = width * height;
      if (cells > MAX_CELLS) {
        this.fail('E_DEF_LIMIT', ampRows[0], { cells, max: MAX_CELLS }, 1);
      }
      return {
        width,
        height,
        mode: 'star-height',
        rows: ampRows,
        starRow: { line: starLine, column: starStart.column, width: height, endColumn: last.column + 1 }
      };
    }

    // Multiple '&' rows (classic matrix layout) or a 1D array.
    if (!this.eof() && this.peek().type === 'STAR') {
      // A '*' row after multiple '&' rows is ambiguous / unsupported.
      this.fail('E_DEF_MIXED', this.peek(), {}, 1);
    }

    const width = expectedWidth;
    const height = ampRows.length;
    const cells = width * height;
    if (cells > MAX_CELLS) {
      this.fail('E_DEF_LIMIT', ampRows[0], { cells, max: MAX_CELLS }, 1);
    }
    return { width, height, mode: 'amp-rows', rows: ampRows };
  }

  /** Parse the whole program: definitions, top-level statements, functions. */
  parse() {
    const definition = this.parseDefinition();
    const main = [];

    while (!this.eof()) {
      if (this.isFunctionDefinition()) {
        this.parseFunctionDefinition();
      } else {
        main.push(this.parseStatement());
      }
    }

    for (const call of this.calls) {
      if (!this.functionNames.has(call.name)) {
        this.fail('E_FUNC_UNKNOWN', call, { name: call.name }, 1);
      }
    }

    return {
      width: definition.width,
      height: definition.height,
      main,
      functions: this.functions,
      definition,
      lineCount: this.lineCount
    };
  }

  isFunctionDefinition() {
    const t0 = this.peek(0);
    const t1 = this.peek(1);
    const t2 = this.peek(2);
    return Boolean(t0 && t0.type === 'AT' && t1 && t1.type === 'IDENT' && t2 && t2.type === 'LBRACE');
  }

  parseFunctionDefinition() {
    const atToken = this.next();
    const nameToken = this.next();
    if (!nameToken || nameToken.type !== 'IDENT' || !FUNC_NAME_RE.test(nameToken.value)) {
      this.fail('E_FUNC_NAME', nameToken || atToken, {}, 1);
    }
    const name = nameToken.value;
    if (this.functionNames.has(name)) {
      this.fail('E_FUNC_DUP', nameToken, { name }, nameToken.length || 1);
    }
    const openToken = this.next(); // {
    if (this.functions.length >= MAX_FUNCTIONS) {
      this.fail('E_PROGRAM_LIMIT', atToken, { kind: 'functions', limit: String(MAX_FUNCTIONS) }, 1);
    }
    // Reserve the name before parsing the body so recursion resolves.
    this.functionNames.add(name);
    const body = this.parseBlock(new Set(['RBRACE']));
    const closeToken = this.peek();
    if (!closeToken || closeToken.type !== 'RBRACE') {
      this.fail('E_FUNC_CLOSE', openToken, { name }, 1);
    }
    this.next();
    this.functions.push({
      name,
      body,
      line: atToken.line,
      column: atToken.column,
      nameLine: nameToken.line,
      nameColumn: nameToken.column,
      openLine: openToken.line,
      closeLine: closeToken.line
    });
  }

  parseBlock(stopTypes) {
    const statements = [];
    while (!this.eof() && !stopTypes.has(this.peek().type)) {
      statements.push(this.parseStatement());
    }
    return statements;
  }

  parseStatement() {
    const token = this.peek();
    if (!token) return null;

    if (token.type === 'OP') {
      this.next();
      return { type: 'op', op: token.value, line: token.line, column: token.column };
    }

    if (token.type === 'LBRACKET') return this.parseLoop();
    if (token.type === 'LBRACE') return this.parseIf();

    if (token.type === 'AMP' || token.type === 'STAR') {
      this.fail('E_DEF_AFTER_CODE', token, {}, token.length || 1);
    }

    if (token.type === 'PIPE') {
      this.fail('E_UNEXPECTED_BAR', token, {}, 1);
    }

    if (token.type === 'DOLLAR') {
      this.fail('E_UNEXPECTED_DOLLAR', token, {}, 1);
    }

    if (token.type === 'RBRACKET' || token.type === 'RPAREN' || token.type === 'RBRACE') {
      this.fail('E_UNEXPECTED_CLOSER', token, { char: token.value }, 1);
    }

    if (token.type === 'NUMBER') {
      this.fail('E_DIGIT', token, { digit: token.value.slice(0, 1) }, token.length || 1);
    }

    // Function call: @name or bare name
    if (token.type === 'AT') {
      const atToken = this.next();
      const nameToken = this.peek();
      if (!nameToken || nameToken.type !== 'IDENT') {
        this.fail('E_FUNC_NAME', atToken, {}, 1);
      }
      if (!FUNC_NAME_RE.test(nameToken.value)) {
        this.fail('E_FUNC_NAME', nameToken, {}, nameToken.length || 1);
      }
      this.next();
      if (this.peek() && this.peek().type === 'LBRACE') {
        this.fail('E_FUNC_NESTED', atToken, { name: nameToken.value }, 1);
      }
      const node = {
        type: 'call',
        name: nameToken.value,
        line: atToken.line,
        column: atToken.column
      };
      this.calls.push(node);
      return node;
    }

    if (token.type === 'IDENT') {
      if (!FUNC_NAME_RE.test(token.value)) {
        this.fail('E_FUNC_NAME', token, {}, token.length || 1);
      }
      this.next();
      const node = {
        type: 'call',
        name: token.value,
        line: token.line,
        column: token.column
      };
      this.calls.push(node);
      return node;
    }

    // Directive tokens become AST nodes with their raw arguments.
    const directiveOps = {
      SET_OUTPUT: 'SET_OUTPUT',
      SET_INPUT: 'SET_INPUT',
      DELETE_FILE: 'DELETE_FILE',
      OPEN_FILE: 'OPEN_FILE',
      OPEN_URL: 'OPEN_URL',
      RUN_ADMIN: 'RUN_ADMIN'
    };
    if (Object.prototype.hasOwnProperty.call(directiveOps, token.type)) {
      this.next();
      return {
        type: 'directive',
        kind: directiveOps[token.type],
        value: token.value,
        line: token.line,
        column: token.column
      };
    }

    this.fail('E_UNEXPECTED_CHAR', token, { char: token.value || token.type }, 1);
  }

  parseLoop() {
    const openToken = this.next(); // [
    const afterOpen = this.peek();
    if (!afterOpen || afterOpen.type !== 'LPAREN') {
      const where = afterOpen || openToken;
      this.fail('E_LOOP_COND', where, {}, where.length || 1);
    }
    this.next(); // (

    const cond = this.parseBlock(new Set(['PIPE', 'RPAREN']));
    let recheck = false;
    if (this.peek() && this.peek().type === 'PIPE') {
      recheck = true;
      this.next();
    }
    const afterCond = this.peek();
    if (!afterCond || afterCond.type !== 'RPAREN') {
      const where = afterCond || openToken;
      this.fail('E_COND_CLOSE', where, {}, 1);
    }
    this.next(); // )

    const body = this.parseBlock(new Set(['RBRACKET']));
    const closeToken = this.peek();
    if (!closeToken || closeToken.type !== 'RBRACKET') {
      this.fail('E_LOOP_CLOSE', openToken, {}, 1);
    }
    this.next();
    return {
      type: 'loop',
      cond,
      recheck,
      body,
      line: openToken.line,
      column: openToken.column,
      closeLine: closeToken.line
    };
  }

  parseIf() {
    const openToken = this.next(); // {
    const afterOpen = this.peek();
    if (!afterOpen || afterOpen.type !== 'LPAREN') {
      const where = afterOpen || openToken;
      this.fail('E_IF_COND', where, {}, 1);
    }
    this.next(); // (
    const cond = this.parseBlock(new Set(['RPAREN']));
    if (!this.peek() || this.peek().type !== 'RPAREN') {
      this.fail('E_COND_CLOSE', this.peek() || openToken, {}, 1);
    }
    this.next(); // )
    // Grammar: { (condition) body }
    // The braces belong to the branch itself, so an empty body is simply
    // `{()}` and an empty else is `${}`.
    const body = this.parseBlock(new Set(['RBRACE']));
    if (!this.peek() || this.peek().type !== 'RBRACE') {
      this.fail('E_IF_CLOSE', openToken, {}, 1);
    }
    this.next();

    const branches = [{
      kind: 'if',
      cond,
      body,
      line: openToken.line,
      column: openToken.column
    }];

    let hadElse = false;
    while (this.peek() && this.peek().type === 'DOLLAR') {
      const dollarToken = this.next();
      // $ branches use their own brace block: `${(condition) body}` is an
      // else-if and `${body}` is an else. Parentheses are optional.
      if (!this.peek() || this.peek().type !== 'LBRACE') {
        this.fail('E_ELSE_BRACE', dollarToken, {}, 1);
      }
      this.next(); // {
      let branchCond = null;
      let kind = 'else';
      if (this.peek() && this.peek().type === 'LPAREN') {
        this.next(); // (
        branchCond = this.parseBlock(new Set(['RPAREN']));
        if (!this.peek() || this.peek().type !== 'RPAREN') {
          this.fail('E_COND_CLOSE', this.peek() || dollarToken, {}, 1);
        }
        this.next(); // )
        kind = 'else-if';
      }
      const branchBody = this.parseBlock(new Set(['RBRACE']));
      if (!this.peek() || this.peek().type !== 'RBRACE') {
        this.fail('E_ELSE_CLOSE', dollarToken, {}, 1);
      }
      this.next();
      branches.push({
        kind,
        cond: branchCond,
        body: branchBody,
        line: dollarToken.line,
        column: dollarToken.column
      });
      if (kind === 'else') {
        hadElse = true;
        break;
      }
    }

    if (hadElse && this.peek() && this.peek().type === 'DOLLAR') {
      this.fail('E_ELSE_AFTER_ELSE', this.peek(), {}, 1);
    }

    return {
      type: 'if',
      branches,
      line: openToken.line,
      column: openToken.column
    };
  }
}

module.exports = { Parser, MAX_CELLS, MAX_FUNCTIONS };
