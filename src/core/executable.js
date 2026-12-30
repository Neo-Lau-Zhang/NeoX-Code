'use strict';

const { validateImage, MAX_CELLS } = require('./bytecode-image');
const { createError } = require('./errors');
const { OP_COUNT } = require('./opcodes');

/**
 * A native NeoX executable is:
 *
 *   [ neox-runtime.exe stub ][ payload ][ 32-byte footer ]
 *
 * Footer (little endian, at the very end of the file):
 *   0  8  "NXCEXEC!"
 *   8  4  format version (1)
 *  12  4  payload offset
 *  16  4  payload length
 *  20  4  FNV-1a 32-bit checksum of the payload
 *  24  4  flags (0)
 *  28  4  end magic 0x4E45584E
 *
 * Payload (little endian):
 *   0  4  payload version (1)
 *   4  4  width
 *   8  4  height
 *  12  4  instruction count
 *  16  4  string count
 *  20  4  reserved (0)
 *  24 .. string table: for each string [u32 byteLength][UTF-8 bytes]
 *  ..    instructions: for each [u32 op][i32 a][u32 b][u32 line]
 *
 * runtime/neox-runtime.c mirrors this layout. The JavaScript IDE can still run
 * a compiled program without the native stub; both engines share this image.
 */

const FOOTER_SIZE = 32;
const PAYLOAD_HEADER_SIZE = 24;
const INSN_SIZE = 16;
const FORMAT_VERSION = 1;
const FOOTER_MAGIC = 'NXCEXEC!';
const FOOTER_END_MAGIC = 0x4E45584E;
const MAX_EXECUTABLE_SIZE = 0xFFFFFFFF;
const MAX_PAYLOAD_SIZE = 512 * 1024 * 1024;

/** FNV-1a 32-bit checksum (matches the native implementation). */
function fnv1a32(buffer) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < buffer.length; i++) {
    hash ^= buffer[i];
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function encodePayload(image) {
  validateImage(image);
  const stringBuffers = image.strings.map((s) => Buffer.from(s, 'utf8'));
  for (const buf of stringBuffers) {
    if (buf.length > 0xFFFFFFFF) throw createError('E_PROGRAM_LIMIT', 1, 1, { kind: 'stringLength', limit: '4 GB' });
  }
  let stringTableSize = 0;
  for (const buf of stringBuffers) stringTableSize += 4 + buf.length;
  const payloadLength = PAYLOAD_HEADER_SIZE + stringTableSize + image.insns.length * INSN_SIZE;
  if (payloadLength > MAX_PAYLOAD_SIZE) {
    throw createError('E_EXE_TOO_LARGE', 1, 1, { size: payloadLength, max: MAX_PAYLOAD_SIZE });
  }
  if (image.width > MAX_CELLS || image.height > MAX_CELLS) {
    throw createError('E_DEF_LIMIT', 1, 1, { cells: image.width * image.height, max: MAX_CELLS });
  }

  const payload = Buffer.alloc(payloadLength);
  payload.writeUInt32LE(1, 0);
  payload.writeUInt32LE(image.width, 4);
  payload.writeUInt32LE(image.height, 8);
  payload.writeUInt32LE(image.insns.length, 12);
  payload.writeUInt32LE(image.strings.length, 16);
  payload.writeUInt32LE(0, 20);

  let pos = PAYLOAD_HEADER_SIZE;
  for (const buf of stringBuffers) {
    payload.writeUInt32LE(buf.length, pos);
    pos += 4;
    buf.copy(payload, pos);
    pos += buf.length;
  }
  for (const insn of image.insns) {
    payload.writeUInt32LE(insn.op >>> 0, pos);
    payload.writeInt32LE(insn.a | 0, pos + 4);
    payload.writeUInt32LE(insn.b >>> 0, pos + 8);
    payload.writeUInt32LE(insn.line >>> 0, pos + 12);
    pos += INSN_SIZE;
  }
  return payload;
}

function buildExecutableBuffer(image, stub, options = {}) {
  if (!Buffer.isBuffer(stub) || stub.length < 64) {
    throw createError('E_STUB_INVALID', 1, 1, {});
  }
  const payload = encodePayload(image);
  const total = stub.length + payload.length + FOOTER_SIZE;
  if (total > MAX_EXECUTABLE_SIZE || (options.maxSize && total > options.maxSize)) {
    throw createError('E_EXE_TOO_LARGE', 1, 1, {
      size: total,
      max: Math.min(MAX_EXECUTABLE_SIZE, options.maxSize || MAX_EXECUTABLE_SIZE)
    });
  }

  const footer = Buffer.alloc(FOOTER_SIZE);
  footer.write(FOOTER_MAGIC, 0, 8, 'ascii');
  footer.writeUInt32LE(FORMAT_VERSION, 8);
  footer.writeUInt32LE(stub.length, 12);
  footer.writeUInt32LE(payload.length, 16);
  footer.writeUInt32LE(fnv1a32(payload), 20);
  footer.writeUInt32LE(0, 24);
  footer.writeUInt32LE(FOOTER_END_MAGIC, 28);

  return Buffer.concat([stub, payload, footer]);
}

function decodePayload(payload) {
  if (!Buffer.isBuffer(payload) || payload.length < PAYLOAD_HEADER_SIZE) {
    throw createError('E_INTERNAL', null, null, { detail: 'native payload is truncated' });
  }
  const version = payload.readUInt32LE(0);
  const width = payload.readUInt32LE(4);
  const height = payload.readUInt32LE(8);
  const insnCount = payload.readUInt32LE(12);
  const stringCount = payload.readUInt32LE(16);
  if (version !== 1) throw createError('E_INTERNAL', null, null, { detail: `unsupported native payload version ${version}` });
  if (width < 1 || height < 1 || width * height > MAX_CELLS) {
    throw createError('E_INTERNAL', null, null, { detail: 'native payload has invalid dimensions' });
  }
  if (insnCount < 1) throw createError('E_INTERNAL', null, null, { detail: 'native payload has no instructions' });

  let pos = PAYLOAD_HEADER_SIZE;
  const strings = [];
  for (let i = 0; i < stringCount; i++) {
    if (pos + 4 > payload.length) throw createError('E_INTERNAL', null, null, { detail: 'native string table is truncated' });
    const len = payload.readUInt32LE(pos);
    pos += 4;
    if (pos + len > payload.length) throw createError('E_INTERNAL', null, null, { detail: 'native string data is truncated' });
    strings.push(payload.toString('utf8', pos, pos + len));
    pos += len;
  }
  if (pos + insnCount * INSN_SIZE !== payload.length) {
    throw createError('E_INTERNAL', null, null, { detail: 'native instruction table size mismatch' });
  }
  const insns = [];
  for (let i = 0; i < insnCount; i++) {
    const op = payload.readUInt32LE(pos);
    const a = payload.readInt32LE(pos + 4);
    const b = payload.readUInt32LE(pos + 8);
    const line = payload.readUInt32LE(pos + 12);
    if (op >= OP_COUNT) throw createError('E_INTERNAL', null, null, { detail: 'native payload has an unknown opcode' });
    insns.push({ op, a, b, line });
    pos += INSN_SIZE;
  }

  const image = {
    version: 1,
    width,
    height,
    insns,
    strings,
    functions: [],
    mainEntry: 0,
    lineCount: 1
  };
  validateImage(image);
  return image;
}

/**
 * Parse a compiled NeoX executable (useful for tests and third-party tools).
 * Returns {image, payloadOffset, payloadLength, checksum, stubLength}. The
 * original native stub is not executed here.
 */
function parseExecutable(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < FOOTER_SIZE + PAYLOAD_HEADER_SIZE) {
    throw createError('E_INTERNAL', null, null, { detail: 'executable is too small' });
  }
  const footerOffset = buffer.length - FOOTER_SIZE;
  if (buffer.toString('ascii', footerOffset, footerOffset + 8) !== FOOTER_MAGIC) {
    throw createError('E_INTERNAL', null, null, { detail: 'missing NXCEXEC! footer' });
  }
  const version = buffer.readUInt32LE(footerOffset + 8);
  const payloadOffset = buffer.readUInt32LE(footerOffset + 12);
  const payloadLength = buffer.readUInt32LE(footerOffset + 16);
  const checksum = buffer.readUInt32LE(footerOffset + 20);
  const endMagic = buffer.readUInt32LE(footerOffset + 28);
  if (version !== FORMAT_VERSION || endMagic !== FOOTER_END_MAGIC) {
    throw createError('E_INTERNAL', null, null, { detail: 'unsupported executable footer' });
  }
  if (payloadOffset + payloadLength !== footerOffset) {
    throw createError('E_INTERNAL', null, null, { detail: 'executable payload bounds are inconsistent' });
  }
  const payload = buffer.subarray(payloadOffset, payloadOffset + payloadLength);
  if (fnv1a32(payload) !== checksum) {
    throw createError('E_INTERNAL', null, null, { detail: 'executable checksum mismatch' });
  }
  return {
    image: decodePayload(payload),
    payloadOffset,
    payloadLength,
    checksum,
    stubLength: payloadOffset
  };
}

module.exports = {
  buildExecutableBuffer,
  encodePayload,
  decodePayload,
  parseExecutable,
  fnv1a32,
  FOOTER_SIZE,
  PAYLOAD_HEADER_SIZE,
  INSN_SIZE,
  FORMAT_VERSION,
  FOOTER_END_MAGIC,
  MAX_EXECUTABLE_SIZE
};
