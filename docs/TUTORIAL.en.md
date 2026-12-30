# NeoX Code Language Tutorial

NeoX Code (file extension `.nxc`) is an esoteric language that moves a pointer around a **two-dimensional grid of integers**. It keeps the minimalism of Brainfuck but replaces the one-dimensional tape with a 2D array and adds **transactional conditions**, `if / else`, functions, file I/O and system directives.

> This tutorial is also the complete language reference. Every program in it can be opened from the `samples` folder in NeoX Code Studio.

## 1. First program

```nxc
&&&&&&&&
********

+++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++ ~
```

This prints `@` (ASCII 65).

- The first two lines define an 8×8 array: `&` sets the width and `*` sets the height.
- Each cell is a **signed 64-bit integer**, initially `0`, ranging from `-2^63` to `2^63 - 1`. Overflow wraps around in two's-complement arithmetic.
- The pointer starts at `[0, 0]` (row 0, column 0).
- 65 `+` instructions raise the current cell from 0 to 65.
- `~` prints the current cell as an ASCII character; `;` prints it as a decimal number.

NeoX Code has **no numeric literals**. `+65` is not "add sixty-five": it means "increment", followed by two illegal characters `6` and `5`. In the editor, type `+65` and press `Tab` to expand it into 65 `+` signs automatically.

## 2. Defining the array

The definition must be at the very top of the file, before the first executable instruction. There are three valid forms:

```nxc
&&&&&&&&                # one row of &: width 8, height 1
```

```nxc
&&&&&&&&
********                # 8 & then 8 *: width 8, height 8
```

```nxc
&&&&&&&&
&&&&&&&&
&&&&&&&&                # three rows of &: width 8, height 3
```

Rules:

- A single row of `&` → width = number of `&`, height = 1.
- One row of `&` followed by one row of `*` → width = number of `&`, height = number of `*`. The two rows must have the same length.
- Several rows of `&` → row-by-row classic layout. Width = `&` per row, height = number of rows; every row must have the same width. A `*` row after multiple `&` rows is not allowed.
- A definition starting with `*` is invalid. A row cannot mix `&`, `*` and executable instructions.
- The maximum array size is 1,000,000 cells.

Pointer movement:

| Symbol | Action |
| --- | --- |
| `<` | one cell left (x − 1) |
| `>` | one cell right (x + 1) |
| `^` | one cell up (y − 1) |
| `\` | one cell down (y + 1) |
| `.` | jump back to `[0, 0]` |

Moving outside the array raises `E_POINTER_BOUNDS`. `.` is a normal executable instruction, so writing it right after the definition is the idiomatic way to start at the origin explicitly.

## 3. Data operations

| Symbol | Meaning |
| --- | --- |
| `+` | add 1 to the current cell |
| `-` | subtract 1 from the current cell |
| `[ (condition[|]) body ]` | loop; see below |

> `&` and `*` are reserved for the array definition. Using either one again in the program region raises `E_DEF_AFTER_CODE`. In the editor, typing `&8` or `*8` and pressing `Tab` is a quick way to enter definition rows.

## 4. Input and output

| Symbol | Meaning |
| --- | --- |
| `:` | read a decimal integer and write it into the current cell (overwrites the old value) |
| `;` | print the current cell as a signed decimal integer |
| `~` | print the current cell as an ASCII character after reducing it modulo 128 |

For `~`, negative values are reduced with a non-negative remainder (for example `-1` becomes code point 127). Input pauses execution until the terminal or Studio supplies an integer.

## 5. Loops

The complete form is:

```nxc
[ (condition) body ]
```

The condition may end with a vertical bar:

```nxc
[ (condition|) body ]
```

Execution rules:

1. On entering `[`, evaluate the parenthesized condition. Writes to cells made **inside the condition are rolled back** immediately. Pointer movement is kept. The truth value is captured from the final value of the condition's current cell before rollback.
2. If truthy, run the body. Cell writes made in the **body persist**.
3. If falsy, jump past the matching `]`.
4. When `]` is reached: if the condition contained `|`, evaluate it again (again rolling back its writes and capturing the truth); otherwise just test the current cell at the pointer.
5. Truthy → run the body again. Falsy → leave the loop.
6. An empty condition `()` simply tests the current cell.

A countdown (`samples/countdown.nxc`) — type `5` and the program prints `5 4 3 2 1` followed by a newline:

```nxc
&&&&&&&&
********
:
> ++++++++++++++++++++++++++++++++
<
[()
  ;
  > ~
  < -
]
>> ++++++++++ ~
```

> Every `[` must be followed by a parenthesized condition. Bare Brainfuck `[...]` is not valid. Use `[()` to test the current cell.

The optional `|` is useful when the loop should recompute its condition each time it reaches `]`:

```nxc
[ (-----|) + ; ]
```

Each re-check subtracts 5 inside the condition, but the subtraction is rolled back, so the cell itself is unchanged. Use this only when something else changes that cell; otherwise it can loop forever. `samples/recheck_loop.nxc` shows a terminating re-check loop: the body decrements a counter and the `-----` condition notices when exactly 0 is reached.

## 6. Decisions: `if / else if / else`

A conditional branch is a brace block whose first element is a parenthesized condition:

```nxc
{
  (condition)
  code executed when the condition is truthy
}
```

`$` introduces an `else`. The `$` is followed by its own brace block. An optional parenthesized condition makes it an `else if`; without one it is a plain `else`:

```nxc
$ {
  (condition)
  code executed when earlier conditions were falsy and this one is truthy
}
```

```nxc
$ {
  code executed when every earlier condition was falsy
}
```

A small complete example:

```nxc
&&
++
{
  ()
  > +++ ;
}
$ {
  > - ;
}
```

With cell 0 at 2, `()` is truthy, so the first branch writes `3` into cell 1 and prints `3`. With cell 0 at 0, the first branch is skipped and the `$` branch prints `-1`.

Semantics, matching loop conditions:

- Cell writes inside a condition are rolled back; pointer movement is kept; truth is captured before rollback.
- If the condition is truthy, the branch body's writes persist. If falsy, the body is skipped.
- `else if` conditions are evaluated only when every earlier condition was falsy. `else` runs only when all of them were falsy.
- No `$` branch may follow an `else`.
- `{` must be followed by `(`; `$` must be followed by `{`. An empty if with an empty condition and empty body is simply `{()}`; an empty else is `${}`.

The `if` body must be complete before the `$` branches: `${(cond) body}` is another branch, not the continuation of an open brace.

## 7. Functions

Functions are defined at top level and run only when called:

```nxc
@newline {
  > ++++++++++ ~
  <
}

&&
+ ~
@newline
```

- A function name may contain only ASCII letters and underscores (`[A-Za-z_]+`).
- Definition syntax: `@name { body }`.
- Call syntax: `@name` (recommended) or the bare `name`. A bare name that does not match a function is an error.
- Functions have no parameters and no return value (like C++ `void`). They communicate through the shared array and pointer.
- The pointer stays where the function left it when the function returns.
- Nested definitions are not supported. Limits: 10,000 functions, call depth 10,000.

## 8. Comments

All three styles may be mixed:

```nxc
# line comment
// another line comment
/* block comment
   spanning lines */
```

## 9. File and system directives

Directives are executable instructions. Paths may be unquoted or wrapped in double quotes; use quotes when the path contains spaces, like `!"my output.txt"`.

| Directive | Effect |
| --- | --- |
| `!path` | Write program output to `path` (created or overwritten). Without `!`, output goes to the terminal/IDE. |
| `?path` | Read program input from `path`. The file must already exist. Reading past its end raises an input-ended error. |
| `` `path `` | Delete the file. Fails if it does not exist. |
| `%p command` | Run a PowerShell command elevated (UAC prompt). |
| `%f path` | Open a file with its default application; falls back to Notepad if that fails. The file must exist. |
| `%u URL` | Open a URL in the default browser. `https://` is added when no scheme is present; only `http` and `https` are accepted. |

Path resolution: in Studio, relative paths resolve against the directory of the current `.nxc` file; in the command-line JavaScript VM they resolve against the working directory; compiled `.exe` programs use their current working directory. `%p` triggers a Windows UAC elevation prompt — run only code you trust. The command runs in a separate PowerShell window and its text output is not captured by the IDE.

## 10. Example: adding two numbers

`samples/adder.nxc`:

```nxc
&&&&&&&&

:
> :
[() < + > -]
< ;
>> ++++++++++ ~
```

Input `20 22` → output `42`. The loop `[() < + > -]` repeatedly moves the value of cell 1 into cell 0 until cell 1 becomes 0.

## 11. Editing and debugging in Studio

- **Auto-close**: typing `(`, `[` or `{` inserts the matching closer; typing the closer skips over an auto-inserted one.
- **Tab repeat**: after one of `& * + - ^ \ : ; ~`, type digits and press `Tab` to expand into that many copies. `+9` + `Tab` → `+++++++++`; `&8` + `Tab` → `&&&&&&&&`. At most 1,000,000 characters per expansion. Otherwise `Tab` inserts normal indentation.
- **Indentation**: four spaces by default; change it to 2 or 8 in Settings (or turn auto-indent off). Changes apply to all open editors immediately.
- **Run**: `F5` or the Run button. Programs execute in a separate Worker so the UI stays responsive.
- **Debug**: `F6` pause/resume, `F10` single-step, `F9` toggle a breakpoint on the current line. At a breakpoint or after a step, the floating memory panel highlights the cell under the pointer.
- **Memory float**: scroll (including `Ctrl` + scroll) to zoom, drag with the middle mouse button to pan, click *Fit* to frame the whole array, and close it with `×`. Reopen it from the Memory button in the title bar.
- **Input**: when `:` is waiting, use the stdin box above the console; click Send or press Enter to submit an integer, or click EOF to end input.
- Program output appears in the Terminal tab, diagnostics in Problems, and pointer/value details in the memory panel.

## 12. From source to `.exe`

NeoX Code Studio ships with a native virtual machine written in C. Click *Compile to EXE* to:

1. Compile the source with the very same compiler the IDE runs;
2. Append the bytecode image, snapshot metadata, lengths and an FNV-1a footer;
3. Bundle the image with the native engine into one standalone Windows executable.

The resulting `.exe` needs neither Electron nor Node.js. It runs in a console and supports `:` input and the `!`, `?`, `` ` ``, `%p`, `%f`, `%u` directives. The engine adds roughly 70 KB to each executable.

## 13. Common errors

| Error code | Typical cause |
| --- | --- |
| `E_DEF_MISSING` | No leading `&` array definition. |
| `E_DEF_CHAR` / `E_DEF_MIXED` | Definition starts with `*`, mixes `&`/`*` with code, or puts `*` after several `&` rows. |
| `E_DEF_WIDTH` | Rows of a classic definition do not all have the same width. |
| `E_DEF_AFTER_CODE` | `&` or `*` is used in the program region. |
| `E_POINTER_BOUNDS` | The pointer moved outside the array. |
| `E_DIGIT` | A numeric literal such as `+9` was written directly. Repeat the character or use Tab expansion. |
| `E_IF_COND` / `E_IF_CLOSE` | `{` is not followed by `(`, or the branch is missing its final `}`. |
| `E_ELSE_BRACE` / `E_ELSE_CLOSE` | `$` is not followed by `{`, or the `$` branch is incomplete. |
| `E_FUNC_UNKNOWN` / `E_FUNC_DUP` | Calling an undefined function, or defining the same name twice. |
| `E_INPUT_INVALID` / `E_INPUT_RANGE` | Input is not an integer, or does not fit a signed 64-bit cell. |
| `E_INPUT_OPEN` | The file named by `?path` does not exist or cannot be read. |

Have fun exploring the grid!
