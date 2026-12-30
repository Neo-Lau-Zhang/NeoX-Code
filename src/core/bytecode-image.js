'use strict';

const { OP, OP_COUNT, TARGET_OPS, STRING_OPS } = require('./opcodes');
const { createError } = require('./errors');

const MAX_CELLS = 1000000;
const MAX_CALL_DEPTH = 10000;

function invalid(detail) {
  return createError('E_INTERNAL', null, null, { detail: `invalid bytecode image: ${detail}` });
}

function isInt(value) {
  return typeof value === 'number' && Number.isInteger(value);
}

/**
 * Validate an instruction image produced by compileSource() before executing
 * it or serializing it. Throws NeoXError(E_INTERNAL) on malformed input.
 */
function validateImage(image) {
  if (!image || typeof image !== 'object') throw invalid('not an object');
  if (image.version !== 1) throw invalid('unsupported version');
  const { width, height, insns, strings, functions, mainEntry } = image;
  if (!isInt(width) || !isInt(height) || width < 1 || height < 1) throw invalid('bad dimensions');
  if (width * height > MAX_CELLS) throw invalid('array too large');
  if (!Array.isArray(insns) || insns.length === 0) throw invalid('missing instructions');
  if (!Array.isArray(strings) || !Array.isArray(functions)) throw invalid('missing tables');
  if (mainEntry !== 0) throw invalid('main entry must be 0');

  const seenEntries = new Set();
  for (const fn of functions) {
    if (!fn || typeof fn.name !== 'string' || !isInt(fn.entry) || fn.entry < 0 || fn.entry >= insns.length) {
      throw invalid('bad function entry');
    }
    if (seenEntries.has(fn.entry)) throw invalid('duplicate function entry');
    seenEntries.add(fn.entry);
  }

  for (const s of strings) {
    if (typeof s !== 'string') throw invalid('non-string table entry');
  }

  for (let i = 0; i < insns.length; i++) {
    const insn = insns[i];
    if (!insn || typeof insn !== 'object') throw invalid(`instruction ${i} is not an object`);
    const { op, a, b, line } = insn;
    if (!isInt(op) || op < 0 || op >= OP_COUNT) throw invalid(`instruction ${i} has bad opcode`);
    if (!isInt(a) || !isInt(b) || a < -2147483648 || a > 2147483647 || b < -2147483648 || b > 2147483647) {
      throw invalid(`instruction ${i} has bad operands`);
    }
    if (!isInt(line) || line < 1) throw invalid(`instruction ${i} has bad line`);

    if (op === OP.ADD && a === 0) throw invalid(`instruction ${i} is a zero ADD`);
    if (op === OP.MOVE) {
      if (a < 0 || a > 3 || b < 1) throw invalid(`instruction ${i} has bad move operands`);
    }
    if (TARGET_OPS.has(op)) {
      if (a < 0 || a >= insns.length) throw invalid(`instruction ${i} has a target outside the program`);
    }
    if (STRING_OPS.has(op)) {
      if (a < 0 || a >= strings.length) throw invalid(`instruction ${i} has a bad string index`);
    }
  }
}

module.exports = { validateImage, MAX_CALL_DEPTH, MAX_CELLS };
