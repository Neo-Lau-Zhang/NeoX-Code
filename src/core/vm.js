'use strict';

const { OP, DIR } = require('./opcodes');
const { validateImage, MAX_CALL_DEPTH } = require('./bytecode-image');
const { createError, NeoXError } = require('./errors');

/**
 * Deterministic interpreter for NeoX bytecode.
 *
 * Status values:
 *   'ready'         constructed, no instruction executed
 *   'running'       ready to execute the next instruction
 *   'paused'        paused by the debugger (not modified by executeInstruction)
 *   'waiting_input' blocked inside ':' until the host supplies input
 *   'done'          HALT reached
 *   'error'         a runtime error occurred (see `error`)
 *   'stopped'       cancelled by the host
 *
 * The host owns the scheduling policy (run, step, breakpoints, pause). The VM
 * executes exactly one instruction per executeInstruction() call. Internal
 * instructions (jumps, transaction bookkeeping, returns) are still counted by
 * the host's instruction watchdog; the debugger's step granularity is handled
 * by the host using OP.VISIBLE_OPS.
 */
class NeoXVM {
  constructor(image, env) {
    validateImage(image);
    if (!env) throw createError('E_INTERNAL', null, null, { detail: 'runtime environment is required' });
    this.image = image;
    this.width = image.width;
    this.height = image.height;
    this.insns = image.insns;
    this.strings = image.strings;
    this.env = env;

    this.entryNames = new Map();
    for (const fn of image.functions) this.entryNames.set(fn.entry, fn.name);

    // BigInt64Array stores two's-complement int64 and wraps on assignment.
    this.cells = new BigInt64Array(this.width * this.height);

    this.pc = 0;
    this.x = 0;
    this.y = 0;
    this.steps = 0;
    this.status = 'ready';
    this.error = null;
    this.condResult = 0;
    this.callStack = [];
    this.txnStack = [];
    this.pendingInput = null;
  }

  currentInsn() {
    if (this.pc < 0 || this.pc >= this.insns.length) return null;
    return this.insns[this.pc];
  }

  cellIndex() {
    return this.y * this.width + this.x;
  }

  pointerValue() {
    return this.cells[this.cellIndex()];
  }

  /**
   * Write a cell (wrapping to int64) and record the previous value in every
   * active condition transaction. The first recorded value is the one from
   * before the outermost condition began, which is exactly what rollback
   * needs.
   */
  writeCell(index, value) {
    const previous = this.cells[index];
    const wrapped = BigInt.asIntN(64, value);
    this.cells[index] = wrapped;
    for (const txn of this.txnStack) {
      if (!txn.has(index)) txn.set(index, previous);
    }
  }

  stringAt(index) {
    if (index < 0 || index >= this.strings.length) {
      throw createError('E_INTERNAL', null, null, { detail: `string index ${index} out of range` });
    }
    return this.strings[index];
  }

  /** Build a serializable error diagnostic from a thrown value and instruction. */
  fail(err, insn) {
    let error;
    if (err instanceof NeoXError) {
      if (err.line === null || err.line === undefined) err.line = insn ? insn.line : null;
      error = err;
    } else {
      const detail = err && err.message ? err.message : String(err);
      error = createError('E_INTERNAL', insn ? insn.line : null, null, { detail });
    }
    this.error = {
      code: error.code,
      message: error.message,
      line: typeof error.line === 'number' ? error.line : null,
      column: typeof error.column === 'number' ? error.column : null,
      params: error.params || {}
    };
    this.status = 'error';
    return 'error';
  }

  /**
   * Execute one bytecode instruction. Returns the resulting VM status.
   * A ':' instruction with no input available returns 'waiting_input' without
   * executing; the host can call executeInstruction() again later.
   */
  executeInstruction() {
    if (this.status !== 'running' && this.status !== 'ready') return this.status;
    if (this.status === 'ready') this.status = 'running';

    const insn = this.currentInsn();
    if (!insn) {
      return this.fail(createError('E_INTERNAL', null, null, { detail: 'program counter is out of range' }), null);
    }

    // Pause before incrementing steps when input is required.
    if (insn.op === OP.IN_INT && this.pendingInput === null) {
      let requested;
      try {
        requested = this.env.requestInput({ x: this.x, y: this.y, line: insn.line });
      } catch (err) {
        return this.fail(err, insn);
      }
      if (requested === undefined || requested === null) {
        this.status = 'waiting_input';
        return 'waiting_input';
      }
      this.pendingInput = requested;
    }

    this.steps++;

    try {
      switch (insn.op) {
        case OP.ADD: {
          const idx = this.cellIndex();
          this.writeCell(idx, this.cells[idx] + BigInt(insn.a));
          this.pc++;
          break;
        }

        case OP.MOVE: {
          let dx = 0;
          let dy = 0;
          if (insn.a === DIR.LEFT) dx = -1;
          else if (insn.a === DIR.RIGHT) dx = 1;
          else if (insn.a === DIR.UP) dy = -1;
          else if (insn.a === DIR.DOWN) dy = 1;
          const nx = this.x + dx * insn.b;
          const ny = this.y + dy * insn.b;
          if (nx < 0 || nx >= this.width || ny < 0 || ny >= this.height) {
            throw createError('E_POINTER_BOUNDS', null, null, {
              x: nx, y: ny, width: this.width, height: this.height
            });
          }
          this.x = nx;
          this.y = ny;
          this.pc++;
          break;
        }

        case OP.OUT_INT:
          this.env.writeOutput(this.pointerValue().toString());
          this.pc++;
          break;

        case OP.OUT_CHAR: {
          const code = Number(this.pointerValue() & 127n);
          this.env.writeOutput(String.fromCharCode(code));
          this.pc++;
          break;
        }

        case OP.IN_INT: {
          const pending = this.pendingInput;
          if (!pending || (pending.eof !== true && typeof pending.value !== 'bigint')) {
            throw createError('E_INTERNAL', null, null, { detail: 'invalid pending input value' });
          }
          this.writeCell(this.cellIndex(), pending.eof === true ? 0n : pending.value);
          this.pendingInput = null;
          this.pc++;
          break;
        }

        case OP.JMP:
          this.pc = insn.a;
          break;

        case OP.JZ:
          if (this.pointerValue() === 0n) this.pc = insn.a;
          else this.pc++;
          break;

        case OP.JNZ:
          if (this.pointerValue() !== 0n) this.pc = insn.a;
          else this.pc++;
          break;

        case OP.COND_JZ:
          if (this.condResult === 0) this.pc = insn.a;
          else this.pc++;
          break;

        case OP.COND_JNZ:
          if (this.condResult !== 0) this.pc = insn.a;
          else this.pc++;
          break;

        case OP.CALL: {
          if (this.callStack.length >= MAX_CALL_DEPTH) {
            throw createError('E_CALL_DEPTH', null, null, { max: MAX_CALL_DEPTH });
          }
          const name = this.entryNames.get(insn.a) || `function@${insn.a}`;
          this.callStack.push({ ret: this.pc + 1, name });
          this.pc = insn.a;
          break;
        }

        case OP.RET: {
          const frame = this.callStack.pop();
          if (!frame) throw createError('E_INTERNAL', null, null, { detail: 'RET with an empty call stack' });
          this.pc = frame.ret;
          break;
        }

        case OP.HALT:
          this.status = 'done';
          break;

        case OP.TXN_BEGIN:
          this.txnStack.push(new Map());
          this.pc++;
          break;

        case OP.TXN_ROLLBACK: {
          const txn = this.txnStack.pop();
          if (!txn) throw createError('E_INTERNAL', null, null, { detail: 'TXN_ROLLBACK without TXN_BEGIN' });
          // Capture the truth of the pointer cell BEFORE restoring the data.
          this.condResult = this.pointerValue() === 0n ? 0 : 1;
          for (const [idx, value] of txn) this.cells[idx] = value;
          this.pc++;
          break;
        }

        case OP.SET_OUTPUT:
          this.env.openOutput(this.stringAt(insn.a));
          this.pc++;
          break;

        case OP.SET_INPUT:
          this.env.openInput(this.stringAt(insn.a));
          this.pc++;
          break;

        case OP.DELETE_FILE:
          this.env.deleteFile(this.stringAt(insn.a));
          this.pc++;
          break;

        case OP.OPEN_FILE:
          this.env.openFile(this.stringAt(insn.a));
          this.pc++;
          break;

        case OP.OPEN_URL:
          this.env.openUrl(this.stringAt(insn.a));
          this.pc++;
          break;

        case OP.RUN_ADMIN:
          this.env.runAdmin(this.stringAt(insn.a));
          this.pc++;
          break;

        case OP.RESET_PTR:
          this.x = 0;
          this.y = 0;
          this.pc++;
          break;

        default:
          throw createError('E_INTERNAL', null, null, { detail: `unsupported opcode ${insn.op}` });
      }
    } catch (err) {
      return this.fail(err, insn);
    }

    return this.status;
  }
}

module.exports = { NeoXVM };
