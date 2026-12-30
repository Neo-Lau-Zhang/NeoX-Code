#!/usr/bin/env node
/*
 * NeoX Code command line tool.
 *
 *   nxc run   <file.nxc> [--input "1 2 3"] [--input-file values.txt]
 *   nxc build <file.nxc> [-o program.exe]
 *   nxc info  <file.nxc>
 *
 * `run` executes on the JavaScript VM (the same engine as Studio's run/debug).
 * `build` stamps the compiled bytecode image onto the native Windows runtime.
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { compileSource } = require('../src/core/compiler');
const { NeoXVM } = require('../src/core/vm');
const { NodeRuntimeEnv } = require('../src/core/runtime-env');
const { buildExecutableBuffer } = require('../src/core/executable');
const { errorInfo } = require('../src/core/errors');

const VERSION = require('../package.json').version;

function usage() {
  return [
    `NeoX Code command line ${VERSION}`,
    '',
    'Usage:',
    '  nxc run   <file.nxc> [--input "1 2 3"] [--input-file values.txt]',
    '  nxc build <file.nxc> [-o program.exe]',
    '  nxc info  <file.nxc>',
    '',
    'Run options:',
    '  --input "..."       Integer tokens consumed by ":" instructions.',
    '  --input-file FILE   Read tokens from a UTF-8 file.',
    '  --lang zh|en        Language for runtime log messages (default: en).',
    '',
    'Build options:',
    '  -o, --output FILE   Output .exe path (default: source name with .exe).',
    '',
    'Examples:',
    '  npm run cli -- run samples/hello.nxc',
    '  npm run cli -- run samples/echo.nxc --input "21 21"',
    '  npm run cli -- build samples/hello.nxc -o out/hello.exe',
    '  out/hello.exe',
    ''
  ].join('\n');
}

function fail(message, code = 1) {
  process.stderr.write(`nxc: ${message}\n`);
  process.exit(code);
}

function parseArgs(argv) {
  const command = argv[0];
  const positional = [];
  const options = {};
  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-o' || arg === '--output' || arg === '--input' || arg === '--input-file' || arg === '--lang') {
      const value = argv[++i];
      if (value === undefined) fail(`missing value for ${arg}`);
      options[arg === '-o' ? '--output' : arg] = value;
    } else if (arg === '-h' || arg === '--help') {
      options.help = true;
    } else if (arg.startsWith('-') && arg !== '-') {
      fail(`unknown option: ${arg}`);
    } else {
      positional.push(arg);
    }
  }
  return { command, positional, options };
}

function readSource(file) {
  const abs = path.resolve(file);
  let stat;
  try {
    stat = fs.statSync(abs);
  } catch {
    fail(`source file not found: ${abs}`);
  }
  if (!stat.isFile()) fail(`not a file: ${abs}`);
  return { abs, source: fs.readFileSync(abs, 'utf8') };
}

function formatCompileError(err) {
  const info = errorInfo(err, 'en');
  const where = info.line ? `line ${info.line}${info.column ? `:${info.column}` : ''}: ` : '';
  return `${where}[${info.code || 'E_INTERNAL'}] ${info.message}`;
}

function commandRun(file, options) {
  if (!file) fail('usage: nxc run <file.nxc> [--input "..."]');
  const { abs, source } = readSource(file);
  let compiled;
  try {
    compiled = compileSource(source);
  } catch (err) {
    fail(formatCompileError(err));
  }

  let inputTokens = [];
  if (options['--input-file']) {
    try {
      inputTokens = fs.readFileSync(path.resolve(options['--input-file']), 'utf8').split(/\s+/).filter(Boolean);
    } catch (err) {
      fail(`could not read input file: ${err.message}`);
    }
  } else if (options['--input'] !== undefined) {
    inputTokens = String(options['--input']).split(/\s+/).filter(Boolean);
  } else if (!process.stdin.isTTY) {
    // Piped input: `echo "5 7" | nxc run program.nxc`.
    try {
      inputTokens = fs.readFileSync(0, 'utf8').split(/\s+/).filter(Boolean);
    } catch {
      inputTokens = [];
    }
  }

  const env = new NodeRuntimeEnv({
    baseDir: path.dirname(abs),
    inputTokens,
    lang: options['--lang'] === 'zh' ? 'zh' : 'en'
  });
  const vm = new NeoXVM(compiled.image, env);
  let status = vm.status;
  try {
    // The host owns the scheduling loop; each call executes one instruction.
    while (status === 'ready' || status === 'running' || status === 'waiting_input') {
      status = vm.executeInstruction();
    }
  } finally {
    env.finish();
  }

  if (status === 'error') {
    const err = vm.error || { code: 'E_INTERNAL', message: 'Unknown runtime error', line: null };
    const where = err.line ? `line ${err.line}: ` : '';
    process.stderr.write(`\nnxc: runtime error at ${where}[${err.code}] ${err.message}\n`);
    process.exitCode = 1;
  } else {
    process.stdout.write(`\n[NeoX] done in ${vm.steps.toLocaleString('en-US')} steps\n`);
  }
}

async function commandBuild(file, options) {
  if (!file) fail('usage: nxc build <file.nxc> [-o program.exe]');
  const { abs, source } = readSource(file);
  let compiled;
  try {
    compiled = compileSource(source);
  } catch (err) {
    fail(formatCompileError(err));
  }
  const output = path.resolve(options['--output'] || abs.replace(/\.nxc$/i, '') + '.exe');
  const stubPath = path.join(__dirname, '..', 'runtime', 'neox-runtime.exe');
  try {
    const stub = await fs.promises.readFile(stubPath);
    const executable = await buildExecutableBuffer(compiled.image, stub);
    await fs.promises.mkdir(path.dirname(output), { recursive: true });
    await fs.promises.writeFile(output, executable);
    process.stdout.write(`Built ${output} (${executable.length.toLocaleString('en-US')} bytes, ${compiled.image.stats.instructions} instructions)\n`);
  } catch (err) {
    fail(`build failed: ${err.message}`);
  }
}

function commandInfo(file) {
  if (!file) fail('usage: nxc info <file.nxc>');
  const { abs, source } = readSource(file);
  let compiled;
  try {
    compiled = compileSource(source);
  } catch (err) {
    fail(formatCompileError(err));
  }
  const stats = compiled.image.stats;
  process.stdout.write([
    `file: ${abs}`,
    `array: ${stats.width} x ${stats.height} (${stats.cells} cells)`,
    `instructions: ${stats.instructions}`,
    `functions: ${stats.functions}`,
    `strings: ${stats.strings}`,
    ''
  ].join('\n'));
}

async function main() {
  const { command, positional, options } = parseArgs(process.argv.slice(2));
  if (options.help || !command || command === 'help' || command === '--help' || command === '-h') {
    process.stdout.write(usage());
    return;
  }
  if (command === 'version' || command === '--version' || command === '-V') {
    process.stdout.write(VERSION + '\n');
    return;
  }
  if (command === 'run') return commandRun(positional[0], options);
  if (command === 'build') return commandBuild(positional[0], options);
  if (command === 'info') return commandInfo(positional[0]);
  fail(`unknown command: ${command}\n\n${usage()}`);
}

main().catch((err) => {
  process.stderr.write(`nxc: unexpected error: ${err.stack || err}\n`);
  process.exit(1);
});
