'use strict';

/**
 * Worker-thread host for running and debugging NeoX programs.
 *
 * The interpreter, file directives and PowerShell/launcher helpers execute
 * here so a tight NeoX loop never blocks the Electron UI thread. The worker
 * yields to its message queue between short instruction slices, which is what
 * makes Stop, Pause, Step and interactive input responsive.
 */

const { parentPort } = require('worker_threads');
const { NeoXVM } = require('../core/vm');
const { NodeRuntimeEnv, normalizeInputValue } = require('../core/runtime-env');
const { translateError, runtimeLogMessage, errorInfo } = require('../core/errors');

const RUN_SLICE = 2500;

/** @type {object|null} */
let active = null;

function post(sess, message, transfer) {
  try {
    parentPort.postMessage({ ...message, sessionId: sess.id }, transfer || []);
  } catch (err) {
    // If the port is closed the main thread is already tearing us down.
    if (err && err.code !== 'ERR_CLOSED_MESSAGE_PORT') {
      // eslint-disable-next-line no-console
      console.error('NeoX worker postMessage failed:', err);
    }
  }
}

function flushOutput(sess) {
  if (!sess.pendingOutput) return;
  const text = sess.pendingOutput;
  sess.pendingOutput = '';
  post(sess, { type: 'output', text });
}

function localizedError(sess, err) {
  if (!err) return null;
  const isKnown = Boolean(err.code);
  if (!isKnown) return { code: 'E_INTERNAL', message: err.message || String(err), line: null, column: null };
  return {
    code: err.code,
    message: translateError(err, sess.lang),
    line: typeof err.line === 'number' ? err.line : null,
    column: typeof err.column === 'number' ? err.column : null
  };
}

function makeSnapshot(sess) {
  const vm = sess.vm;
  const cells = new BigInt64Array(vm.cells);
  const insn = vm.currentInsn();
  return {
    x: vm.x,
    y: vm.y,
    width: vm.width,
    height: vm.height,
    cells,
    pc: vm.pc,
    line: insn ? insn.line : null,
    steps: vm.steps,
    status: vm.status
  };
}

function postSnapshot(sess) {
  const snapshot = makeSnapshot(sess);
  post(sess, { type: 'snapshot', snapshot }, [snapshot.cells.buffer]);
}

function buildBreakpointSet(image, lines) {
  const firstByLine = new Map();
  for (let i = 0; i < image.insns.length; i++) {
    const line = image.insns[i].line;
    if (!firstByLine.has(line)) firstByLine.set(line, i);
  }
  const set = new Set();
  for (const line of lines || []) {
    const pc = firstByLine.get(Number(line));
    if (pc !== undefined) set.add(pc);
  }
  return set;
}

function finish(sess, status) {
  if (sess.finished) return;
  sess.finished = true;
  flushOutput(sess);
  try {
    sess.env.finish();
  } catch {
    // closing a redirected output file must not mask the final status
  }
  if (status === 'error' || status === 'done') {
    flushOutput(sess);
  }
  if (sess.mode === 'debug') {
    postSnapshot(sess);
  }
  let error = null;
  if (status === 'error') {
    error = localizedError(sess, sess.vm.error);
    if (!error) {
      error = { code: 'E_INTERNAL', message: 'Unknown runtime error', line: null, column: null };
    }
  }
  post(sess, {
    type: 'end',
    status,
    steps: sess.vm.steps,
    error,
    statusText: sess.vm.status
  });
  if (active === sess) active = null;
}

function onWaitingInput(sess) {
  flushOutput(sess);
  // In a debug session the paused-at-input state must still show the live
  // memory image; otherwise the visualizer would stay blank while the
  // program quietly waits for a value in the stdin bar.
  if (sess.mode === 'debug') postSnapshot(sess);
  if (sess.inputNotified) return;
  sess.inputNotified = true;
  const insn = sess.vm.currentInsn();
  post(sess, {
    type: 'awaiting-input',
    line: insn ? insn.line : null,
    x: sess.vm.x,
    y: sess.vm.y
  });
}

function scheduleRunSlice(sess) {
  if (sess.finished || active !== sess) return;
  if (sess.runScheduled) return;
  sess.runScheduled = true;
  setImmediate(() => {
    sess.runScheduled = false;
    runSlice(sess);
  });
}

function runSlice(sess) {
  if (sess.finished || active !== sess) return;
  if (sess.stopRequested) {
    finish(sess, 'stopped');
    return;
  }
  const vm = sess.vm;
  let executed = 0;
  while (executed < RUN_SLICE) {
    if (sess.stopRequested) {
      finish(sess, 'stopped');
      return;
    }
    if (vm.status === 'waiting_input') {
      onWaitingInput(sess);
      return;
    }
    if (vm.status === 'done') {
      finish(sess, 'done');
      return;
    }
    if (vm.status === 'error') {
      finish(sess, 'error');
      return;
    }
    if (vm.status === 'paused') vm.status = 'running';
    vm.executeInstruction();
    executed++;
  }
  flushOutput(sess);
  if (vm.status === 'waiting_input') {
    onWaitingInput(sess);
    return;
  }
  if (vm.status === 'done') {
    finish(sess, 'done');
    return;
  }
  if (vm.status === 'error') {
    finish(sess, 'error');
    return;
  }
  scheduleRunSlice(sess);
}

function pauseDebug(sess) {
  if (sess.finished) return;
  const vm = sess.vm;
  if (vm.status === 'running' || vm.status === 'ready') vm.status = 'paused';
  sess.debugState = 'paused';
  sess.lastPausedPc = vm.pc;
  sess.skipBreakpointPc = null;
  flushOutput(sess);
  postSnapshot(sess);
}

function scheduleDebugSlice(sess) {
  if (sess.finished || active !== sess) return;
  if (sess.debugScheduled) return;
  sess.debugScheduled = true;
  setImmediate(() => {
    sess.debugScheduled = false;
    debugSlice(sess);
  });
}

function finishDebugTerminal(sess, status) {
  // Post the final memory image before the end event so the visualizer can
  // still show the terminal state of a debug run.
  finish(sess, status);
}

function debugSlice(sess) {
  if (sess.finished || active !== sess) return;
  if (sess.stopRequested) {
    finish(sess, 'stopped');
    return;
  }
  const vm = sess.vm;
  if (sess.mode !== 'debug') return;
  let executed = 0;
  while (executed < RUN_SLICE) {
    if (sess.stopRequested) {
      finish(sess, 'stopped');
      return;
    }
    if (vm.status === 'waiting_input') {
      sess.debugState = 'waiting';
      onWaitingInput(sess);
      return;
    }
    if (vm.status === 'done') {
      finishDebugTerminal(sess, 'done');
      return;
    }
    if (vm.status === 'error') {
      finishDebugTerminal(sess, 'error');
      return;
    }
    if (sess.pauseRequested) {
      sess.pauseRequested = false;
      pauseDebug(sess);
      return;
    }
    if (sess.skipBreakpointPc !== null) {
      // Skip exactly the breakpoint we were parked on when Continue was hit.
      const skip = sess.skipBreakpointPc;
      sess.skipBreakpointPc = null;
      if (vm.pc !== skip && sess.bpSet.has(vm.pc)) {
        pauseDebug(sess);
        return;
      }
    } else if (sess.bpSet.has(vm.pc)) {
      pauseDebug(sess);
      return;
    }
    if (vm.status === 'paused' || vm.status === 'ready') vm.status = 'running';
    vm.executeInstruction();
    executed++;
  }
  flushOutput(sess);
  if (vm.status === 'waiting_input') {
    sess.debugState = 'waiting';
    onWaitingInput(sess);
    return;
  }
  if (vm.status === 'done') {
    finishDebugTerminal(sess, 'done');
    return;
  }
  if (vm.status === 'error') {
    finishDebugTerminal(sess, 'error');
    return;
  }
  scheduleDebugSlice(sess);
}

function startDebugStep(sess) {
  if (sess.finished || active !== sess) return;
  const vm = sess.vm;
  if (sess.stopRequested) {
    finish(sess, 'stopped');
    return;
  }
  if (vm.status === 'done') {
    finishDebugTerminal(sess, 'done');
    return;
  }
  if (vm.status === 'error') {
    finishDebugTerminal(sess, 'error');
    return;
  }
  if (vm.status === 'waiting_input') return;
  sess.debugState = 'stepping';
  sess.stepAfterInput = false;
  sess.skipBreakpointPc = null;
  vm.status = 'running';
  vm.executeInstruction();
  if (vm.status === 'waiting_input') {
    sess.debugState = 'waiting';
    sess.stepAfterInput = true;
    onWaitingInput(sess);
    return;
  }
  if (vm.status === 'done') {
    finishDebugTerminal(sess, 'done');
    return;
  }
  if (vm.status === 'error') {
    finishDebugTerminal(sess, 'error');
    return;
  }
  pauseDebug(sess);
}

function resumeDebug(sess) {
  if (sess.finished || active !== sess) return;
  const vm = sess.vm;
  if (vm.status === 'done') {
    finishDebugTerminal(sess, 'done');
    return;
  }
  if (vm.status === 'error') {
    finishDebugTerminal(sess, 'error');
    return;
  }
  if (vm.status === 'waiting_input') return; // input required before continuing
  sess.debugState = 'running';
  sess.stepAfterInput = false;
  sess.pauseRequested = false;
  sess.skipBreakpointPc = sess.lastPausedPc;
  if (vm.status === 'paused') vm.status = 'running';
  post(sess, { type: 'resumed' });
  scheduleDebugSlice(sess);
}

function handleInput(sess, msg) {
  if (sess.finished) return;
  const vm = sess.vm;
  if (vm.status !== 'waiting_input') {
    post(sess, {
      type: 'input-error',
      error: { code: 'E_NOT_WAITING_INPUT', message: translateError({ code: 'E_NOT_WAITING_INPUT', params: {} }, sess.lang), line: null, column: null }
    });
    return;
  }
  let normalized;
  try {
    normalized = normalizeInputValue(msg.input);
    if (!normalized) throw new Error('missing input value');
  } catch (err) {
    post(sess, { type: 'input-error', error: errorInfo(err, sess.lang) });
    return;
  }
  sess.inputNotified = false;
  vm.pendingInput = normalized;
  vm.status = 'running';
  post(sess, { type: 'input-accepted' });

  if (sess.mode === 'run') {
    scheduleRunSlice(sess);
    return;
  }

  if (sess.stepAfterInput) {
    // Finish the single ':' instruction that was requested by Step, then park.
    sess.stepAfterInput = false;
    vm.executeInstruction();
    if (vm.status === 'waiting_input') {
      sess.debugState = 'waiting';
      sess.stepAfterInput = true;
      onWaitingInput(sess);
    } else if (vm.status === 'done') {
      finishDebugTerminal(sess, 'done');
    } else if (vm.status === 'error') {
      finishDebugTerminal(sess, 'error');
    } else {
      pauseDebug(sess);
    }
  } else {
    sess.debugState = 'running';
    sess.skipBreakpointPc = vm.pc;
    // A Pause that was requested while input was pending takes effect before
    // the ':' instruction actually consumes the value.
    if (sess.pauseRequested) {
      sess.pauseRequested = false;
      sess.debugState = 'paused';
      sess.lastPausedPc = vm.pc;
      vm.status = 'paused';
      flushOutput(sess);
      postSnapshot(sess);
      return;
    }
    scheduleDebugSlice(sess);
  }
}

function createSession(cfg) {
  const lang = cfg.lang === 'zh' || cfg.lang === 'zh-CN' ? 'zh' : 'en';
  const image = cfg.image;
  const sess = {
    id: cfg.sessionId,
    mode: cfg.mode === 'debug' ? 'debug' : 'run',
    lang,
    baseDir: cfg.baseDir,
    image,
    pendingOutput: '',
    finished: false,
    stopRequested: false,
    inputNotified: false,
    runScheduled: false,
    debugScheduled: false,
    debugState: 'paused',
    pauseRequested: false,
    stepAfterInput: false,
    skipBreakpointPc: null,
    lastPausedPc: null,
    bpSet: new Set()
  };

  sess.bpSet = buildBreakpointSet(image, cfg.breakpoints);

  const env = new NodeRuntimeEnv({
    baseDir: cfg.baseDir,
    lang,
    output: (text) => {
      sess.pendingOutput += text;
    },
    log: (level, code, params) => {
      flushOutput(sess);
      post(sess, {
        type: 'log',
        level,
        code,
        message: runtimeLogMessage(code, lang, params || {}),
        params: params || {}
      });
    },
    // Returning undefined makes the VM enter waiting_input so the renderer
    // can show an inline input prompt.
    inputProvider: () => undefined
  });
  sess.env = env;
  sess.vm = new NeoXVM(image, env);

  post(sess, {
    type: 'started',
    mode: sess.mode,
    width: image.width,
    height: image.height,
    lineCount: image.lineCount || 1,
    insnCount: image.insns.length
  });

  if (sess.mode === 'debug') {
    sess.vm.status = 'paused';
    sess.debugState = 'paused';
    sess.lastPausedPc = sess.vm.pc;
    postSnapshot(sess);
  }
  return sess;
}

parentPort.on('message', (msg) => {
  if (!msg || typeof msg !== 'object') return;

  if (msg.type === 'start') {
    if (active) {
      // The main thread is expected to terminate the previous worker first.
      active.finished = true;
      active = null;
    }
    const created = createSession(msg);
    active = created;
    // Start the first slice only after `active` has been assigned: the
    // scheduler and every slice guard against a stale session still running.
    if (created.mode === 'run') scheduleRunSlice(created);
    return;
  }

  const sess = active;
  if (!sess || sess.finished) {
    if (msg.type === 'input') {
      post(
        { id: msg.sessionId || 0 },
        { type: 'input-error', error: { code: 'E_NOT_WAITING_INPUT', message: 'There is no active program waiting for input.', line: null, column: null } }
      );
    }
    return;
  }

  switch (msg.type) {
    case 'input':
      handleInput(sess, msg);
      break;

    case 'stop':
      sess.stopRequested = true;
      // In waiting_input no slice is scheduled; finish immediately. A debug
      // session parked at a breakpoint/entry also has no slice in flight, so
      // schedule one to let debugSlice observe stopRequested and finish.
      if (sess.vm.status === 'waiting_input') {
        finish(sess, 'stopped');
      } else if (sess.mode === 'debug') {
        scheduleDebugSlice(sess);
      }
      break;

    case 'pause':
      if (sess.mode === 'debug') {
        sess.pauseRequested = true;
        if (sess.debugState === 'paused') {
          sess.pauseRequested = false;
        }
      }
      break;

    case 'resume':
      if (sess.mode === 'debug') resumeDebug(sess);
      break;

    case 'step':
      if (sess.mode === 'debug' && sess.debugState === 'paused') startDebugStep(sess);
      break;

    case 'breakpoints':
      if (sess.mode === 'debug') sess.bpSet = buildBreakpointSet(sess.image, msg.lines || []);
      break;

    default:
      break;
  }
});
