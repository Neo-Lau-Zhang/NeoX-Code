/*
 * NeoX Code native runtime (Windows).
 *
 * The compiled executable is this stub with a NeoX bytecode payload and a
 * 32-byte footer appended. See src/core/executable.js for the format.
 *
 * Build (MinGW-w64 gcc):
 *   gcc -O2 -std=c11 -Wall -Wextra -static -static-libgcc \
 *       -o runtime/neox-runtime.exe runtime/neox-runtime.c -lshell32
 */

#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <shellapi.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdarg.h>
#include <ctype.h>
#include <inttypes.h>
#include <io.h>

typedef int64_t i64;
typedef uint64_t u64;
typedef uint32_t u32;
typedef int32_t i32;
typedef uint8_t u8;

enum {
  OP_ADD = 0,
  OP_MOVE = 1,
  OP_OUT_INT = 2,
  OP_OUT_CHAR = 3,
  OP_IN_INT = 4,
  OP_JMP = 5,
  OP_JZ = 6,
  OP_JNZ = 7,
  OP_COND_JZ = 8,
  OP_COND_JNZ = 9,
  OP_CALL = 10,
  OP_RET = 11,
  OP_HALT = 12,
  OP_TXN_BEGIN = 13,
  OP_TXN_ROLLBACK = 14,
  OP_SET_OUTPUT = 15,
  OP_SET_INPUT = 16,
  OP_DELETE_FILE = 17,
  OP_OPEN_FILE = 18,
  OP_OPEN_URL = 19,
  OP_RUN_ADMIN = 20,
  OP_RESET_PTR = 21,
  OP_COUNT = 22
};

#define MAX_CELLS 1000000u
#define MAX_INSNS 2000000u
#define MAX_STRINGS 100000u
#define MAX_CALL_DEPTH 10000u
#define MAX_PAYLOAD_BYTES (512u * 1024u * 1024u)
#define MAX_INPUT_FILE_BYTES (64u * 1024u * 1024u)
#define FOOTER_END_MAGIC 0x4E45584Eu

typedef struct {
  u32 op;
  i32 a;
  u32 b;
  u32 line;
} Insn;

typedef struct {
  size_t idx;
  i64 old_value;
} Undo;

typedef enum {
  ST_RUNNING = 0,
  ST_DONE = 1,
  ST_ERROR = 2
} Status;

typedef struct {
  u32 width;
  u32 height;
  size_t ncells;
  i64 *cells;

  Insn *insns;
  u32 insn_count;

  char **strings;
  u32 string_count;

  u32 pc;
  u32 x;
  u32 y;
  int cond;
  Status status;
  char error[768];
  u32 error_line;

  size_t *call_stack;
  size_t call_count;
  size_t call_cap;

  size_t *txn_marks;
  size_t txn_count;
  size_t txn_cap;

  Undo *undo;
  size_t undo_count;
  size_t undo_cap;

  FILE *out_fp;

  char *in_buf;
  size_t in_len;
  size_t in_pos;
  int has_in_buf;
  int in_from_file;
} Runtime;

/* ------------------------------------------------------------------------- */
/* Allocation helpers                                                        */
/* ------------------------------------------------------------------------- */

static void out_of_memory(void) {
  fputs("NeoX runtime: out of memory\n", stderr);
  exit(1);
}

static void *xmalloc(size_t n) {
  void *p = malloc(n ? n : 1);
  if (!p) out_of_memory();
  return p;
}

static void *xcalloc(size_t n, size_t size) {
  void *p = calloc(n ? n : 1, size ? size : 1);
  if (!p) out_of_memory();
  return p;
}

static void *xrealloc(void *p, size_t n) {
  void *q = realloc(p, n ? n : 1);
  if (!q) out_of_memory();
  return q;
}

static u32 rd_u32(const u8 *p) {
  return (u32)p[0] | ((u32)p[1] << 8) | ((u32)p[2] << 16) | ((u32)p[3] << 24);
}

static i32 rd_i32(const u8 *p) {
  return (i32)rd_u32(p);
}

static u32 fnv1a32(const u8 *data, size_t len) {
  u32 hash = 0x811c9dc5u;
  for (size_t i = 0; i < len; i++) {
    hash ^= data[i];
    hash *= 0x01000193u;
  }
  return hash;
}

/* ------------------------------------------------------------------------- */
/* Errors                                                                    */
/* ------------------------------------------------------------------------- */

static void rt_error(Runtime *rt, u32 line, const char *fmt, ...) {
  if (rt->status == ST_ERROR) return;
  va_list ap;
  va_start(ap, fmt);
  vsnprintf(rt->error, sizeof(rt->error), fmt, ap);
  va_end(ap);
  rt->error_line = line;
  rt->status = ST_ERROR;
}

static void die(const char *message) {
  fprintf(stderr, "NeoX runtime error: %s\n", message);
  exit(1);
}

/* ------------------------------------------------------------------------- */
/* File and encoding helpers                                                 */
/* ------------------------------------------------------------------------- */

static wchar_t *get_exe_path(void) {
  DWORD cap = 512;
  for (;;) {
    wchar_t *buf = (wchar_t *)xmalloc((size_t)cap * sizeof(wchar_t));
    DWORD n = GetModuleFileNameW(NULL, buf, cap);
    if (n == 0) die("cannot determine the executable path");
    if (n < cap - 1) return buf;
    free(buf);
    if (cap > 65536) die("the executable path is too long");
    cap *= 2;
  }
}

/*
 * Read a whole file into memory. Returns NULL on failure. The returned buffer
 * is always at least one byte larger than *out_size and NUL-terminated.
 */
static u8 *read_file_bytes(const wchar_t *path, size_t *out_size, size_t max_size) {
  *out_size = 0;
  HANDLE h = CreateFileW(path, GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
                         NULL, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, NULL);
  if (h == INVALID_HANDLE_VALUE) return NULL;
  LARGE_INTEGER size;
  if (!GetFileSizeEx(h, &size) || size.QuadPart < 0 || (u64)size.QuadPart > (u64)max_size) {
    CloseHandle(h);
    return NULL;
  }
  size_t n = (size_t)size.QuadPart;
  u8 *buf = (u8 *)xmalloc(n + 1);
  size_t got = 0;
  while (got < n) {
    DWORD chunk = (DWORD)((n - got) > 0x40000000u ? 0x40000000u : (n - got));
    DWORD read_now = 0;
    if (!ReadFile(h, buf + got, chunk, &read_now, NULL)) {
      CloseHandle(h);
      free(buf);
      return NULL;
    }
    if (read_now == 0) break;
    got += read_now;
  }
  CloseHandle(h);
  if (got != n) {
    free(buf);
    return NULL;
  }
  buf[n] = 0;
  *out_size = n;
  return buf;
}

static wchar_t *utf8_to_wide(const char *s) {
  if (!s) return NULL;
  int n = MultiByteToWideChar(CP_UTF8, 0, s, -1, NULL, 0);
  if (n <= 0) return NULL;
  wchar_t *w = (wchar_t *)xmalloc((size_t)n * sizeof(wchar_t));
  if (MultiByteToWideChar(CP_UTF8, 0, s, -1, w, n) <= 0) {
    free(w);
    return NULL;
  }
  return w;
}

/* ------------------------------------------------------------------------- */
/* Payload loading                                                           */
/* ------------------------------------------------------------------------- */

static int parse_image(u8 *file, size_t file_size, Runtime *rt, char *err, size_t errcap) {
  memset(rt, 0, sizeof(*rt));
  if (file_size < 32 + 24) {
    snprintf(err, errcap, "embedded program is missing or damaged");
    return 0;
  }
  const u8 *footer = file + file_size - 32;
  if (memcmp(footer, "NXCEXEC!", 8) != 0) {
    snprintf(err, errcap, "embedded program is missing or damaged (footer magic not found)");
    return 0;
  }
  u32 version = rd_u32(footer + 8);
  u32 payload_offset = rd_u32(footer + 12);
  u32 payload_len = rd_u32(footer + 16);
  u32 checksum = rd_u32(footer + 20);
  u32 end_magic = rd_u32(footer + 28);
  if (version != 1 || end_magic != FOOTER_END_MAGIC) {
    snprintf(err, errcap, "unsupported executable format version");
    return 0;
  }
  if (payload_len > MAX_PAYLOAD_BYTES ||
      (u64)payload_offset + (u64)payload_len + 32u != (u64)file_size) {
    snprintf(err, errcap, "embedded program bounds are inconsistent");
    return 0;
  }
  const u8 *payload = file + payload_offset;
  if (fnv1a32(payload, payload_len) != checksum) {
    snprintf(err, errcap, "embedded program checksum mismatch");
    return 0;
  }
  if (payload_len < 24 || rd_u32(payload) != 1) {
    snprintf(err, errcap, "unsupported embedded program version");
    return 0;
  }
  u32 width = rd_u32(payload + 4);
  u32 height = rd_u32(payload + 8);
  u32 insn_count = rd_u32(payload + 12);
  u32 string_count = rd_u32(payload + 16);
  if (width < 1 || height < 1 || (u64)width * (u64)height > MAX_CELLS) {
    snprintf(err, errcap, "embedded program has invalid array dimensions");
    return 0;
  }
  if (insn_count < 1 || insn_count > MAX_INSNS || string_count > MAX_STRINGS) {
    snprintf(err, errcap, "embedded program has invalid table sizes");
    return 0;
  }

  size_t pos = 24;
  char **strings = (char **)xcalloc(string_count, sizeof(char *));
  for (u32 i = 0; i < string_count; i++) {
    if (pos + 4 > payload_len) {
      snprintf(err, errcap, "embedded string table is truncated");
      goto fail_strings;
    }
    u32 slen = rd_u32(payload + pos);
    pos += 4;
    if ((u64)pos + (u64)slen > (u64)payload_len) {
      snprintf(err, errcap, "embedded string data is truncated");
      goto fail_strings;
    }
    strings[i] = (char *)xmalloc((size_t)slen + 1);
    memcpy(strings[i], payload + pos, slen);
    strings[i][slen] = 0;
    pos += slen;
  }
  if ((u64)pos + (u64)insn_count * 16u != (u64)payload_len) {
    snprintf(err, errcap, "embedded instruction table size mismatch");
    goto fail_strings;
  }

  Insn *insns = (Insn *)xmalloc((size_t)insn_count * sizeof(Insn));
  for (u32 i = 0; i < insn_count; i++) {
    const u8 *p = payload + pos + (size_t)i * 16u;
    u32 op = rd_u32(p);
    i32 a = rd_i32(p + 4);
    u32 b = rd_u32(p + 8);
    u32 line = rd_u32(p + 12);
    if (op >= OP_COUNT || line < 1) {
      snprintf(err, errcap, "embedded program contains an invalid instruction");
      free(insns);
      goto fail_strings;
    }
    if (op == OP_ADD && a == 0) {
      snprintf(err, errcap, "embedded program contains an invalid ADD");
      free(insns);
      goto fail_strings;
    }
    if (op == OP_MOVE && (a < 0 || a > 3 || b < 1)) {
      snprintf(err, errcap, "embedded program contains an invalid MOVE");
      free(insns);
      goto fail_strings;
    }
    if ((op == OP_JMP || op == OP_JZ || op == OP_JNZ || op == OP_COND_JZ ||
         op == OP_COND_JNZ || op == OP_CALL) && ((u32)a >= insn_count)) {
      snprintf(err, errcap, "embedded program contains an invalid jump target");
      free(insns);
      goto fail_strings;
    }
    if ((op == OP_SET_OUTPUT || op == OP_SET_INPUT || op == OP_DELETE_FILE ||
         op == OP_OPEN_FILE || op == OP_OPEN_URL || op == OP_RUN_ADMIN) &&
        ((u32)a >= string_count)) {
      snprintf(err, errcap, "embedded program contains an invalid string reference");
      free(insns);
      goto fail_strings;
    }
    insns[i].op = op;
    insns[i].a = a;
    insns[i].b = b;
    insns[i].line = line;
  }

  rt->width = width;
  rt->height = height;
  rt->ncells = (size_t)width * (size_t)height;
  rt->cells = (i64 *)xcalloc(rt->ncells, sizeof(i64));
  rt->insns = insns;
  rt->insn_count = insn_count;
  rt->strings = strings;
  rt->string_count = string_count;
  rt->pc = 0;
  rt->x = 0;
  rt->y = 0;
  rt->cond = 0;
  rt->status = ST_RUNNING;
  return 1;

fail_strings:
  for (u32 i = 0; i < string_count; i++) free(strings[i]);
  free(strings);
  return 0;
}

static void free_runtime(Runtime *rt) {
  if (rt->out_fp) {
    fflush(rt->out_fp);
    fclose(rt->out_fp);
    rt->out_fp = NULL;
  }
  if (rt->strings) {
    for (u32 i = 0; i < rt->string_count; i++) free(rt->strings[i]);
    free(rt->strings);
  }
  free(rt->insns);
  free(rt->cells);
  free(rt->call_stack);
  free(rt->txn_marks);
  free(rt->undo);
  free(rt->in_buf);
  memset(rt, 0, sizeof(*rt));
}

/* ------------------------------------------------------------------------- */
/* Transactions and cells                                                     */
/* ------------------------------------------------------------------------- */

static void txn_begin(Runtime *rt) {
  if (rt->txn_count == rt->txn_cap) {
    rt->txn_cap = rt->txn_cap ? rt->txn_cap * 2 : 16;
    rt->txn_marks = (size_t *)xrealloc(rt->txn_marks, rt->txn_cap * sizeof(size_t));
  }
  rt->txn_marks[rt->txn_count++] = rt->undo_count;
}

static void txn_rollback(Runtime *rt) {
  if (rt->txn_count == 0) {
    rt->status = ST_ERROR;
    snprintf(rt->error, sizeof(rt->error), "transaction stack underflow");
    return;
  }
  size_t mark = rt->txn_marks[--rt->txn_count];
  size_t idx = (size_t)rt->y * (size_t)rt->width + (size_t)rt->x;
  /* Capture the condition truth BEFORE restoring the cells. */
  rt->cond = rt->cells[idx] != 0;
  while (rt->undo_count > mark) {
    Undo *u = &rt->undo[--rt->undo_count];
    rt->cells[u->idx] = u->old_value;
  }
}

/* Overwrite a cell, recording its previous value while a condition is active. */
static void set_cell(Runtime *rt, size_t idx, i64 value) {
  i64 old_value = rt->cells[idx];
  if (rt->txn_count > 0) {
    if (rt->undo_count == rt->undo_cap) {
      rt->undo_cap = rt->undo_cap ? rt->undo_cap * 2 : 64;
      rt->undo = (Undo *)xrealloc(rt->undo, rt->undo_cap * sizeof(Undo));
    }
    rt->undo[rt->undo_count].idx = idx;
    rt->undo[rt->undo_count].old_value = old_value;
    rt->undo_count++;
  }
  rt->cells[idx] = value;
}

static void write_cell(Runtime *rt, size_t idx, i64 delta) {
  i64 old_value = rt->cells[idx];
  i64 new_value = (i64)((u64)old_value + (u64)delta);
  set_cell(rt, idx, new_value);
}

/* ------------------------------------------------------------------------- */
/* Input                                                                     */
/* ------------------------------------------------------------------------- */

/*
 * Parse a decimal token into a signed 64-bit integer.
 * Returns 0 on success, -1 for invalid syntax, -2 for out-of-range.
 */
static int parse_i64(const char *s, size_t len, i64 *out) {
  if (len == 0) return -1;
  size_t i = 0;
  int negative = 0;
  if (s[0] == '+' || s[0] == '-') {
    negative = s[0] == '-';
    i++;
  }
  if (i >= len) return -1;
  u64 limit = negative ? ((u64)INT64_MAX + 1u) : (u64)INT64_MAX;
  u64 acc = 0;
  for (; i < len; i++) {
    unsigned char c = (unsigned char)s[i];
    if (c < '0' || c > '9') return -1;
    u64 digit = (u64)(c - '0');
    if (acc > (limit - digit) / 10u) return -2;
    acc = acc * 10u + digit;
  }
  if (negative) {
    if (acc == (u64)INT64_MAX + 1u) *out = INT64_MIN;
    else *out = -(i64)acc;
  } else {
    *out = (i64)acc;
  }
  return 0;
}

/*
 * Load the next line from standard input into the shared token buffer.
 * Blank lines are skipped. Returns 1 when a line was loaded, 0 at EOF and
 * -1 after reporting a read error.
 */
static int load_stdin_line(Runtime *rt, u32 line) {
  char linebuf[4096];
  for (;;) {
    if (!fgets(linebuf, (int)sizeof(linebuf), stdin)) {
      if (ferror(stdin)) {
        rt_error(rt, line, "Failed to read from standard input.");
        return -1;
      }
      return 0;
    }
    size_t l = strlen(linebuf);
    if (l == sizeof(linebuf) - 1 && linebuf[l - 1] != '\n') {
      int c;
      while ((c = getchar()) != '\n' && c != EOF) { /* drain */ }
      rt_error(rt, line, "Invalid integer input: the value is too long.");
      return -1;
    }
    while (l > 0 && isspace((unsigned char)linebuf[l - 1])) linebuf[--l] = 0;
    size_t first = 0;
    while (first < l && isspace((unsigned char)linebuf[first])) first++;
    if (first >= l) continue; /* blank line */
    size_t keep = l - first;
    char *buf = (char *)xmalloc(keep + 1);
    memcpy(buf, linebuf + first, keep);
    buf[keep] = 0;
    free(rt->in_buf);
    rt->in_buf = buf;
    rt->in_len = keep;
    rt->in_pos = 0;
    rt->has_in_buf = 1;
    rt->in_from_file = 0;
    return 1;
  }
}

/*
 * Obtain one integer for ':'. Returns 1 on success and writes *value (0 at
 * end-of-input). Returns 0 after setting rt->status = ST_ERROR.
 *
 * Input files and standard input share a whitespace-separated token buffer,
 * so several values may be supplied on one line and line breaks do not
 * matter. Standard input is read one line at a time to stay interactive.
 */
static int provide_input(Runtime *rt, u32 line, i64 *value) {
  for (;;) {
    if (rt->has_in_buf) {
      const char *buf = rt->in_buf;
      size_t len = rt->in_len;
      size_t pos = rt->in_pos;
      while (pos < len && isspace((unsigned char)buf[pos])) pos++;
      if (pos < len) {
        size_t start = pos;
        while (pos < len && !isspace((unsigned char)buf[pos])) pos++;
        size_t toklen = pos - start;
        rt->in_pos = pos;
        int r = parse_i64(buf + start, toklen, value);
        if (r == 0) return 1;
        char token[84];
        size_t copy = toklen < 80 ? toklen : 80;
        memcpy(token, buf + start, copy);
        token[copy] = 0;
        if (r == -2) {
          rt_error(rt, line, "Input '%s' is outside the signed 64-bit range (-9223372036854775808 .. 9223372036854775807).", token);
        } else {
          rt_error(rt, line, "Invalid integer input '%s'. Enter a decimal integer between -9223372036854775808 and 9223372036854775807.", token);
        }
        return 0;
      }
      rt->has_in_buf = 0;
      rt->in_pos = 0;
      rt->in_len = 0;
      if (rt->in_from_file) {
        *value = 0; /* End of the ? input file: use zero. */
        return 1;
      }
    }
    int loaded = load_stdin_line(rt, line);
    if (loaded < 0) return 0;
    if (loaded == 0) {
      *value = 0; /* EOF: use zero, matching NeoX Code Studio. */
      return 1;
    }
  }
}

/* ------------------------------------------------------------------------- */
/* Output and directives                                                     */
/* ------------------------------------------------------------------------- */

static void write_output(Runtime *rt, u32 line, const char *text, size_t len) {
  FILE *fp = rt->out_fp ? rt->out_fp : stdout;
  if (len > 0 && fwrite(text, 1, len, fp) != len) {
    rt_error(rt, line, "Failed to write program output.");
  }
}

static void open_output_file(Runtime *rt, u32 line, u32 string_index) {
  const char *s = rt->strings[string_index];
  wchar_t *path = utf8_to_wide(s);
  if (!path) {
    rt_error(rt, line, "Cannot convert the output path to a Windows path.");
    return;
  }
  FILE *nf = _wfopen(path, L"wb");
  free(path);
  if (!nf) {
    rt_error(rt, line, "Cannot open the output file \"%s\".", s);
    return;
  }
  if (rt->out_fp) fclose(rt->out_fp);
  rt->out_fp = nf;
}

static void open_input_file(Runtime *rt, u32 line, u32 string_index) {
  const char *s = rt->strings[string_index];
  wchar_t *path = utf8_to_wide(s);
  if (!path) {
    rt_error(rt, line, "Cannot convert the input path to a Windows path.");
    return;
  }
  size_t size = 0;
  u8 *data = read_file_bytes(path, &size, MAX_INPUT_FILE_BYTES);
  free(path);
  if (!data) {
    rt_error(rt, line, "Cannot read the input file \"%s\" (the file may be missing or too large).", s);
    return;
  }
  free(rt->in_buf);
  rt->in_buf = (char *)data;
  rt->in_len = size;
  rt->in_pos = 0;
  rt->has_in_buf = 1;
  rt->in_from_file = 1;
}

static void delete_file_directive(Runtime *rt, u32 line, u32 string_index) {
  const char *s = rt->strings[string_index];
  wchar_t *path = utf8_to_wide(s);
  if (!path) {
    rt_error(rt, line, "Cannot convert the deletion path to a Windows path.");
    return;
  }
  int rc = _wunlink(path);
  free(path);
  if (rc != 0) {
    rt_error(rt, line, "Cannot delete \"%s\": the file does not exist or cannot be removed.", s);
  }
}

static void open_file_directive(Runtime *rt, u32 line, u32 string_index) {
  const char *s = rt->strings[string_index];
  wchar_t *path = utf8_to_wide(s);
  if (!path) {
    rt_error(rt, line, "Cannot convert the file path to a Windows path.");
    return;
  }
  DWORD attrs = GetFileAttributesW(path);
  if (attrs == INVALID_FILE_ATTRIBUTES || (attrs & FILE_ATTRIBUTE_DIRECTORY)) {
    free(path);
    rt_error(rt, line, "Cannot open \"%s\": the file does not exist or is not a regular file.", s);
    return;
  }
  HINSTANCE h = ShellExecuteW(NULL, L"open", path, NULL, NULL, SW_SHOWNORMAL);
  if ((INT_PTR)h <= 32) {
    /* Spec: fall back to Notepad when no default application is associated. */
    HINSTANCE h2 = ShellExecuteW(NULL, L"open", L"notepad.exe", path, NULL, SW_SHOWNORMAL);
    if ((INT_PTR)h2 <= 32) {
      free(path);
      rt_error(rt, line, "Cannot open \"%s\" with the default application or Notepad.", s);
      return;
    }
  }
  free(path);
}

static void open_url_directive(Runtime *rt, u32 line, u32 string_index) {
  const char *s = rt->strings[string_index];
  wchar_t *url = utf8_to_wide(s);
  if (!url) {
    rt_error(rt, line, "Cannot convert the URL to a Windows string.");
    return;
  }
  HINSTANCE h = ShellExecuteW(NULL, L"open", url, NULL, NULL, SW_SHOWNORMAL);
  free(url);
  if ((INT_PTR)h <= 32) {
    rt_error(rt, line, "Cannot open the URL in the default browser.");
  }
}

static void run_admin_directive(Runtime *rt, u32 line, u32 string_index) {
  const char *s = rt->strings[string_index];
  wchar_t *encoded = utf8_to_wide(s);
  if (!encoded) {
    rt_error(rt, line, "The encoded PowerShell command is invalid.");
    return;
  }
  static const wchar_t *prefix = L"-NoProfile -NoExit -ExecutionPolicy Bypass -EncodedCommand ";
  size_t need = wcslen(prefix) + wcslen(encoded) + 1;
  wchar_t *args = (wchar_t *)xmalloc(need * sizeof(wchar_t));
  wcscpy(args, prefix);
  wcscat(args, encoded);
  HINSTANCE h = ShellExecuteW(NULL, L"runas", L"powershell.exe", args, NULL, SW_SHOWNORMAL);
  free(encoded);
  free(args);
  if ((INT_PTR)h <= 32) {
    rt_error(rt, line, "Failed to launch PowerShell as administrator (the UAC prompt may have been cancelled).");
  }
}

/* ------------------------------------------------------------------------- */
/* Virtual machine                                                           */
/* ------------------------------------------------------------------------- */

static int execute_program(Runtime *rt) {
  while (rt->status == ST_RUNNING) {
    if (rt->pc >= rt->insn_count) {
      rt_error(rt, 0, "program counter is out of range");
      break;
    }
    const Insn *in = &rt->insns[rt->pc];
    const u32 line = in->line;
    size_t ptr_idx = (size_t)rt->y * (size_t)rt->width + (size_t)rt->x;

    switch (in->op) {
      case OP_ADD:
        write_cell(rt, ptr_idx, (i64)in->a);
        rt->pc++;
        break;

      case OP_MOVE: {
        i64 dx = 0;
        i64 dy = 0;
        if (in->a == 0) dx = -1;
        else if (in->a == 1) dx = 1;
        else if (in->a == 2) dy = -1;
        else dy = 1;
        i64 nx = (i64)rt->x + dx * (i64)in->b;
        i64 ny = (i64)rt->y + dy * (i64)in->b;
        if (nx < 0 || ny < 0 || nx >= (i64)rt->width || ny >= (i64)rt->height) {
          rt_error(rt, line,
                   "Pointer moved outside the array to (%" PRId64 ", %" PRId64 "); the valid range is x: 0..%u, y: 0..%u.",
                   nx, ny, rt->width - 1, rt->height - 1);
          break;
        }
        rt->x = (u32)nx;
        rt->y = (u32)ny;
        rt->pc++;
        break;
      }

      case OP_OUT_INT: {
        char buf[32];
        int n = snprintf(buf, sizeof(buf), "%" PRId64, rt->cells[ptr_idx]);
        if (n > 0) write_output(rt, line, buf, (size_t)n);
        if (rt->status == ST_RUNNING) rt->pc++;
        break;
      }

      case OP_OUT_CHAR: {
        char c = (char)((u64)rt->cells[ptr_idx] & 0x7Fu);
        write_output(rt, line, &c, 1);
        if (rt->status == ST_RUNNING) rt->pc++;
        break;
      }

      case OP_IN_INT: {
        i64 value = 0;
        if (!provide_input(rt, line, &value)) break;
        set_cell(rt, ptr_idx, value);
        rt->pc++;
        break;
      }

      case OP_JMP:
        rt->pc = (u32)in->a;
        break;

      case OP_JZ:
        if (rt->cells[ptr_idx] == 0) rt->pc = (u32)in->a;
        else rt->pc++;
        break;

      case OP_JNZ:
        if (rt->cells[ptr_idx] != 0) rt->pc = (u32)in->a;
        else rt->pc++;
        break;

      case OP_COND_JZ:
        if (rt->cond == 0) rt->pc = (u32)in->a;
        else rt->pc++;
        break;

      case OP_COND_JNZ:
        if (rt->cond != 0) rt->pc = (u32)in->a;
        else rt->pc++;
        break;

      case OP_CALL:
        if (rt->call_count >= MAX_CALL_DEPTH) {
          rt_error(rt, line, "Maximum call depth of %u exceeded (infinite recursion?).", MAX_CALL_DEPTH);
          break;
        }
        if (rt->call_count == rt->call_cap) {
          rt->call_cap = rt->call_cap ? rt->call_cap * 2 : 32;
          rt->call_stack = (size_t *)xrealloc(rt->call_stack, rt->call_cap * sizeof(size_t));
        }
        rt->call_stack[rt->call_count++] = (size_t)rt->pc + 1;
        rt->pc = (u32)in->a;
        break;

      case OP_RET: {
        if (rt->call_count == 0) {
          rt_error(rt, line, "function return with an empty call stack");
          break;
        }
        rt->pc = (u32)rt->call_stack[--rt->call_count];
        break;
      }

      case OP_HALT:
        rt->status = ST_DONE;
        break;

      case OP_TXN_BEGIN:
        txn_begin(rt);
        rt->pc++;
        break;

      case OP_TXN_ROLLBACK:
        txn_rollback(rt);
        if (rt->status == ST_RUNNING) rt->pc++;
        break;

      case OP_SET_OUTPUT:
        open_output_file(rt, line, (u32)in->a);
        if (rt->status == ST_RUNNING) rt->pc++;
        break;

      case OP_SET_INPUT:
        open_input_file(rt, line, (u32)in->a);
        if (rt->status == ST_RUNNING) rt->pc++;
        break;

      case OP_DELETE_FILE:
        delete_file_directive(rt, line, (u32)in->a);
        if (rt->status == ST_RUNNING) rt->pc++;
        break;

      case OP_OPEN_FILE:
        open_file_directive(rt, line, (u32)in->a);
        if (rt->status == ST_RUNNING) rt->pc++;
        break;

      case OP_OPEN_URL:
        open_url_directive(rt, line, (u32)in->a);
        if (rt->status == ST_RUNNING) rt->pc++;
        break;

      case OP_RUN_ADMIN:
        run_admin_directive(rt, line, (u32)in->a);
        if (rt->status == ST_RUNNING) rt->pc++;
        break;

      case OP_RESET_PTR:
        rt->x = 0;
        rt->y = 0;
        rt->pc++;
        break;

      default:
        rt_error(rt, line, "unsupported bytecode instruction");
        break;
    }
  }
  fflush(stdout);
  return rt->status == ST_DONE ? 0 : 1;
}

int main(void) {
  wchar_t *exe_path = get_exe_path();
  size_t file_size = 0;
  u8 *file = read_file_bytes(exe_path, &file_size, MAX_PAYLOAD_BYTES + 64u * 1024u * 1024u + 32u);
  free(exe_path);
  if (!file) die("cannot read the executable itself");

  Runtime rt;
  memset(&rt, 0, sizeof(rt));
  char load_error[256];
  if (!parse_image(file, file_size, &rt, load_error, sizeof(load_error))) {
    free(file);
    fprintf(stderr, "NeoX runtime error: %s. Rebuild the executable with NeoX Code Studio.\n", load_error);
    return 1;
  }
  free(file);

  int exit_code = execute_program(&rt);
  if (rt.status == ST_ERROR) {
    if (rt.error_line > 0) {
      fprintf(stderr, "NeoX runtime error at line %u: %s\n", rt.error_line, rt.error);
    } else {
      fprintf(stderr, "NeoX runtime error: %s\n", rt.error);
    }
  }
  if (rt.status == ST_ERROR) exit_code = 1;
  free_runtime(&rt);
  return exit_code;
}
