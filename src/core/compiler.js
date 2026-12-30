'use strict';

const { tokenize, normalizeSource } = require('./lexer');
const { Parser } = require('./parser');
const { OP, MOVE_CHARS } = require('./opcodes');
const { createError } = require('./errors');

const MAX_INSNS = 2000000;
const MAX_STRINGS = 100000;
const MAX_STRING_BYTES = 1024 * 1024;
const MAX_TOTAL_STRING_BYTES = 16 * 1024 * 1024;
const INT32_MAX = 2147483647;

/**
 * Compile a parsed NeoX program into the linear instruction image shared by
 * the JavaScript interpreter and the native runtime.
 */
class BytecodeCompiler {
  constructor(program) {
    this.program = program;
    this.insns = [];
    this.strings = [];
    this.stringIndex = new Map();
    this.stringBytes = 0;
    this.callPatches = [];
    this.functions = [];
    this.functionEntries = new Map();
    this.guardLine = 1;
  }

  limitExceeded(kind, limit, line) {
    throw createError('E_PROGRAM_LIMIT', line || this.guardLine || 1, 1, { kind, limit: String(limit) });
  }

  emit(op, a, b, line) {
    if (this.insns.length >= MAX_INSNS) {
      this.limitExceeded('instructions', MAX_INSNS.toLocaleString('en-US'), line);
    }
    const idx = this.insns.length;
    this.insns.push({
      op,
      a: a | 0,
      b: b | 0,
      line: Math.max(1, line || 1)
    });
    return idx;
  }

  addString(value, line) {
    if (this.stringIndex.has(value)) return this.stringIndex.get(value);
    const bytes = Buffer.byteLength(value, 'utf8');
    if (this.strings.length >= MAX_STRINGS) this.limitExceeded('strings', MAX_STRINGS.toLocaleString('en-US'), line);
    if (bytes > MAX_STRING_BYTES) this.limitExceeded('stringLength', '1 MB', line);
    if (this.stringBytes + bytes > MAX_TOTAL_STRING_BYTES) this.limitExceeded('stringBytes', '16 MB', line);
    const idx = this.strings.length;
    this.strings.push(value);
    this.stringIndex.set(value, idx);
    this.stringBytes += bytes;
    return idx;
  }

  emitAdd(delta, line) {
    let remaining = delta;
    while (remaining !== 0) {
      let chunk = remaining;
      if (chunk > INT32_MAX) chunk = INT32_MAX;
      else if (chunk < -INT32_MAX) chunk = -INT32_MAX;
      this.emit(OP.ADD, chunk, 0, line);
      remaining -= chunk;
    }
  }

  compile() {
    const program = this.program;
    this.compileBlock(program.main);
    this.emit(OP.HALT, 0, 0, Math.max(1, program.lineCount));

    for (const fn of program.functions) {
      const entry = this.insns.length;
      this.functionEntries.set(fn.name, entry);
      this.functions.push({ name: fn.name, entry, line: fn.line });
      this.compileBlock(fn.body);
      this.emit(OP.RET, 0, 0, fn.closeLine || fn.line);
    }

    for (const patch of this.callPatches) {
      const entry = this.functionEntries.get(patch.name);
      if (entry === undefined) {
        throw createError('E_FUNC_UNKNOWN', patch.line, 1, { name: patch.name });
      }
      this.insns[patch.idx].a = entry;
    }

    return {
      version: 1,
      width: program.width,
      height: program.height,
      insns: this.insns,
      strings: this.strings,
      functions: this.functions,
      mainEntry: 0,
      lineCount: program.lineCount,
      definition: program.definition,
      stats: {
        width: program.width,
        height: program.height,
        cells: program.width * program.height,
        instructions: this.insns.length,
        functions: this.functions.length,
        strings: this.strings.length
      }
    };
  }

  compileBlock(statements) {
    for (let i = 0; i < statements.length; i++) {
      const st = statements[i];

      // Fold consecutive + / - operations. Two's-complement wrap makes this safe.
      if (st.type === 'op' && (st.op === '+' || st.op === '-')) {
        let delta = 0;
        while (i < statements.length) {
          const cur = statements[i];
          if (cur.type !== 'op' || (cur.op !== '+' && cur.op !== '-')) break;
          delta += cur.op === '+' ? 1 : -1;
          i++;
        }
        i--;
        if (delta !== 0) this.emitAdd(delta, st.line);
        continue;
      }

      // Fold runs of the same movement operator into one checked move.
      if (st.type === 'op' && (st.op === '<' || st.op === '>' || st.op === '^' || st.op === '\\')) {
        const dir = MOVE_CHARS[st.op];
        let count = 0;
        while (i < statements.length) {
          const cur = statements[i];
          if (cur.type !== 'op' || MOVE_CHARS[cur.op] !== dir) break;
          count++;
          i++;
        }
        i--;
        let remaining = count;
        while (remaining > 0) {
          const chunk = Math.min(remaining, INT32_MAX);
          this.emit(OP.MOVE, dir, chunk, st.line);
          remaining -= chunk;
        }
        continue;
      }

      this.compileStatement(st);
    }
  }

  compileStatement(st) {
    if (st.type === 'op') {
      switch (st.op) {
        case ':': this.emit(OP.IN_INT, 0, 0, st.line); break;
        case ';': this.emit(OP.OUT_INT, 0, 0, st.line); break;
        case '~': this.emit(OP.OUT_CHAR, 0, 0, st.line); break;
        case '.': this.emit(OP.RESET_PTR, 0, 0, st.line); break;
        default:
          throw createError('E_UNEXPECTED_CHAR', st.line, st.column || 1, { char: st.op });
      }
      return;
    }

    if (st.type === 'loop') {
      this.compileLoop(st);
      return;
    }

    if (st.type === 'if') {
      this.compileIf(st);
      return;
    }

    if (st.type === 'call') {
      const idx = this.emit(OP.CALL, 0, 0, st.line);
      this.callPatches.push({ idx, name: st.name, line: st.line, column: st.column || 1 });
      return;
    }

    if (st.type === 'directive') {
      const op = OP[st.kind];
      if (op === undefined) {
        throw createError('E_INTERNAL', st.line || 1, 1, { detail: `unknown directive kind ${st.kind}` });
      }
      const strIndex = this.addString(st.value, st.line);
      this.emit(op, strIndex, 0, st.line);
      return;
    }

    throw createError('E_INTERNAL', st.line || 1, 1, { detail: `unknown statement type ${st.type}` });
  }

  compileLoop(st) {
    const line = st.line;
    const closeLine = st.closeLine || line;

    // Evaluate the initial condition inside a transaction.
    this.emit(OP.TXN_BEGIN, 0, 0, line);
    this.compileBlock(st.cond);
    this.emit(OP.TXN_ROLLBACK, 0, 0, line);
    const initialJz = this.emit(OP.COND_JZ, 0, 0, line);

    const bodyStart = this.insns.length;
    this.compileBlock(st.body);

    let finalJz = -1;
    if (st.recheck) {
      // [(cond|) body]: at ']', evaluate the condition again, roll it back and
      // repeat the body when the captured condition was true.
      this.emit(OP.TXN_BEGIN, 0, 0, closeLine);
      this.compileBlock(st.cond);
      this.emit(OP.TXN_ROLLBACK, 0, 0, closeLine);
      this.emit(OP.COND_JNZ, bodyStart, 0, closeLine);
    } else {
      // [(cond) body]: at ']', test the live pointer cell.
      finalJz = this.emit(OP.JZ, 0, 0, closeLine);
      this.emit(OP.JMP, bodyStart, 0, closeLine);
    }

    const exit = this.insns.length;
    this.insns[initialJz].a = exit;
    if (finalJz !== -1) this.insns[finalJz].a = exit;
  }

  compileIf(st) {
    const endJumps = [];
    const branches = st.branches;
    for (let bi = 0; bi < branches.length; bi++) {
      const br = branches[bi];
      const last = bi === branches.length - 1;
      let jzIndex = -1;

      if (br.cond !== null) {
        this.emit(OP.TXN_BEGIN, 0, 0, br.line);
        this.compileBlock(br.cond);
        this.emit(OP.TXN_ROLLBACK, 0, 0, br.line);
        jzIndex = this.emit(OP.COND_JZ, 0, 0, br.line);
      }

      this.compileBlock(br.body);
      if (!last) {
        endJumps.push(this.emit(OP.JMP, 0, 0, br.line));
      }
      if (jzIndex !== -1) {
        this.insns[jzIndex].a = this.insns.length;
      }
    }
    const end = this.insns.length;
    for (const idx of endJumps) this.insns[idx].a = end;
  }
}

/**
 * Parse and compile NeoX source text.
 * @param {string} source
 * @returns {{program: object, image: object}}
 */
function compileSource(source) {
  const normalized = normalizeSource(source);
  const lineCount = normalized.split('\n').length;
  const tokens = tokenize(normalized);
  const parser = new Parser(tokens, lineCount);
  const program = parser.parse();
  const image = new BytecodeCompiler(program).compile();
  return { program, image };
}

module.exports = {
  compileSource,
  BytecodeCompiler,
  MAX_INSNS,
  MAX_STRINGS,
  MAX_STRING_BYTES,
  MAX_TOTAL_STRING_BYTES
};
