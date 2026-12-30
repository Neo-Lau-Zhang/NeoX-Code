<div align="center">
  <img src="build/icon.png" alt="NeoX Code Studio logo" width="112" />
  <h1>NeoX Code Studio</h1>
  <p><strong>写下你的第一行二维代码。</strong><br />Write your first line of two-dimensional code.</p>
  <p>
    <a href="https://github.com/Neo-Lau-Zhang/NeoX-Code"><img alt="GitHub" src="https://img.shields.io/badge/GitHub-Neo--Lau--Zhang%2FNeoX--Code-0b1220?logo=github&logoColor=white" /></a>
    <img alt="Platform Windows 10 / 11 x64" src="https://img.shields.io/badge/platform-Windows%2010%20%7C%2011%20x64-2563eb" />
    <img alt="Electron 45" src="https://img.shields.io/badge/Electron-45.8.2-47848f?logo=electron&logoColor=white" />
    <img alt="Version 1.0.0" src="https://img.shields.io/badge/version-1.0.0-7c3aed" />
    <img alt="License MIT" src="https://img.shields.io/badge/license-MIT-22c55e" />
  </p>
  <p>
    <a href="#中文">简体中文</a> &nbsp;·&nbsp; <a href="#english">English</a> &nbsp;·&nbsp; <a href="docs/TUTORIAL.zh-CN.md">中文教程</a> &nbsp;·&nbsp; <a href="docs/TUTORIAL.en.md">English tutorial</a>
  </p>
</div>

---

## 中文

**NeoX Code**（文件后缀 `.nxc`）是一门受 Brainfuck 启发的二维数组编程语言：它把一维纸带扩展成有宽度和高度的二维内存网格，并加入了带回滚的条件判断、可重检的循环、函数、文件与系统指令。**NeoX Code Studio** 是它的专属中文/英文双语工作室——从编辑、单步调试、内存可视化，到一键编译成独立的 Windows `.exe`，都在同一个窗口里完成。

> 它不是“又一个 Brainfuck 编辑器”：NeoX Code Studio 内置自己的词法/语法分析器、字节码编译器、64 位虚拟机、C 语言原生运行时和安装包，前端用 CodeMirror 6 + Electron 构建。

### 下载与安装

[![下载 v1.0.0](https://img.shields.io/badge/下载%20v1.0.0-GitHub%20Releases-7c3aed?style=for-the-badge&logo=github&logoColor=white)](https://github.com/Neo-Lau-Zhang/NeoX-Code/releases)

| 项目 | 说明 |
| --- | --- |
| 安装包 | `NeoX-Code-Studio-Setup-1.0.0.exe`（NSIS，约 117 MB） |
| 系统 | Windows 10 / 11，x64 |
| 安装方式 | 按用户安装，无需管理员权限；可自选安装目录 |
| 安装语言 | 安装向导启动时会弹出语言选择框，可选 **简体中文 / English**；Studio 界面默认跟随系统语言，可在窗口右上方切换 |
| 快捷方式 | 在开始菜单创建 **NeoX Code Studio** |
| 文件关联 | 自动关联 `.nxc`，双击 `.nxc` 即可在 Studio 中打开 |

英文版安装包可在 [English section](#english) 查看说明。安装包未做代码签名，Windows SmartScreen 可能显示“未知发布者”；请核对下载来源后选择“仍要运行”。本仓库不提交超过 100 MB 的安装包，发布时请将安装包上传到 GitHub Releases。

### 主要特性

- **专业代码编辑器**：CodeMirror 6 驱动；NeoX Code 关键字高亮；`(`、`[`、`{` 自动补全配对；多标签页、未保存状态提示、行号与错误波浪线、工作区文件树、最近文件、7 个内置示例。
- **Tab 重复输入**：在 `&` `*` `+` `-` `^` `\` `:` `;` `~` 或反引号后输入数字，再按 `Tab`，编辑器会展开成对应数量的字符。例如输入 `+9` 再按 `Tab`，立即变成 `+++++++++`。
- **可调缩进**：设置中可把缩进改为 1–8 格，默认 **4 格**；`Enter` 自动保持当前行缩进。也可以调整字号与自动换行。
- **调试与断点**：`F6` 调试运行，`F10` 单步，`F7` 暂停，`F5` 继续，`Shift+F5` 停止；点击行号左侧圆点或按 `F9` 设置/取消断点。
- **内存可视化浮窗**：高亮指针所在的二维数组单元格；`Ctrl + 鼠标滚轮` 缩放，按住鼠标中键拖动平移，`适配` 一键居中；同时显示坐标、十进制值、字符形式、步数和数组尺寸。调试时每一步都会实时刷新。
- **编译成独立 `.exe`**：按 `F8` 或点击“编译为 EXE”，选择保存位置即可得到不依赖 Electron、Node.js 或任何 DLL 运行时的 64 位 Windows 可执行文件。它使用内置的 C 语言运行时（`runtime/neox-runtime.exe`）加载字节码。
- **完整教程与双语界面**：内置可滚动的 NeoX Code 中文/English 教程，顶部 `中 / EN` 可即时切换界面与教程；`F1` 随时打开教程。也可在仓库中阅读 [中文教程](docs/TUTORIAL.zh-CN.md) 与 [English tutorial](docs/TUTORIAL.en.md)。
- **输入与运行反馈**：底部终端显示标准输出、运行日志、步骤数与错误信息；程序等待 `:` 输入时出现输入栏；支持直接向独立编译后的 `.exe` 提供标准输入。
- **开发者入口**：左下角三个空心图标分别通往 [GitHub](https://github.com/Neo-Lau-Zhang/NeoX-Code)、[爱发电](https://afdian.com/a/Neo_L_Z) 和 [哔哩哔哩](https://space.bilibili.com/18399586)。

### 界面预览

| 运行与可视化 | 调试与输入 |
| --- | --- |
| ![NeoX Code Studio 运行界面](docs/screenshots/01-studio-run.png) | ![NeoX Code Studio 调试与内存可视化](docs/screenshots/02-debug-memory.png) |
| **内置教程** | **安装版实际运行** |
| ![内置双语教程](docs/screenshots/03-tutorial.png) | ![安装版运行列表示例](docs/screenshots/04-packaged-run.png) |

### 快速上手

1. 启动 NeoX Code Studio，从左侧示例中打开 `hello.nxc`，或点击“新建文件”。
2. 输入第一个程序（下面的程序只需要 1 行、4 个单元格）：

   ```nxc
   &&&&
   ++++++++[()>++++++++<-]>~
   ```

   这段程序在单元格 0 写入 8，用带回滚的条件循环把 8 连续加到单元格 1 共 8 次，最后以 ASCII 输出 `@`（十进制 64）。
3. 按 `F5` 运行，在底部看到 `@` 和“程序完成 · 54 步”。按 `F6` 进入调试，内存浮窗会高亮当前指针；点击行号左侧设置断点。
4. 按 `F8` 打开“编译为 Windows 可执行文件”对话框，保存后即可在任意 Windows 电脑上运行该 `.exe`。例如编译 `samples/adder.nxc`，运行时输入 `20 22`，会输出 `42`。

> 想试 Tab 展开？新建文件，输入 `+65`，再按 `Tab`，会得到 65 个 `+`。这就是编写长串自增的最快方式。

### NeoX Code 语言速查

| 语法 | 含义 |
| --- | --- |
| `&&&&&&&&` + `********` | 定义 **8×8** 的二维数组：上一行 `&` 的个数是宽度，下一行 `*` 的个数是高度 |
| `&&&&&&&&` | 只写一行 `&` → 长度 8 的**一维数组** |
| `<` `>` `^` `\` | 指针左、右、上、下移动；越界会报运行时错误 |
| `:` | 读取一个整数或单个字符到当前单元格 |
| `;` | 以十进制输出当前单元格的值 |
| `~` | 以 ASCII 输出当前单元格（数值对 128 取余映射到字符） |
| `[ ... ]` | 循环：`[ (条件) 循环体 ]` |
| `{ ... }` / `$` | 判断：`{ (条件) 循环体 }`，`$ { (条件) ... }` 为 else-if，`$ { ... }` 为 else |
| `@name { ... }` | 定义函数，用 `@name` 调用（也接受直接写 `name`） |
| `#`、`//`、`/* ... */` | 单行、行尾、块注释 |

**数组定义细节**

```nxc
&&&&&&&&     # 一行 &：一维数组，宽 8、高 1
********     # 配合上一行使用：8 行，成为 8×8 数组
```

多个等宽的 `&` 行也可以定义二维数组（每行高度为 1）；单独一行 `*` 不成立。每个单元格默认值为 `0`，是有符号 64 位整数（`-2^63` 到 `2^63-1`），溢出按补码回绕。指针初始在 `[0, 0]`，`.` 可随时把指针送回 `[0, 0]`。

**循环与判断**

- 循环语法是 `[ (条件) 循环体 ]`，例如 `[()>++++++++<-]` 表示“当前格非零时，执行右移、加 8、左移、减 1”。
- 如果在条件括号末尾写上 `|`（`[ (计数器 - 5 |) 循环体 ]`），每次执行到 `]` 都会重新执行并检查条件；没有 `|` 时 `]` 直接检查当前指针格是否为 0。
- 条件中的单元格写入都是**临时的**：先计算出条件真假，随后数组恢复到条件之前的状态，再决定是否执行循环体或分支。条件为真指条件结束时当前指针格非零。
- 圆括号不可省略，`[]` 本身不是合法的循环写法。判断的写法是 `{ (条件) 分支 }`；`$` 后的分支同样用花括号包住，带括号是 else-if，不带是 else。
- 函数只能定义在顶层，函数名只可使用大小写英文字母和下划线；支持函数内调用其它函数，最大调用深度 10,000。

```nxc
&&&&

:                               # 读入 n
{
  ( )                           # 当前格非零？
  > +++ ... +++ ~               # 输出 N
}
$ {
  > +++ ... +++ ~               # else：输出 Z
}
```

**文件与系统指令**（每条指令占一行）

| 指令 | 作用 |
| --- | --- |
| `.` | 指针归位到 `[0, 0]` |
| `! 路径` | 把程序输出重定向到文件；文件不存在时创建 |
| `? 路径` | 把程序输入改为从文件读取；文件不存在时报错 |
| `` ` 路径 `` | 删除指定文件 |
| `%p 命令` | 以管理员权限运行后面的 PowerShell 命令 |
| `%f 路径` | 用默认应用打开文件；没有关联应用时用记事本 |
| `%u URL` | 用默认浏览器打开链接 |

> [!WARNING]
> `%p`、`%f`、`%u` 和反引号删除指令会真实操作系统文件和进程，`%p` 甚至会请求管理员权限。NeoX Code Studio 不提供沙箱；运行来源不明的 `.nxc` 或 `.exe` 之前，请先阅读源码。

### 快捷键

| 快捷键 | 操作 | 快捷键 | 操作 |
| --- | --- | --- | --- |
| `Ctrl+N` | 新建文件 | `F5` | 运行；调试暂停时继续 |
| `Ctrl+O` | 打开文件 | `Shift+F5` | 停止运行/调试 |
| `Ctrl+S` | 保存 | `F6` | 开始调试 |
| `Ctrl+,` | 打开设置 | `F7` | 暂停 |
| `F1` | 打开教程 | `F8` | 编译为 EXE |
| `Esc` | 关闭弹窗 | `F9` | 在当前行切换断点 |
| `Tab` | 展开前一个符号加数字；否则插入当前缩进 | `F10` | 单步执行 |

内存浮窗：`Ctrl + 滚轮` 缩放，**按住中键拖动**平移，标题栏按钮可适配/关闭。

### 从源码构建

**环境要求**：Windows 10/11 x64、[Node.js](https://nodejs.org/) 20.19+（已验证 v26.13.0）、npm。只有重新编译 C 原生运行时才需要 MinGW-w64 `gcc`（已验证 RedPanda-Cpp 自带 MinGW）。仓库已提交预编译的 `runtime/neox-runtime.exe`，所以普通开发和打包不强制要求 C 编译器。

```powershell
# 1. 安装依赖
npm install

# 2. 运行核心测试（14 项单元/冒烟测试）
npm test

# 3. 启动 Studio（开发模式）
npm start

# 4. 构建前端与图标（不需要 C 编译器）
npm run build

# 可选：重新编译 C 原生运行时，需要 gcc；也可用 $env:NEOX_GCC='C:\path\to\gcc.exe' 指定
npm run build:runtime

# 5. 打包 Windows 安装程序（输出到 release/）
npm run dist
```

如果网络限制导致 `electron-builder` 下载 Electron 缓慢或超时，可以直接复用 `npm install` 已下载的 Electron：

```powershell
npx electron-builder --win nsis --x64 --config.electronDist=node_modules/electron/dist
```

其他脚本：

```powershell
# 命令行直接运行 / 编译 .nxc
node scripts/nxc.js run samples/hello.nxc
node scripts/nxc.js build samples/adder.nxc -o adder.exe

# 重新生成 7 个示例与 samples/manifest.json
node scripts/build-samples.js
```

安装程序在 `release/NeoX-Code-Studio-Setup-1.0.0.exe`。未配置代码签名证书时，electron-builder 会跳过签名并给出提示，这是预期行为。

### 项目结构

```text
NeoX-Code/
├─ build/                   应用图标（SVG/PNG/ICO）与 installer.nsh 卸载钩子
├─ docs/                    中英文教程与界面截图
│  ├─ TUTORIAL.zh-CN.md
│  ├─ TUTORIAL.en.md
│  └─ screenshots/
├─ runtime/
│  ├─ neox-runtime.c        原生运行时源码（C11，Win32 ShellExecuteW）
│  └─ neox-runtime.exe      编译 .exe 时使用的预编译运行时桩
├─ samples/                 7 个可运行示例与双语 manifest.json
├─ scripts/                 build-icon / build-runtime / build-samples / nxc CLI
├─ src/
│  ├─ core/                 lexer、parser、compiler、bytecode、executable、VM、runtime-env
│  ├─ main/                 Electron 主进程、设置存储、调试 Worker
│  ├─ renderer/             HTML/CSS、CodeMirror 编辑器、内存浮窗、Markdown、i18n、app
│  └─ preload.js            安全的 window.neox API 桥
├─ tests/core.test.js       核心测试（node:test）
├─ package.json             依赖、脚本与 electron-builder 配置
└─ vite.config.js           渲染层 Vite 配置
```

**测试覆盖**：数组定义与错误、64 位回绕、指针越界、事务回滚、循环与 `|` 重检、if/else-if/else、函数、输入输出重定向、指令、字节码编译、`.exe` 打包与原生运行。`npm test` 当前 14/14 通过。

### 参与与致谢

- 语言灵感来自 [Brainfuck](https://en.wikipedia.org/wiki/Brainfuck)，二维数组、回滚条件、函数与系统指令是 NeoX Code 自己的设计。
- 界面与工具链：Electron、CodeMirror 6、Vite、electron-builder、Sharp、png-to-ico。
- 作者主页：[GitHub · Neo-Lau-Zhang](https://github.com/Neo-Lau-Zhang) · [爱发电](https://afdian.com/a/Neo_L_Z) · [哔哩哔哩](https://space.bilibili.com/18399586)

---

## English

**NeoX Code** (`.nxc`) is a Brainfuck-inspired programming language that replaces the one-dimensional tape with a **two-dimensional array**: you move a pointer across a grid of 64-bit signed integers, run looping or branching conditions whose cell writes are rolled back, call functions, and use file/system directives. **NeoX Code Studio** is the bilingual IDE built for it — a syntax-highlighting editor, a step debugger with a floating memory map, a tutorial, and a one-click native Windows `.exe` compiler in one dark-themed desktop app.

> It is not just another Brainfuck editor. Studio ships its own lexer, parser, bytecode compiler, 64-bit VM, C runtime and Windows installer, with a CodeMirror 6 + Electron renderer.

### Download & install

Use the [GitHub Releases page](https://github.com/Neo-Lau-Zhang/NeoX-Code/releases) to download **`NeoX-Code-Studio-Setup-1.0.0.exe`** (NSIS installer, about 117 MB). The installer is intentionally not committed here because it exceeds GitHub's 100 MB file limit; upload the file from `release/` as a release asset when publishing.

| Item | Details |
| --- | --- |
| Platform | Windows 10 / 11, x64 |
| Install mode | Per-user, no administrator rights required; installation directory can be changed |
| Installer language | A language picker appears when setup starts (简体中文 / English). Studio's own interface follows the system language by default and can be switched at the top right |
| Start menu | Creates a **NeoX Code Studio** shortcut |
| File association | Registers `.nxc`; double-click a source file to open it in Studio |
| Uninstall | Removes the app, shortcut and `.nxc` association |

The installer is unsigned, so Windows SmartScreen may show an “Unknown publisher” warning. Verify where the file came from before choosing “Run anyway”.

### What it does

- **A real code editor** — CodeMirror 6 with NeoX Code syntax highlighting, auto-closing `( )`, `[ ]`, `{ }`, tabs with dirty indicators, line numbers, error squiggles, a workspace tree, recent files and seven built-in samples.
- **Run-length Tab expansion** — Type a character from `& * + - ^ \ : ; ~` or a backtick, then a number, then press `Tab`. For example `+9` + `Tab` becomes `+++++++++` immediately.
- **Configurable indentation** — Set indentation from 1 to 8 spaces in Settings (default **4**). `Enter` preserves the current line's indentation. Font size and word wrap are adjustable too.
- **Debugger with breakpoints** — `F6` starts debugging, `F10` steps one instruction, `F7` pauses, `F5` resumes, `Shift+F5` stops. Click the dot beside a line number (or press `F9`) to toggle a breakpoint.
- **Floating memory visualizer** — Highlights the cell under the pointer in real time while debugging. Hold `Ctrl` and turn the mouse wheel to zoom, hold the middle mouse button to pan, and use **Fit** to centre the array. Coordinates, decimal value, character form, step count and array size are shown live.
- **Compile to a standalone `.exe`** — Press `F8` or click **编译为 EXE**, pick a destination, and get a 64-bit Windows executable that needs neither Electron nor Node.js. Studio appends the compiled bytecode to its bundled C runtime stub (`runtime/neox-runtime.exe`).
- **Bilingual UI and tutorial** — Switch the entire interface and the built-in Markdown tutorial between Chinese and English with the top-bar `中 / EN` toggle. Press `F1` to open the tutorial, or read [TUTORIAL.en.md](docs/TUTORIAL.en.md) / [中文教程](docs/TUTORIAL.zh-CN.md) in the repository.
- **Clear feedback** — The console shows standard output, runtime logs, step counts and errors. A stdin bar appears whenever a program executes `:`; standalone compiled executables also read stdin normally.
- **Project links** — The three hollow icons in the lower-left corner open the [GitHub repository](https://github.com/Neo-Lau-Zhang/NeoX-Code), [Afdian](https://afdian.com/a/Neo_L_Z) and [Bilibili](https://space.bilibili.com/18399586).

### Screenshots

The gallery [above](#界面预览) is shared by both languages: run view, debugger with the memory map, built-in tutorial, and the installed build running a sample.

### Quick start

1. Start Studio, then open `hello.nxc` from the sample list on the left or click **新建文件** (New file).
2. Enter this one-line 1D program with four cells:

   ```nxc
   &&&&
   ++++++++[()>++++++++<-]>~
   ```

   Cell 0 is set to 8. The rollback loop adds 8 to cell 1 eight times, and `~` prints `@` (ASCII 64).
3. Press `F5` to run: the console prints `@` and completes in 54 steps. Press `F6` to debug and the floating memory view highlights the active cell. Click the gutter beside a line to add a breakpoint.
4. Press `F8` to open the save dialog and compile to `.exe`. Try `samples/adder.nxc`: compile it, run the output and type `20 22`; it prints `42`.

Type `+65`, then `Tab`, to expand it into 65 plus signs — NeoX Code has no numeric literals.

### Language quick reference

| Syntax | Meaning |
| --- | --- |
| `&&&&&&&&` followed by `********` | Defines an **8 × 8** 2D array: the number of `&` is the width, the number of `*` is the height |
| `&&&&&&&&` | A single `&` row defines an 8-cell **1D array** |
| `<` `>` `^` `\` | Move the pointer left, right, up and down; leaving the array is a runtime error |
| `:` | Read a signed integer or one character into the current cell |
| `;` | Print the current cell in decimal |
| `~` | Print the current cell as ASCII (value modulo 128) |
| `[ ... ]` | Loop with a parenthesised condition: `[ (condition) body ]` |
| `{ ... }` / `$` | If / else-if / else: `{ (condition) body }`, `$ { (condition) body }`, `$ { body }` |
| `@name { ... }` | Define a void function; call it as `@name` or `name` |
| `#`, `//`, `/* ... */` | Line, trailing and block comments |

- **Array definition**: two equal-length rows — `&`s for width and `*`s for height — define a 2D array. A single `&` row alone is 1D; multiple equal-width `&` rows are also accepted as 2D; `*` without `&` is invalid. Every cell starts at `0` and is a signed 64-bit integer (`-2^63` through `2^63-1`) that wraps in two's complement. The pointer starts at `[0, 0]`; `.` returns it there.
- **Loops**: the parentheses are required. `[()>++++++++<-]` runs its body while the current cell is nonzero. Put `|` at the end of the condition — `[ (counter - 5 |) body ]` — to re-evaluate the condition at every `]`. Without `|`, `]` just tests the current cell. Condition writes are transactional: the VM records whether the condition ended nonzero, rolls back every cell write made by the condition, then executes or skips the body. The truth test is always “is the current cell nonzero after the condition?”; an empty `()` tests the current cell directly.
- **If / else**: each branch has its own braces. `{ (condition) body }` runs the body when true. `$ { (condition) body }` is an else-if; `$ { body }` is an unconditional else.
- **Functions**: `@name { ... }` defines a top-level function. Names use ASCII letters and underscores only. Calls may be written `@name` or bare `name`. Recursion is supported up to call depth 10,000.
- **Directives** (one per line): `.` returns to origin; `! path` redirects output to a file (created if missing); `? path` redirects input from a file (missing file is an error); `` ` path `` deletes a file; `%p command` runs the rest as an elevated PowerShell command; `%f path` opens a file with its default application (Notepad if none is associated); `%u URL` opens a URL in the default browser.

> [!WARNING]
> The backtick, `%p`, `%f` and `%u` directives really delete files and launch processes; `%p` requests administrator elevation. Studio does not sandbox programs. Read the source of an unfamiliar `.nxc` or `.exe` before running it.

### Keyboard shortcuts

| Shortcut | Action | Shortcut | Action |
| --- | --- | --- | --- |
| `Ctrl+N` | New file | `F5` | Run; resume when paused in debug |
| `Ctrl+O` | Open file | `Shift+F5` | Stop |
| `Ctrl+S` | Save | `F6` | Start debugging |
| `Ctrl+,` | Settings | `F7` | Pause |
| `F1` | Tutorial | `F8` | Compile to EXE |
| `Esc` | Close the top modal | `F9` | Toggle breakpoint on the current line |
| `Tab` | Expand a symbol + count; otherwise indent | `F10` | Step one instruction |

In the memory window: `Ctrl` + mouse wheel zooms, hold the middle mouse button to pan, and the title-bar buttons fit or close the panel.

### Build from source

**Requirements**: Windows 10/11 x64, [Node.js](https://nodejs.org/) 20.19+ (tested with v26.13.0) and npm. A MinGW-w64 `gcc` is needed only to rebuild the C runtime (RedPanda-Cpp's bundled MinGW works). A prebuilt `runtime/neox-runtime.exe` is committed, so normal development and packaging do not require a C compiler.

```powershell
# 1. Install dependencies
npm install

# 2. Run the core test suite (14 unit/smoke tests)
npm test

# 3. Start Studio in development mode
npm start

# 4. Build the renderer and icons (no C compiler needed)
npm run build

# Optional: rebuild the native C runtime — needs gcc, or set $env:NEOX_GCC='C:\path\to\gcc.exe'
npm run build:runtime

# 5. Package the Windows installer into release/
npm run dist
```

If downloading Electron in `electron-builder` times out on your network, reuse the copy already fetched by `npm install`:

```powershell
npx electron-builder --win nsis --x64 --config.electronDist=node_modules/electron/dist
```

Extra scripts:

```powershell
# Run or compile a .nxc file from the command line
node scripts/nxc.js run samples/hello.nxc
node scripts/nxc.js build samples/adder.nxc -o adder.exe

# Regenerate the seven samples and samples/manifest.json
node scripts/build-samples.js
```

The installer is written to `release/NeoX-Code-Studio-Setup-1.0.0.exe`. Without a code-signing certificate, electron-builder skips signing and prints a notice; this is expected.

### Project layout

```text
NeoX-Code/
├─ build/                   app icons (SVG/PNG/ICO) and installer.nsh uninstall hook
├─ docs/                    Chinese + English tutorials and screenshots
├─ runtime/                 neox-runtime.c and the prebuilt neox-runtime.exe stub
├─ samples/                 seven runnable .nxc samples + bilingual manifest.json
├─ scripts/                 build-icon / build-runtime / build-samples / nxc CLI
├─ src/
│  ├─ core/                 lexer, parser, compiler, bytecode image, executable, VM, runtime-env
│  ├─ main/                 Electron main process, settings store, VM worker
│  ├─ renderer/             HTML/CSS, CodeMirror editor, memory view, Markdown, i18n, app
│  └─ preload.js            context-isolated window.neox bridge
├─ tests/core.test.js       core tests (node:test)
├─ package.json             dependencies, scripts and electron-builder configuration
└─ vite.config.js           renderer build configuration
```

**Test coverage** includes array definitions and errors, 64-bit wrapping, pointer bounds, transactional rollback, loops with `|` re-checks, if/else-if/else, functions, input/output redirection, system directives, bytecode compilation, `.exe` packaging and native execution. `npm test` currently passes 14/14.

### Credits & links

- Language roots in [Brainfuck](https://en.wikipedia.org/wiki/Brainfuck); the 2D grid, transactional conditions, functions and system directives are NeoX Code's own design.
- Built with Electron, CodeMirror 6, Vite, electron-builder, Sharp and png-to-ico.
- Author: [GitHub · Neo-Lau-Zhang](https://github.com/Neo-Lau-Zhang) · [Afdian](https://afdian.com/a/Neo_L_Z) · [Bilibili](https://space.bilibili.com/18399586)

---

<div align="center">
  <sub>MIT License © 2026 Neo-Lau-Zhang · 为好奇心而生的二维语言 / A two-dimensional language made for curiosity.</sub>
</div>
