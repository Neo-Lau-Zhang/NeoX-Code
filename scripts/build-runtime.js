#!/usr/bin/env node
'use strict';

/**
 * Build the standalone native runtime stub.
 *
 * NeoX Code Studio ships runtime/neox-runtime.exe. When the user compiles a
 * .nxc program to .exe, the IDE appends the compiled bytecode payload and a
 * footer to a copy of this stub, so the output runs without Electron or Node.
 *
 * A C compiler is only needed when rebuilding the stub itself, not when using
 * NeoX Code Studio or its installer.
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const SOURCE = path.join(ROOT, 'runtime', 'neox-runtime.c');
const OUTPUT = path.join(ROOT, 'runtime', 'neox-runtime.exe');

function findCompiler() {
  const candidates = [];
  if (process.env.NEOX_GCC) candidates.push(process.env.NEOX_GCC);
  candidates.push('gcc');

  if (process.platform === 'win32') {
    const suffixes = [
      'msys64\\mingw64\\bin\\gcc.exe',
      'msys64\\ucrt64\\bin\\gcc.exe',
      'msys64\\clang64\\bin\\gcc.exe',
      'msys64\\mingw32\\bin\\gcc.exe',
      'mingw64\\bin\\gcc.exe',
      'MinGW\\bin\\gcc.exe',
      'TDM-GCC-64\\bin\\gcc.exe',
      'Program Files\\RedPanda-Cpp\\mingw64\\bin\\gcc.exe',
      'Strawberry\\c\\bin\\gcc.exe'
    ];
    for (const drive of ['C:', 'D:']) {
      for (const suffix of suffixes) candidates.push(drive + '\\' + suffix);
    }
  }

  for (const candidate of candidates) {
    if (candidate !== 'gcc' && !fs.existsSync(candidate)) continue;
    const probe = spawnSync(candidate, ['--version'], { encoding: 'utf8', windowsHide: true });
    if (probe.status === 0) return candidate;
  }
  return null;
}

function build() {
  if (process.platform !== 'win32') {
    console.error('The bundled native runtime is built for Windows only.');
    process.exit(1);
  }
  if (!fs.existsSync(SOURCE)) {
    console.error('Missing native runtime source: ' + SOURCE);
    process.exit(1);
  }
  const compiler = findCompiler();
  if (!compiler) {
    console.error(
      'No usable C compiler was found. Install MinGW-w64 (or set NEOX_GCC to gcc.exe) and run this script again.'
    );
    process.exit(1);
  }

  const args = [
    '-O2',
    '-std=c11',
    '-Wall',
    '-Wextra',
    '-static',
    '-static-libgcc',
    '-o',
    OUTPUT,
    SOURCE,
    '-lshell32'
  ];
  console.log('Building native runtime with: ' + compiler);
  const result = spawnSync(compiler, args, { cwd: ROOT, stdio: 'inherit', windowsHide: true });
  if (result.error) {
    console.error('Failed to start the compiler: ' + result.error.message);
    process.exit(1);
  }
  if (result.status !== 0) {
    console.error('Native runtime build failed with exit code ' + result.status + '.');
    process.exit(result.status || 1);
  }
  const stat = fs.statSync(OUTPUT);
  console.log('Native runtime built: ' + OUTPUT + ' (' + stat.size.toLocaleString('en-US') + ' bytes)');
}

build();
