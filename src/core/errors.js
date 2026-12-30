'use strict';

/**
 * Bilingual diagnostics for the NeoX Code toolchain.
 *
 * `NeoXError.message` is always English. The IDE, CLI and compiler can call
 * `translateError(error, lang)` to display the same diagnostic in Chinese or
 * English without duplicating codes in the renderer.
 */

const LIMIT_KIND = {
  instructions: { en: 'instruction count', zh: '指令数量' },
  strings: { en: 'string table size', zh: '字符串数量' },
  stringLength: { en: 'single string length', zh: '单个字符串长度' },
  stringBytes: { en: 'total string data size', zh: '字符串总大小' },
  source: { en: 'source size', zh: '源码大小' },
  functions: { en: 'function count', zh: '函数数量' }
};

function limitKind(params, lang) {
  const entry = LIMIT_KIND[params && params.kind];
  return entry ? entry[lang] || entry.en : (params && params.kind) || '';
}

const MESSAGES = {
  en: {
    E_DEF_MISSING: () => "A NeoX program must start with an array definition made of '&' rows (for example, &&&&&&&&).",
    E_DEF_CHAR: () => "'*' cannot define an array by itself. Start with a row of '&' for the width, then optionally add one row of '*' for the height (for example, 8 '&' followed by 8 '*').",
    E_DEF_MIXED: () => "An array definition row may contain only '&' or only '*'. Do not mix the two characters, put code on a definition line, or combine a '*' height row with multiple '&' rows.",
    E_DEF_WIDTH: (p) => `Every row of an array definition must have the same width (expected ${p.expected}, found ${p.actual}).`,
    E_DEF_AFTER_CODE: () => 'The array definition must be placed at the very top of the program, before any executable code.',
    E_DEF_LIMIT: (p) => `The array is too large: ${p.cells} cells requested, but the maximum is ${p.max} cells.`,
    E_COMMENT_UNTERMINATED: () => "Unterminated block comment: '/*' has no matching '*/'.",
    E_UNEXPECTED_CHAR: (p) => `Unexpected character '${p.char}'.`,
    E_UNEXPECTED_QUOTE: () => "Quotes are only allowed around file paths in file directives (!, ?, `, %f).",
    E_DIGIT: (p) => `Digits are not values in NeoX Code. Write + or - operations explicitly, or type a repeat such as +${p.digit} and press Tab in the editor.`,
    E_UNEXPECTED_CLOSER: (p) => `Unexpected '${p.char}' — there is no matching opening bracket here.`,
    E_LOOP_COND: () => "A loop must be written as [(condition) body]. After '[' a '(' is required.",
    E_COND_CLOSE: () => "Unclosed condition: '(' has no matching ')'.",
    E_LOOP_CLOSE: () => "Unclosed loop: '[' has no matching ']' (the pipe '|' must be the last item inside the condition parentheses).",
    E_IF_COND: () => "An if statement must be written as {(condition) body}. After '{' a '(' is required.",
    E_IF_BRACE: () => "Expected '{' to open the body of an if / else-if statement.",
    E_IF_CLOSE: () => "Unclosed if block: '{' has no matching '}'.",
    E_ELSE_BRACE: () => "After '$' write '(' for an else-if or '{' for an else.",
    E_ELSE_CLOSE: () => "Unclosed else block: '{' has no matching '}'.",
    E_ELSE_AFTER_ELSE: () => "A '$' branch cannot follow a final else branch.",
    E_FUNC_NAME: () => 'Invalid function name. Function names may contain only English letters and underscores ([A-Za-z_]+).',
    E_FUNC_BRACE: (p) => `Function '@${p.name}' must be followed by a '{ ... }' body.`,
    E_FUNC_CLOSE: (p) => `Unclosed body of function '@${p.name}': '{' has no matching '}'.`,
    E_FUNC_DUP: (p) => `Function '@${p.name}' is defined more than once.`,
    E_FUNC_NESTED: (p) => `Function '@${p.name}' cannot be defined inside another block. Define functions at the top level of the program.`,
    E_FUNC_UNKNOWN: (p) => `Unknown function '${p.name}'. Define it with @${p.name}{ ... } (a call can be written as @${p.name} or ${p.name}).`,
    E_UNEXPECTED_BAR: () => "'|' is only allowed as the last item inside a loop condition: [(condition|) body].",
    E_UNEXPECTED_DOLLAR: () => "'$' without a preceding if does not form a valid else branch.",
    E_UNKNOWN_PERCENT: (p) => `Unknown '%${p.mode}' directive. Use %p (PowerShell as administrator), %f (open file) or %u (open URL), each followed by a space.`,
    E_DIRECTIVE_SPACE: (p) => `The %${p.mode} directive requires a space before its argument.`,
    E_DIRECTIVE_ARG: (p) => `The '${p.op}' directive needs an argument on the same line.`,
    E_DIRECTIVE_QUOTE: (p) => `Unclosed or malformed quoted argument for the '${p.op}' directive.`,
    E_DIRECTIVE_TRAILING: (p) => `Unexpected characters after the closing quote of the '${p.op}' directive.`,
    E_URL_INVALID: (p) => `'${p.value}' is not a valid http(s) URL for %u.`,
    E_PROGRAM_LIMIT: (p) => `The program is too large: ${limitKind(p, 'en')} exceeded (${p.limit}).`,
    E_POINTER_BOUNDS: (p) => `Pointer moved outside the array to (${p.x}, ${p.y}); the valid range is x: 0..${p.width - 1}, y: 0..${p.height - 1}.`,
    E_INPUT_INVALID: (p) => `Invalid integer input '${p.value}'. Enter a decimal integer between -9223372036854775808 and 9223372036854775807.`,
    E_INPUT_RANGE: (p) => `Input '${p.value}' is outside the signed 64-bit range (-9223372036854775808 .. 9223372036854775807).`,
    E_OUTPUT_OPEN: (p) => `Cannot open the output file '${p.path}': ${p.detail}`,
    E_OUTPUT_WRITE: (p) => `Cannot write to the output file '${p.path}': ${p.detail}`,
    E_INPUT_OPEN: (p) => `Cannot read the input file '${p.path}': ${p.detail}`,
    E_FILE_DELETE: (p) => `Cannot delete '${p.path}': ${p.detail}`,
    E_FILE_OPEN_APP: (p) => `Cannot open '${p.path}': the file does not exist or is not a regular file.`,
    E_CALL_DEPTH: (p) => `Maximum call depth of ${p.max} exceeded (infinite recursion?).`,
    E_INTERNAL: (p) => `Internal runtime error: ${p.detail}`,
    E_BUILD_WRITE: (p) => `Cannot write the executable '${p.path}': ${p.detail}`,
    E_NATIVE_MISSING: (p) => `The native launcher '${p.path}' is missing. Reinstall NeoX Code Studio or run npm run build:runtime.`,
    E_STEP_LIMIT: (p) => `Execution paused after ${p.limit} internal instructions without reaching a visible operation. A loop that never performs a visible action can be cancelled with Stop.`,
    E_EXE_TOO_LARGE: (p) => `The generated executable would be too large (${p.size} bytes; the maximum is ${p.max} bytes).`,
    E_STUB_INVALID: () => 'The native launcher file is not a valid NeoX runtime stub.',
    E_NO_ACTIVE_SESSION: () => 'There is no active run or debug session.',
    E_NOT_WAITING_INPUT: () => 'The program is not waiting for input.',
    E_SESSION_BUSY: () => 'The program is already running.'
  },
  zh: {
    E_DEF_MISSING: () => 'NeoX 程序必须以由 & 组成的数组定义开头（例如 &&&&&&&&）。',
    E_DEF_CHAR: () => "'*' 不能单独定义数组。请先用一行 '&' 表示宽度，再可选地用一行 '*' 表示高度（例如 8 个 & 后接 8 个 *）。",
    E_DEF_MIXED: () => "数组定义的每一行只能全部是 '&' 或全部是 '*'。不要混用两种字符、不要在定义行写代码，也不要把 '*' 高度行与多行 '&' 矩阵写法混用。",
    E_DEF_WIDTH: (p) => `数组定义每一行的宽度必须相同（应为 ${p.expected}，实际为 ${p.actual}）。`,
    E_DEF_AFTER_CODE: () => '数组定义必须放在程序最上方、所有可执行代码之前。',
    E_DEF_LIMIT: (p) => `数组过大：请求 ${p.cells} 个单元，上限为 ${p.max} 个单元。`,
    E_COMMENT_UNTERMINATED: () => "块注释没有结束：'/*' 缺少匹配的 '*/'。",
    E_UNEXPECTED_CHAR: (p) => `无法识别的字符 '${p.char}'。`,
    E_UNEXPECTED_QUOTE: () => '引号只能用于文件指令（!、?、`、%f）中的文件路径。',
    E_DIGIT: (p) => `NeoX Code 中数字不是数值字面量。请写出 + 或 - 操作，或在编辑器中输入 +${p.digit} 后按 Tab 展开。`,
    E_UNEXPECTED_CLOSER: (p) => `多余的 '${p.char}'：此处没有与之匹配的左括号。`,
    E_LOOP_COND: () => "循环必须写成 [(条件) 循环体]；'[' 后面必须紧跟 '('。",
    E_COND_CLOSE: () => "条件没有结束：'(' 缺少匹配的 ')'。",
    E_LOOP_CLOSE: () => "循环没有结束：'[' 缺少匹配的 ']'（'|' 必须是条件圆括号内的最后一项）。",
    E_IF_COND: () => "判断必须写成 {(条件) 内容}；'{' 后面必须紧跟 '('。",
    E_IF_BRACE: () => "if / else-if 语句的条件后必须用 '{' 打开执行块。",
    E_IF_CLOSE: () => "if 块没有结束：'{' 缺少匹配的 '}'。",
    E_ELSE_BRACE: () => "'$' 后面必须用 '(' 写 else-if 条件，或用 '{' 写 else 内容。",
    E_ELSE_CLOSE: () => "else 块没有结束：'{' 缺少匹配的 '}'。",
    E_ELSE_AFTER_ELSE: () => "最后的 else 分支之后不能再出现 '$' 分支。",
    E_FUNC_NAME: () => '函数名不合法。函数名只能包含大小写英文字母和下划线（[A-Za-z_]+）。',
    E_FUNC_BRACE: (p) => `函数 '@${p.name}' 后面必须紧跟一个 '{ ... }' 函数体。`,
    E_FUNC_CLOSE: (p) => `函数 '@${p.name}' 的函数体没有结束：'{' 缺少匹配的 '}'。`,
    E_FUNC_DUP: (p) => `函数 '@${p.name}' 被重复定义。`,
    E_FUNC_NESTED: (p) => `函数 '@${p.name}' 不能定义在其他代码块内部，请把函数定义放到程序顶层。`,
    E_FUNC_UNKNOWN: (p) => `未知函数 '${p.name}'。请使用 @${p.name}{ ... } 定义它（调用可写作 @${p.name} 或 ${p.name}）。`,
    E_UNEXPECTED_BAR: () => "'|' 只能放在循环条件圆括号的最后一项：[(条件|) 循环体]。",
    E_UNEXPECTED_DOLLAR: () => "'$' 前面没有对应的 if，无法构成 else 分支。",
    E_UNKNOWN_PERCENT: (p) => `未知的 '%${p.mode}' 指令。可用：%p（以管理员身份运行 PowerShell）、%f（打开文件）、%u（打开 URL），且模式后必须加空格。`,
    E_DIRECTIVE_SPACE: (p) => `%${p.mode} 指令与其参数之间必须有一个空格。`,
    E_DIRECTIVE_ARG: (p) => `'${p.op}' 指令需要在同一行提供参数。`,
    E_DIRECTIVE_QUOTE: (p) => `'${p.op}' 指令的带引号参数没有正确闭合。`,
    E_DIRECTIVE_TRAILING: (p) => `'${p.op}' 指令的结束引号后出现了多余字符。`,
    E_URL_INVALID: (p) => `'${p.value}' 不是 %u 可用的 http(s) URL。`,
    E_PROGRAM_LIMIT: (p) => `程序过大：${limitKind(p, 'zh')}超出上限（${p.limit}）。`,
    E_POINTER_BOUNDS: (p) => `指针移出了数组范围，到达 (${p.x}, ${p.y})；合法范围是 x: 0..${p.width - 1}，y: 0..${p.height - 1}。`,
    E_INPUT_INVALID: (p) => `无法解析整数输入 '${p.value}'。请输入 -9223372036854775808 到 9223372036854775807 之间的十进制整数。`,
    E_INPUT_RANGE: (p) => `输入 '${p.value}' 超出了 64 位有符号整数范围（-9223372036854775808 .. 9223372036854775807）。`,
    E_OUTPUT_OPEN: (p) => `无法打开输出文件 '${p.path}'：${p.detail}`,
    E_OUTPUT_WRITE: (p) => `写入输出文件 '${p.path}' 失败：${p.detail}`,
    E_INPUT_OPEN: (p) => `无法读取输入文件 '${p.path}'：${p.detail}`,
    E_FILE_DELETE: (p) => `无法删除 '${p.path}'：${p.detail}`,
    E_FILE_OPEN_APP: (p) => `无法打开 '${p.path}'：文件不存在或不是普通文件。`,
    E_CALL_DEPTH: (p) => `函数调用层数超过上限 ${p.max}（可能是无限递归）。`,
    E_INTERNAL: (p) => `运行时内部错误：${p.detail}`,
    E_BUILD_WRITE: (p) => `无法写入可执行文件 '${p.path}'：${p.detail}`,
    E_NATIVE_MISSING: (p) => `缺少原生启动器 '${p.path}'。请重新安装 NeoX Code Studio，或运行 npm run build:runtime。`,
    E_STEP_LIMIT: (p) => `已执行 ${p.limit} 条内部指令，但仍未到达可视化操作，因此暂停。若这是不执行可见操作的死循环，请点击停止。`,
    E_EXE_TOO_LARGE: (p) => `生成的可执行文件过大（${p.size} 字节，上限为 ${p.max} 字节）。`,
    E_STUB_INVALID: () => '原生启动器文件不是有效的 NeoX 运行时存根。',
    E_NO_ACTIVE_SESSION: () => '当前没有正在运行或调试的程序。',
    E_NOT_WAITING_INPUT: () => '程序当前不在等待输入。',
    E_SESSION_BUSY: () => '程序已经在运行中。'
  }
};

class NeoXError extends Error {
  /**
   * @param {string} code
   * @param {{line?: number|null, column?: number|null, length?: number, params?: object, message?: string|null}} [info]
   */
  constructor(code, info = {}) {
    const { line = 1, column = 1, length = 1, params = {}, message = null } = info;
    super(message || translateError({ code, params }, 'en'));
    this.name = 'NeoXError';
    this.code = code;
    this.line = line;
    this.column = column;
    this.length = length;
    this.params = params;
  }
}

/**
 * Create a NeoXError with automatic English message generation.
 * Runtime errors pass line/column as null so the VM can attach the instruction line.
 */
function createError(code, line = 1, column = 1, params = {}, length = 1) {
  return new NeoXError(code, { line, column, length, params });
}

/**
 * Translate an error (NeoXError or duck-typed object with code/params) into the
 * requested UI language. Unknown error codes fall back to the original message.
 */
function translateError(err, lang = 'en') {
  if (!err) return '';
  const table = MESSAGES[lang] || MESSAGES.en;
  const template = table[err.code] || MESSAGES.en[err.code];
  if (template) {
    try {
      return template(err.params || {});
    } catch {
      return err.message || String(err);
    }
  }
  return err.message || String(err);
}

/** Convert any thrown value into a serializable diagnostic for IPC. */
function errorInfo(err, lang = 'en') {
  if (!err) return null;
  const isKnown = err instanceof NeoXError || (err.code && (MESSAGES.en[err.code] || MESSAGES.zh[err.code]));
  if (!isKnown) {
    return {
      code: 'E_INTERNAL',
      message: translateError({ code: 'E_INTERNAL', params: { detail: err.message || String(err) } }, lang),
      line: null,
      column: null
    };
  }
  return {
    code: err.code,
    message: translateError(err, lang),
    line: typeof err.line === 'number' ? err.line : null,
    column: typeof err.column === 'number' ? err.column : null
  };
}

/** Structured runtime messages used for file/system directives. */
const RUNTIME_LOGS = {
  output_file: {
    en: (p) => `Output will be written to ${p.path}`,
    zh: (p) => `输出将写入文件 ${p.path}`
  },
  input_file: {
    en: (p) => `Numeric input will be read from ${p.path}`,
    zh: (p) => `数字输入将从文件 ${p.path} 读取`
  },
  file_deleted: {
    en: (p) => `Deleted ${p.path}`,
    zh: (p) => `已删除文件 ${p.path}`
  },
  file_opened: {
    en: (p) => `Opened ${p.path} with the default application`,
    zh: (p) => `已用默认应用打开 ${p.path}`
  },
  url_opened: {
    en: (p) => `Opened ${p.url} in the default browser`,
    zh: (p) => `已在默认浏览器打开 ${p.url}`
  },
  admin_started: {
    en: () => 'Administrator PowerShell was launched. Confirm the UAC prompt in Windows.',
    zh: () => '已请求启动管理员 PowerShell，请在 Windows 的 UAC 提示中确认。'
  },
  admin_failed: {
    en: (p) => `Administrator PowerShell was not started: ${p.detail}`,
    zh: (p) => `未能启动管理员 PowerShell：${p.detail}`
  },
  open_failed: {
    en: (p) => `Could not open ${p.path}: ${p.detail}`,
    zh: (p) => `无法打开 ${p.path}：${p.detail}`
  },
  url_failed: {
    en: (p) => `Could not open ${p.url}: ${p.detail}`,
    zh: (p) => `无法打开 ${p.url}：${p.detail}`
  }
};

function runtimeLogMessage(code, lang = 'en', params = {}) {
  const entry = RUNTIME_LOGS[code];
  if (!entry) return params.message || code;
  const fn = entry[lang] || entry.en;
  try {
    return fn(params);
  } catch {
    return params.message || code;
  }
}

module.exports = {
  NeoXError,
  createError,
  translateError,
  errorInfo,
  runtimeLogMessage,
  MESSAGES,
  RUNTIME_LOGS
};
