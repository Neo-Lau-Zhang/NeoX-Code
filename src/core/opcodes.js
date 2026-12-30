'use strict';

/**
 * NeoX Code bytecode instruction set.
 *
 * This table is shared by the JavaScript toolchain and mirrored by the enum in
 * runtime/neox-runtime.c. If you add or reorder an opcode, update both files.
 */
const OP = Object.freeze({
  ADD: 0,            // a: signed delta
  MOVE: 1,           // a: direction (0 left, 1 right, 2 up, 3 down), b: count
  OUT_INT: 2,        // print pointer cell as a signed decimal
  OUT_CHAR: 3,       // print chr(pointer cell mod 128)
  IN_INT: 4,         // read a signed 64-bit decimal into pointer cell
  JMP: 5,            // a: target
  JZ: 6,             // a: target; jump if pointer cell == 0
  JNZ: 7,            // a: target; jump if pointer cell != 0
  COND_JZ: 8,        // a: target; jump if captured condition was false
  COND_JNZ: 9,       // a: target; jump if captured condition was true
  CALL: 10,          // a: function entry
  RET: 11,
  HALT: 12,
  TXN_BEGIN: 13,
  TXN_ROLLBACK: 14,  // capture truth, then restore cells written by this condition
  SET_OUTPUT: 15,    // a: string index
  SET_INPUT: 16,     // a: string index
  DELETE_FILE: 17,   // a: string index
  OPEN_FILE: 18,     // a: string index
  OPEN_URL: 19,      // a: string index
  RUN_ADMIN: 20,     // a: string index (base64 of a UTF-16LE PowerShell command)
  RESET_PTR: 21
});

const OP_COUNT = 22;

const OP_NAMES = [
  'ADD', 'MOVE', 'OUT_INT', 'OUT_CHAR', 'IN_INT', 'JMP', 'JZ', 'JNZ',
  'COND_JZ', 'COND_JNZ', 'CALL', 'RET', 'HALT', 'TXN_BEGIN', 'TXN_ROLLBACK',
  'SET_OUTPUT', 'SET_INPUT', 'DELETE_FILE', 'OPEN_FILE', 'OPEN_URL',
  'RUN_ADMIN', 'RESET_PTR'
];

/** Directions for OP.MOVE. */
const DIR = Object.freeze({ LEFT: 0, RIGHT: 1, UP: 2, DOWN: 3 });
const MOVE_CHARS = Object.freeze({ '<': DIR.LEFT, '>': DIR.RIGHT, '^': DIR.UP, '\\': DIR.DOWN });

/**
 * "Visible" instructions are the user-meaningful operations. The debugger
 * steps from one visible instruction to the next, skipping jumps, transaction
 * bookkeeping and function returns. Breakpoints are tested before each visible
 * instruction.
 */
const VISIBLE_OPS = new Set([
  OP.ADD, OP.MOVE, OP.OUT_INT, OP.OUT_CHAR, OP.IN_INT, OP.CALL, OP.HALT,
  OP.SET_OUTPUT, OP.SET_INPUT, OP.DELETE_FILE, OP.OPEN_FILE, OP.OPEN_URL,
  OP.RUN_ADMIN, OP.RESET_PTR
]);

/** Instructions whose `a` operand is a jump/function target. */
const TARGET_OPS = new Set([OP.JMP, OP.JZ, OP.JNZ, OP.COND_JZ, OP.COND_JNZ, OP.CALL]);

/** Instructions whose `a` operand indexes the string table. */
const STRING_OPS = new Set([OP.SET_OUTPUT, OP.SET_INPUT, OP.DELETE_FILE, OP.OPEN_FILE, OP.OPEN_URL, OP.RUN_ADMIN]);

module.exports = {
  OP, OP_COUNT, OP_NAMES, DIR, MOVE_CHARS, VISIBLE_OPS, TARGET_OPS, STRING_OPS
};
