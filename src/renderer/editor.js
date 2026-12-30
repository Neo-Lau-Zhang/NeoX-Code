import { EditorState, StateEffect, StateField, Compartment, Prec, RangeSet } from '@codemirror/state';
import {
  EditorView,
  keymap,
  lineNumbers,
  highlightActiveLineGutter,
  highlightSpecialChars,
  highlightActiveLine,
  drawSelection,
  dropCursor,
  rectangularSelection,
  crosshairCursor,
  gutter,
  Decoration,
  GutterMarker
} from '@codemirror/view';
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentMore,
  indentLess
} from '@codemirror/commands';
import {
  StreamLanguage,
  HighlightStyle,
  syntaxHighlighting,
  bracketMatching,
  indentOnInput,
  indentUnit
} from '@codemirror/language';
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { searchKeymap, highlightSelectionMatches } from '@codemirror/search';
import { tags } from '@lezer/highlight';

const MAX_REPEAT = 1000000;

/* ------------------------------------------------------------------ */
/* NeoX Code stream language                                           */
/* ------------------------------------------------------------------ */

const neoxStream = StreamLanguage.define({
  startState() {
    return { inBlockComment: false };
  },
  token(stream, state) {
    if (state.inBlockComment) {
      if (stream.skipTo('*/')) {
        stream.match('*/');
        state.inBlockComment = false;
      } else {
        stream.skipToEnd();
      }
      return 'comment';
    }
    if (stream.eatSpace()) return null;

    // Line comments.
    if (stream.peek() === '#') {
      stream.skipToEnd();
      return 'comment';
    }
    if (stream.match('//')) {
      stream.skipToEnd();
      return 'comment';
    }
    if (stream.match('/*')) {
      state.inBlockComment = true;
      return 'comment';
    }

    // File directives: !output  ?input  `delete  %p / %f / %u
    if (stream.peek() === '!' || stream.peek() === '`') {
      stream.next();
      stream.skipToEnd();
      return 'meta';
    }
    if (stream.peek() === '%') {
      stream.next();
      if (stream.match(/^[pfu]/)) stream.skipToEnd();
      return 'meta';
    }

    // Function definition / call.
    if (stream.peek() === '@') {
      stream.next();
      if (stream.match(/^[A-Za-z_][A-Za-z0-9_]*/)) return 'variableName';
      return 'keyword';
    }

    // Array definition characters.
    if (stream.match(/^[&*]+/)) return 'atom';

    // Run-length source chars: + and -.
    if (stream.match(/^[+\-]+/)) return 'operator';

    // Pointer motion.
    if (stream.match(/^[<>^\\]+/)) return 'tagName';

    // Input / output.
    if (stream.match(/^[:;~]+/)) return 'string';

    // Brackets, loop condition separator and else marker.
    if (stream.match(/^[\[\]\(\)\{\}\|\$]/)) return 'keyword';

    // Repeat counts (normally consumed by the Tab shortcut).
    if (stream.match(/^\d+/)) return 'number';

    if (stream.peek() === '.') {
      stream.next();
      return 'punctuation';
    }

    stream.next();
    return null;
  }
});

const neoxHighlight = HighlightStyle.define([
  { tag: tags.comment, color: '#64748b', fontStyle: 'italic' },
  { tag: tags.atom, color: '#fbbf24', fontWeight: '600' },
  { tag: tags.operator, color: '#fb7185', fontWeight: '600' },
  { tag: tags.tagName, color: '#f472b6', fontWeight: '600' },
  { tag: tags.string, color: '#5eead4' },
  { tag: tags.keyword, color: '#c4b5fd', fontWeight: '500' },
  { tag: tags.variableName, color: '#7dd3fc' },
  { tag: tags.number, color: '#fdba74' },
  { tag: tags.meta, color: '#facc15' },
  { tag: tags.punctuation, color: '#94a3b8', fontWeight: '700' }
]);

/* ------------------------------------------------------------------ */
/* Custom state: breakpoints, debug line, error line                   */
/* ------------------------------------------------------------------ */

export const setBreakpointsEffect = StateEffect.define();
export const setDebugLineEffect = StateEffect.define();
export const setErrorLineEffect = StateEffect.define();

export const breakpointField = StateField.define({
  create() {
    return new Set();
  },
  update(value, tr) {
    // Editing the document invalidates line-addressed breakpoints.
    if (tr.docChanged) value = new Set();
    for (const effect of tr.effects) {
      if (effect.is(setBreakpointsEffect)) value = new Set(effect.value);
    }
    return value;
  }
});

function makeLineField(effectType, className) {
  return StateField.define({
    create() {
      return RangeSet.empty;
    },
    update(decorations, tr) {
      let next = decorations.map(tr.changes);
      for (const effect of tr.effects) {
        if (!effect.is(effectType)) continue;
        const lineNo = effect.value;
        if (!lineNo) {
          next = RangeSet.empty;
        } else {
          const total = tr.state.doc.lines;
          const target = Math.max(1, Math.min(total, lineNo));
          const line = tr.state.doc.line(target);
          next = RangeSet.of([Decoration.line({ class: className }).range(line.from)], true);
        }
      }
      return next;
    },
    provide(field) {
      return EditorView.decorations.from(field);
    }
  });
}

export const debugLineField = makeLineField(setDebugLineEffect, 'cm-debug-line');
export const errorLineField = makeLineField(setErrorLineEffect, 'cm-error-line');

/* ------------------------------------------------------------------ */
/* Breakpoint gutter                                                   */
/* ------------------------------------------------------------------ */

function toggleBreakpoint(view, lineNumber, callbacks) {
  const current = view.state.field(breakpointField, false) || new Set();
  const next = new Set(current);
  if (next.has(lineNumber)) next.delete(lineNumber);
  else next.add(lineNumber);
  view.dispatch({ effects: setBreakpointsEffect.of(next) });
  if (callbacks.onBreakpointsChanged) {
    callbacks.onBreakpointsChanged([...next].sort((a, b) => a - b), view.state);
  }
}

class BreakpointMarker extends GutterMarker {
  constructor(active) {
    super();
    this.active = active;
  }

  eq(other) {
    return other instanceof BreakpointMarker && other.active === this.active;
  }

  toDOM() {
    const dot = document.createElement('span');
    dot.className = 'cm-bp-dot' + (this.active ? ' active' : '');
    dot.title = 'Breakpoint';
    return dot;
  }
}

const emptyBreakpointMarker = new BreakpointMarker(false);
const activeBreakpointMarker = new BreakpointMarker(true);

function breakpointGutter(callbacks) {
  return gutter({
    class: 'cm-bp-gutter',
    lineMarkerChange(update) {
      return update.transactions.some((tr) =>
        tr.effects.some((effect) => effect.is(setBreakpointsEffect))
      );
    },
    lineMarker(view, line) {
      const lineNumber = view.state.doc.lineAt(line.from).number;
      const set = view.state.field(breakpointField, false);
      return set && set.has(lineNumber) ? activeBreakpointMarker : emptyBreakpointMarker;
    },
    domEventHandlers: {
      mousedown(view, line, event) {
        if (event.button !== 0) return false;
        const lineNumber = view.state.doc.lineAt(line.from).number;
        toggleBreakpoint(view, lineNumber, callbacks);
        return true;
      }
    }
  });
}

/* ------------------------------------------------------------------ */
/* Theme                                                               */
/* ------------------------------------------------------------------ */

const neoxTheme = EditorView.theme(
  {
    '&': {
      color: '#dbeafe',
      backgroundColor: 'transparent',
      height: '100%',
      fontSize: 'var(--editor-font-size, 15px)'
    },
    '.cm-scroller': {
      fontFamily: 'var(--font-mono)',
      lineHeight: '1.72',
      overflow: 'auto'
    },
    '.cm-content': {
      caretColor: '#67e8f9',
      padding: '14px 0 34px'
    },
    '.cm-line': {
      padding: '0 20px 0 10px'
    },
    '.cm-gutters': {
      backgroundColor: 'transparent',
      border: 'none',
      color: '#3f5672',
      paddingLeft: '8px'
    },
    '.cm-lineNumbers .cm-gutterElement': {
      padding: '0 10px 0 4px',
      minWidth: '36px',
      fontSize: '12px'
    },
    '.cm-activeLineGutter': {
      backgroundColor: 'transparent',
      color: '#7dd3fc'
    },
    '.cm-activeLine': {
      backgroundColor: 'rgba(56, 189, 248, 0.045)'
    },
    '.cm-cursor, .cm-dropCursor': {
      borderLeftColor: '#67e8f9',
      borderLeftWidth: '2px'
    },
    '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
      backgroundColor: 'rgba(56, 189, 248, 0.22)'
    },
    '&.cm-focused': {
      outline: 'none'
    },
    '.cm-matchingBracket': {
      backgroundColor: 'rgba(45, 212, 191, 0.18)',
      outline: '1px solid rgba(45, 212, 191, 0.45)'
    },
    '.cm-nonmatchingBracket': {
      backgroundColor: 'rgba(251, 113, 133, 0.18)'
    },
    '.cm-bp-gutter': {
      width: '18px',
      cursor: 'pointer',
      paddingLeft: '8px',
      color: '#fb7185'
    },
    '.cm-bp-dot': {
      display: 'block',
      width: '5px',
      height: '5px',
      borderRadius: '50%',
      margin: '9px auto 0',
      backgroundColor: 'rgba(148, 163, 184, 0.13)',
      transition: 'background-color 120ms ease, transform 120ms ease'
    },
    '.cm-bp-gutter:hover .cm-bp-dot': {
      backgroundColor: 'rgba(251, 113, 133, 0.45)'
    },
    '.cm-bp-dot.active': {
      backgroundColor: '#fb7185',
      boxShadow: '0 0 9px rgba(251, 113, 133, 0.8)',
      transform: 'scale(1.25)'
    },
    '.cm-debug-line': {
      backgroundColor: 'rgba(56, 189, 248, 0.13)',
      boxShadow: 'inset 3px 0 0 #38bdf8'
    },
    '.cm-error-line': {
      backgroundColor: 'rgba(251, 113, 133, 0.1)',
      boxShadow: 'inset 3px 0 0 #fb7185'
    },
    '.cm-selectionMatch': {
      backgroundColor: 'rgba(139, 92, 246, 0.22)'
    },
    '.cm-searchMatch': {
      backgroundColor: 'rgba(251, 191, 36, 0.25)'
    },
    '.cm-panels': {
      backgroundColor: '#0d1b2e',
      color: '#dbeafe',
      borderColor: '#1b2c44'
    },
    '.cm-panels input, .cm-panels button': {
      fontFamily: 'inherit'
    },
    '.cm-textfield': {
      backgroundColor: '#0a1525',
      border: '1px solid #263b56',
      borderRadius: '6px',
      color: '#e2e8f0'
    }
  },
  { dark: true }
);

/* ------------------------------------------------------------------ */
/* Compartments & states                                               */
/* ------------------------------------------------------------------ */

export const indentCompartment = new Compartment();
export const wrapCompartment = new Compartment();

function settingsEffects(settings) {
  const indentSize = Math.max(1, Math.min(8, settings.indentSize || 4));
  return [
    indentCompartment.reconfigure(indentUnit.of(' '.repeat(indentSize))),
    wrapCompartment.reconfigure(settings.wordWrap === false ? [] : EditorView.lineWrapping)
  ];
}

export function applySettingsToState(state, settings) {
  return state.update({ effects: settingsEffects(settings) }).state;
}

export function getCursorInfo(state) {
  const range = state.selection.main;
  const line = state.doc.lineAt(range.head);
  return {
    line: line.number,
    column: range.head - line.from + 1,
    lines: state.doc.lines
  };
}

export function getBreakpoints(state) {
  return [...(state.field(breakpointField, false) || new Set())].sort((a, b) => a - b);
}

function handleTab(view, callbacks) {
  const state = view.state;
  const selection = state.selection.main;
  if (state.selection.ranges.length > 1 || !selection.empty) {
    indentMore(view);
    return true;
  }

  const pos = selection.head;
  const line = state.doc.lineAt(pos);
  const before = line.text.slice(0, pos - line.from);
  const match = /([&*+\-^\\:;~])(\d+)$/.exec(before);
  if (match) {
    const char = match[1];
    const digits = match[2];
    const count = Number(digits);
    const settings = callbacks.getSettings ? callbacks.getSettings() : { indentSize: 4 };
    if (!Number.isSafeInteger(count) || count > MAX_REPEAT) {
      if (callbacks.onRepeatLimit) callbacks.onRepeatLimit(char, digits);
      return true;
    }
    const repeatFrom = pos - match[0].length;
    view.dispatch({
      changes: { from: repeatFrom, to: pos, insert: char.repeat(count) },
      selection: { anchor: repeatFrom + count },
      userEvent: 'input'
    });
    return true;
  }

  const indentSize = Math.max(1, Math.min(8, (callbacks.getSettings && callbacks.getSettings().indentSize) || 4));
  view.dispatch({
    changes: { from: pos, to: pos, insert: ' '.repeat(indentSize) },
    selection: { anchor: pos + indentSize },
    userEvent: 'input'
  });
  return true;
}

function handleEnter(view, callbacks) {
  const state = view.state;
  const selection = state.selection.main;
  if (!selection.empty) return false;

  const pos = selection.head;
  const line = state.doc.lineAt(pos);
  const before = line.text.slice(0, pos - line.from);
  const after = line.text.slice(pos - line.from);
  const indent = /^[ \t]*/.exec(before)[0];
  const trimmed = before.replace(/[ \t]+$/, '');
  const opensBlock = /[\[({]$/.test(trimmed);
  const indentSize = Math.max(1, Math.min(8, (callbacks.getSettings && callbacks.getSettings().indentSize) || 4));
  const extra = opensBlock ? ' '.repeat(indentSize) : '';
  const startsWithCloser = /^[ \t]*[\]\)}]/.test(after);

  if (opensBlock && startsWithCloser) {
    const insert = '\n' + indent + extra + '\n' + indent;
    const cursor = pos + 1 + indent.length + extra.length;
    view.dispatch({
      changes: { from: pos, to: pos, insert },
      selection: { anchor: cursor },
      userEvent: 'input'
    });
  } else {
    const insert = '\n' + indent + extra;
    view.dispatch({
      changes: { from: pos, to: pos, insert },
      selection: { anchor: pos + insert.length },
      userEvent: 'input'
    });
  }
  return true;
}

export function createNeoxState(content, settings, callbacks) {
  const indentSize = Math.max(1, Math.min(8, settings.indentSize || 4));
  const wordWrap = settings.wordWrap !== false;

  return EditorState.create({
    doc: content,
    extensions: [
      breakpointField,
      debugLineField,
      errorLineField,
      breakpointGutter(callbacks),
      lineNumbers(),
      highlightSpecialChars(),
      highlightActiveLineGutter(),
      highlightActiveLine(),
      history(),
      drawSelection(),
      dropCursor({ color: '#38bdf8', width: 2 }),
      EditorState.allowMultipleSelections.of(true),
      indentOnInput(),
      bracketMatching({ brackets: '()[]{}', afterCursor: false }),
      closeBrackets(),
      neoxStream,
      syntaxHighlighting(neoxHighlight),
      highlightSelectionMatches(),
      rectangularSelection(),
      crosshairCursor(),
      indentCompartment.of(indentUnit.of(' '.repeat(indentSize))),
      wrapCompartment.of(wordWrap ? EditorView.lineWrapping : []),
      neoxTheme,
      EditorView.contentAttributes.of({
        spellcheck: 'false',
        autocapitalize: 'off',
        autocorrect: 'off',
        'aria-label': 'NeoX Code editor'
      }),
      EditorView.updateListener.of((update) => {
        if (update.docChanged && callbacks.onDocChanged) {
          callbacks.onDocChanged(update.state.doc.toString(), update.state);
        }
        if ((update.docChanged || update.selectionSet) && callbacks.onCursorUpdate) {
          callbacks.onCursorUpdate(getCursorInfo(update.state), update.state);
        }
        if (callbacks.onViewStateSync) callbacks.onViewStateSync(update.state);
      }),
      Prec.highest(
        keymap.of([
          { key: 'Tab', run: (view) => handleTab(view, callbacks), shift: indentLess },
          { key: 'Shift-Tab', run: indentLess },
          { key: 'Enter', run: (view) => handleEnter(view, callbacks) }
        ])
      ),
      keymap.of([...closeBracketsKeymap, ...searchKeymap, ...historyKeymap, ...defaultKeymap])
    ]
  });
}

export function createNeoxEditor(parent, initialSettings, callbacks) {
  const state = createNeoxState('', initialSettings, callbacks);
  return new EditorView({ parent, state });
}

export const EDITOR_MAX_REPEAT = MAX_REPEAT;
