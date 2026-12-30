'use strict';

/*
 * Core test suite for the NeoX Code toolchain.
 * Run with: npm test
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { compileSource } = require('../src/core/compiler');
const { NeoXVM } = require('../src/core/vm');
const { NodeRuntimeEnv } = require('../src/core/runtime-env');
const { buildExecutableBuffer, parseExecutable } = require('../src/core/executable');
const { NeoXError } = require('../src/core/errors');

const ROOT = path.join(__dirname, '..');
const MAX_STEPS = 5_000_000;

/** Compile and run source with the JS VM, collecting output. */
function execute(source, options = {}) {
  const { image } = compileSource(source);
  const chunks = [];
  const logs = [];
  const env = new NodeRuntimeEnv({
    baseDir: options.baseDir || process.cwd(),
    inputTokens: options.inputs || [],
    output: (text) => chunks.push(text),
    log: (level, code, params) => logs.push({ level, code, params }),
    openPath: options.openPath || (async () => {}),
    openUrl: options.openUrl || (async () => {}),
    runAdmin: options.runAdmin || (async () => {})
  });
  const vm = new NeoXVM(image, env);
  let steps = 0;
  while (vm.status !== 'done' && vm.status !== 'error') {
    if (++steps > MAX_STEPS) throw new Error('test program exceeded step budget');
    vm.executeInstruction();
  }
  env.closeOutput();
  return { vm, env, output: chunks.join(''), logs };
}

function compileError(source) {
  try {
    compileSource(source);
  } catch (err) {
    if (err instanceof NeoXError) return err.code;
    throw err;
  }
  return null;
}

test('array definitions: 1D, canonical &/* rows, and classic & rows', () => {
  const one = compileSource('&&&\n.+\n');
  assert.equal(one.image.width, 3);
  assert.equal(one.image.height, 1);

  const square = compileSource('&&&\n***\n+;\n');
  assert.equal(square.image.width, 3);
  assert.equal(square.image.height, 3);

  const classic = compileSource('&&&\n&&&\n+;\n');
  assert.equal(classic.image.width, 3);
  assert.equal(classic.image.height, 2);

  assert.equal(compileError('***\n'), 'E_DEF_CHAR');
  assert.equal(compileError('&*\n'), 'E_DEF_MIXED');
  assert.equal(compileError('&&\n&&\n**\n'), 'E_DEF_MIXED');
  assert.equal(compileError('&&\n&&&\n'), 'E_DEF_WIDTH');
  assert.equal(compileError('+\n'), 'E_DEF_MISSING');
  assert.equal(compileError('&&\n+++\n&\n'), 'E_DEF_AFTER_CODE');
});

test('pointer moves in two dimensions and out-of-bounds raises E_POINTER_BOUNDS', () => {
  const program = [
    '&&&',
    '***',
    '>', '\\', '+++', ';', // (1,1) = 3
    '<', '^', // back to (0,0)
    '.', '>', ';' // (1,0) still 0
  ].join('\n') + '\n';
  const result = execute(program);
  assert.equal(result.vm.status, 'done');
  assert.equal(result.output, '30');

  for (const source of ['&&\n<\n', '&&\n>>\n', '&&\n^\n', '&&\n\\\n']) {
    const r = execute(source);
    assert.equal(r.vm.status, 'error');
    assert.equal(r.vm.error.code, 'E_POINTER_BOUNDS');
  }
});

test('arithmetic wraps at signed 64-bit boundaries', () => {
  const { image } = compileSource('&&\n+\n');
  const env = new NodeRuntimeEnv({ output: () => {}, log: () => {} });
  const vm = new NeoXVM(image, env);
  vm.writeCell(0, 9223372036854775807n);
  vm.executeInstruction(); // ADD 1
  assert.equal(vm.cells[0], -9223372036854775808n);
  vm.writeCell(0, -9223372036854775808n);
  vm.writeCell(0, vm.cells[0] - 1n);
  assert.equal(vm.cells[0], 9223372036854775807n);
});

test('output: decimal ;, ASCII ~ with modulo 128 on negative values', () => {
  const r = execute('&\n- ~\n');
  assert.equal(r.output.charCodeAt(0), 127);
  assert.equal(r.vm.status, 'done');
});

test('input overwrites the current cell and preserves int64 extremes', () => {
  const program = '&\n+++\n:\n;\n';
  const overwrite = execute(program, { inputs: ['7'] });
  assert.equal(overwrite.output, '7');
  assert.equal(overwrite.vm.cells[0], 7n);

  const min = execute(program, { inputs: ['-9223372036854775808'] });
  assert.equal(min.output, '-9223372036854775808');
  assert.equal(min.vm.cells[0], -9223372036854775808n);

  const max = execute(program, { inputs: ['9223372036854775807'] });
  assert.equal(max.output, '9223372036854775807');
  assert.equal(max.vm.cells[0], 9223372036854775807n);

  const bad = execute(program, { inputs: ['12x'] });
  assert.equal(bad.vm.status, 'error');
  assert.equal(bad.vm.error.code, 'E_INPUT_INVALID');

  const range = execute(program, { inputs: ['9223372036854775808'] });
  assert.equal(range.vm.error.code, 'E_INPUT_RANGE');
});

test('if: truth is captured before rollback, condition writes are undone, pointer moves persist', () => {
  const program = [
    '&&&',
    '+++', // cell 0 = 3
    '{',
    '  (------)', // 3 - 6 = -3: truthy, then rolls back to 3
    '  > +++++ ;', // print 5
    '}',
    '> ++ ;' // pointer was left at cell 1: go to cell 2 and print 2
  ].join('\n') + '\n';
  const r = execute(program);
  assert.equal(r.vm.status, 'done');
  assert.equal(r.output, '52');
  assert.deepEqual([...r.vm.cells], [3n, 5n, 2n]);

  const falsy = [
    '&&&',
    '++++', // cell 0 = 4
    '{',
    '  (----)', // becomes 0: falsy, rollback to 4, body skipped
    '  > +++++ ;',
    '}',
    '> ++ ;'
  ].join('\n') + '\n';
  const f = execute(falsy);
  assert.equal(f.output, '2');
  // The body was skipped, so the pointer is still on cell 0; `> ++ ;` lands on cell 1.
  assert.deepEqual([...f.vm.cells], [4n, 2n, 0n]);
});

test('else and else-if chain picks exactly one branch', () => {
  const program = [
    '&&&',
    '++', // cell 0 = 2
    '{',
    '  (--)', // false (2 - 2 == 0)
    '  > + ;', // would print 1
    '}',
    '$ {',
    '  (--)', // false again
    '  > ++ ;', // would print 2
    '}',
    '$ {',
    '  > +++ ;', // should print 3
    '}',
    '> + ;' // cell 3 = 1
  ].join('\n') + '\n';
  const r = execute(program);
  assert.equal(r.output, '31');
  assert.deepEqual([...r.vm.cells], [2n, 3n, 1n]);

  const elseIf = [
    '&&&',
    '++',
    '{',
    '  (--)', // false
    '  > + ;',
    '}',
    '$ {',
    '  ( )', // tests cell 0 (=2): true
    '  > +++++ ;', // print 5
    '}',
    '$ {',
    '  > + ;',
    '}'
  ].join('\n') + '\n';
  assert.equal(execute(elseIf).output, '5');
});

test('loop without | re-tests the pointer cell at ]', () => {
  const program = [
    '&&',
    '+++',
    '[()',
    '  ;',
    '  -',
    ']'
  ].join('\n') + '\n';
  const r = execute(program);
  assert.equal(r.output, '321');
  assert.equal(r.vm.cells[0], 0n);
});

test('loop with | re-evaluates a transactional condition at ]', () => {
  const sample = fs.readFileSync(path.join(ROOT, 'samples', 'recheck_loop.nxc'), 'utf8');
  assert.equal(execute(sample).output, '12345\n');

  const custom = [
    '&&',
    '+++++++', // c0 = 7
    '[ (---|) - ; ]'
  ].join('\n') + '\n';
  // Conditions: 7-3 truthy, body -> 6; 6-3 truthy -> 5; 5-3 truthy -> 4;
  // 4-3 truthy -> 3; 3-3 == 0 -> stop. Cell 0 must never be changed by the condition.
  const r = execute(custom);
  assert.equal(r.output, '6543');
  assert.equal(r.vm.cells[0], 3n);
});

test('functions use the shared array and keep the pointer position', () => {
  const program = [
    '&&&',
    '@twice {',
    '  ++',
    '}',
    '+',
    '@twice',
    ';',
    '>',
    'twice',
    ';'
  ].join('\n') + '\n';
  const r = execute(program);
  assert.equal(r.vm.status, 'done');
  assert.equal(r.output, '32');
  assert.deepEqual([...r.vm.cells], [3n, 2n, 0n]);
  assert.equal(compileError('&&\n@f {\n+\n}\n@f {\n-\n}\n'), 'E_FUNC_DUP');
  assert.equal(compileError('&&\n@missing\n'), 'E_FUNC_UNKNOWN');
  assert.equal(compileError('&&\n@f {\n@f\n}\n'), null); // recursive: valid to compile, runtime depth-limited
});

test('invalid syntax reports precise error codes', () => {
  assert.equal(compileError('&\n+9\n'), 'E_DIGIT');
  assert.equal(compileError('&\n[+]\n'), 'E_LOOP_COND');
  assert.equal(compileError('&\n[()+\n'), 'E_LOOP_CLOSE');
  assert.equal(compileError('&\n{+}\n'), 'E_IF_COND');
  assert.equal(compileError('&\n{()\n'), 'E_IF_CLOSE');
  assert.equal(compileError('&\n{()}$+\n'), 'E_ELSE_BRACE');
  assert.equal(compileError('&\n$ {\n+}\n'), 'E_UNEXPECTED_DOLLAR');
  assert.equal(compileError('&\n[() |]\n'), 'E_UNEXPECTED_BAR'); // | must be inside (...)
  assert.equal(compileError('&\n/* never closed\n'), 'E_COMMENT_UNTERMINATED');
  assert.equal(compileError('&\n%d foo\n'), 'E_UNKNOWN_PERCENT');
  assert.equal(compileError('&\n%u ftp://example.com\n'), 'E_URL_INVALID');
});

test('file directives: output !, input ?, delete ` and URL/admin hooks', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'neox-core-'));
  try {
    const out = execute('&\n!"result.txt"\n+ ~\n', { baseDir: dir });
    assert.equal(out.vm.status, 'done');
    assert.equal(fs.readFileSync(path.join(dir, 'result.txt'), 'utf8'), '\u0001');

    fs.writeFileSync(path.join(dir, 'values.txt'), ' 40\n2 ', 'utf8');
    const inp = execute('&&\n?"values.txt"\n: ; > : ;\n', { baseDir: dir });
    assert.equal(inp.output, '402');

    const missing = execute('&\n?"does-not-exist.txt"\n:\n', { baseDir: dir });
    assert.equal(missing.vm.error.code, 'E_INPUT_OPEN');

    fs.writeFileSync(path.join(dir, 'trash.txt'), 'bye', 'utf8');
    const del = execute('&\n`"trash.txt"\n', { baseDir: dir });
    assert.equal(del.vm.status, 'done');
    assert.equal(fs.existsSync(path.join(dir, 'trash.txt')), false);
    const delAgain = execute('&\n`"trash.txt"\n', { baseDir: dir });
    assert.equal(delAgain.vm.error.code, 'E_FILE_DELETE');

    const calls = { admin: [], url: [] };
    const sys = execute('&\n%p Write-Output hello\n%u example.com\n', {
      baseDir: dir,
      runAdmin: async (encoded) => { calls.admin.push(encoded); },
      openUrl: async (url) => { calls.url.push(url); }
    });
    assert.equal(sys.vm.status, 'done');
    assert.equal(calls.admin.length, 1);
    assert.equal(Buffer.from(calls.admin[0], 'base64').toString('utf16le'), 'Write-Output hello');
    assert.deepEqual(calls.url, ['https://example.com/']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('executable container round-trips the bytecode image and rejects tampering', () => {
  const { image } = compileSource(fs.readFileSync(path.join(ROOT, 'samples', 'hello.nxc'), 'utf8'));
  const stub = Buffer.alloc(128, 0x90);
  const built = buildExecutableBuffer(image, stub);
  assert.equal(built.subarray(0, 128).equals(stub), true);
  const parsed = parseExecutable(built);
  assert.equal(parsed.stubLength, 128);
  assert.deepEqual(parsed.image.insns, image.insns);
  assert.deepEqual(parsed.image.strings, image.strings);
  assert.equal(parsed.image.width, image.width);
  assert.equal(parsed.image.height, image.height);

  const tampered = Buffer.from(built);
  tampered[130] ^= 0xff;
  assert.throws(() => parseExecutable(tampered), /checksum/i);
});

test('all bundled samples produce their documented output', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'samples', 'manifest.json'), 'utf8'));
  assert.equal(manifest.length, 7);
  const cases = {
    hello: { runs: [{ inputs: [], expected: 'Hello World!\n' }] },
    adder: { runs: [{ inputs: ['20', '22'], expected: '42\n' }] },
    countdown: { runs: [{ inputs: ['5'], expected: '5 4 3 2 1 \n' }] },
    matrix: { runs: [{ inputs: [], expected: '123 456 789 \n' }] },
    branching: { runs: [{ inputs: ['1'], expected: 'N\n' }, { inputs: ['0'], expected: 'Z\n' }] },
    compare42: { runs: [{ inputs: ['42'], expected: 'Y\n' }, { inputs: ['7'], expected: 'N\n' }] },
    recheck_loop: { runs: [{ inputs: [], expected: '12345\n' }] }
  };
  for (const entry of manifest) {
    const source = fs.readFileSync(path.join(ROOT, 'samples', entry.file), 'utf8');
    const spec = cases[entry.id];
    assert.ok(spec, `missing test case for sample ${entry.id}`);
    for (let i = 0; i < spec.runs.length; i++) {
      const run = spec.runs[i];
      const result = execute(source, { inputs: run.inputs });
      assert.equal(result.vm.status, 'done', `${entry.id} should finish cleanly: ${JSON.stringify(result.vm.error)}`);
      assert.equal(result.output, run.expected, `sample ${entry.id} iteration ${i}`);
    }
    assert.equal(typeof entry.title.zh, 'string');
    assert.equal(typeof entry.title.en, 'string');
  }
});
