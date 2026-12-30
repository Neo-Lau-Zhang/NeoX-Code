#!/usr/bin/env node
/*
 * Generate the bundled .nxc sample programs and samples/manifest.json.
 *
 * NeoX Code has no numeric literals: `+42` is not valid source. The editor's
 * Tab run-length shortcut expands it while typing. Here we generate the same
 * expanded text with rep(), so the samples stay readable in this script and
 * valid in the language.
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const OUT = path.join(__dirname, '..', 'samples');
const repeat = (ch, n) => ch.repeat(n);

const samples = [];

function add(id, titleZh, titleEn, descriptionZh, descriptionEn, type, code) {
  samples.push({
    id,
    title: { zh: titleZh, en: titleEn },
    description: { zh: descriptionZh, en: descriptionEn },
    file: `${id}.nxc`,
    type,
    code: code.replace(/^\n/, '').replace(/\s+$/, '') + '\n'
  });
}

// ---------------------------------------------------------------------------
add('hello', '你好，世界！', 'Hello, World!', '经典循环与 ASCII 输出：打印 Hello World!。', 'Classic loops and ASCII output: print Hello World!.', 'classic', `
/*
 * Hello, World! — classic tape logic on an 8 x 8 array.
 *
 *   [() ... ]   open a loop whose condition is "current cell != 0"
 *   >           move the pointer one cell right
 *   ~           print the current cell as ASCII (value mod 128)
 *
 * This is the familiar Brainfuck Hello World shape, translated to
 * NeoX Code's [()...] loop syntax and ~ character output.
 */
&&&&&&&&
********

++++++++[()>++++[()>++>+++>+++>+<<<<-]>+>+>->>+[()<]<-]>>~>---~+++++++~~+++~>>~<-~<~+++~------~--------~>>+~>++~
`);

// ---------------------------------------------------------------------------
add('adder', '两数相加', 'Add two numbers', '从终端读取两个 64 位整数并输出它们的和。', 'Read two signed 64-bit integers and print their sum.', 'input', `
/*
 * Add two signed 64-bit numbers.
 *
 *   :  read an integer into the current cell
 *   <  >  move left / right
 *   ;  print the current cell as a decimal number
 *
 * Try input:  20 22      Output:  42
 */
&&&&&&&&

:               # cell 0 = first number
> :             # cell 1 = second number
[() < + > -]    # move all of cell 1 into cell 0, then cell 1 is zero
< ;             # print cell 0 (the sum)
>> ${repeat('+', 10)} ~   # newline
`);

// ---------------------------------------------------------------------------
add('countdown', '倒计时', 'Countdown', '输入 n，打印 n 到 1，每个数字后带一个空格。', 'Read n and print n down to 1, each followed by a space.', 'loop', `
/*
 * Countdown.
 * Input an integer n, for example 5. Output: "5 4 3 2 1 " then a newline.
 *
 * The loop condition is empty, so it tests the current cell (the number).
 * The body prints the number and a space, moves back and decreases it.
 */
&&&&&&&&
********

:                       # cell 0 = n
> ${repeat('+', 32)}    # cell 1 = 32 (space), set up once before the loop
<                       # back to cell 0
[()
  ;                     # print n
  > ~                   # print the space stored in cell 1
  < -                   # back to n, decrement
]
>> ${repeat('+', 10)} ~    # cell 2 = 10 (newline), print it as a character
`);

// ---------------------------------------------------------------------------
add('matrix', '二维矩阵漫步', '2D matrix walk', '用 < > 和反斜杠在两个维度上移动，输出一个 3x3 方阵。', 'Move on both axes with < > and backslash to print a 3 x 3 matrix.', '2d', `
/*
 * Walk a 2D array and print a 3 x 3 matrix:
 *   1 2 3
 *   4 5 6
 *   7 8 9
 *
 * Each row prints three numbers and a space. Rows are independent sets of
 * cells, so every row is filled with its own values. Then the pointer
 * travels left three cells and down one row with \\.
 */
&&&&&&&&
********

# Row y=0: fill 1, 2, 3 and a space in column 3
+ ; > ++ ; > +++ ; > ${repeat('+', 32)} ~
< < < \\

# Row y=1: fill 4, 5, 6 and a space in column 3
${repeat('+', 4)} ; > ${repeat('+', 5)} ; > ${repeat('+', 6)} ; > ${repeat('+', 32)} ~
< < < \\

# Row y=2: fill 7, 8, 9 and a space in column 3
${repeat('+', 7)} ; > ${repeat('+', 8)} ; > ${repeat('+', 9)} ; > ${repeat('+', 32)} ~
< < < \\

# Fourth row, first column: newline
${repeat('+', 10)} ~
`);

// ---------------------------------------------------------------------------
add('branching', '条件分支', 'If / else', '输入一个整数：非零输出 N，零输出 Z。', 'Read an integer: print N when nonzero, Z when zero.', 'condition', `
/*
 * Read one integer. Print "N" when it is nonzero, "Z" when it is zero.
 *
 *   { (condition) body } $ { else body }
 *
 * An empty condition () tests the value already in the current cell.
 */
&&&&

:                       # cell 0 = n
{
  ( )                   # if current cell != 0
  > ${repeat('+', 78)} ~       # cell 1 = 'N'
}
$ {                     # else
  > ${repeat('+', 90)} ~       # cell 1 = 'Z'
}
> ${repeat('+', 10)} ~        # cell 2 = '\\n'
`);

// ---------------------------------------------------------------------------
add('compare42', '与 42 比较', 'Compare with 42', '演示 else-if：判断输入是否等于 42。', 'A compare-and-branch example: is the input equal to 42?', 'condition', `
/*
 * Read one integer. Print "Y" when it is 42, otherwise print "N".
 *
 * A parenthesised condition may change cells while it computes its answer,
 * but every cell write is rolled back before the branch runs. The condition
 * is true when the current cell is nonzero AFTER those temporary operations.
 */
&&&&&&&&
********

:                       # cell 0 = n
{
  ( ${repeat('-', 42)} )       # n - 42 != 0  ->  n is not 42
  > ${repeat('+', 78)} ~       # 'N'
}
$ {
  ( )                   # else-if: reached only when n == 42
  > ${repeat('+', 89)} ~       # 'Y'
}
> ${repeat('+', 10)} ~        # newline
`);

// ---------------------------------------------------------------------------
add('recheck_loop', '用 | 重新检查循环条件', 'Loop recheck with |', '演示括号内的 |：在 ] 时重新计算条件。', 'Use the bar inside a loop condition to re-evaluate it at every closing bracket.', 'loop', `
/*
 * The vertical bar inside ( ... | ) asks the loop to re-evaluate its
 * parenthesised condition at every ']'. The condition below tests
 * "counter - 5 != 0". Its subtraction is rolled back, then the body runs.
 * The result is printed from the body: 12345
 */
&&&&

+++++ >                 # cell 0 = 5 (limit); move to cell 1 (counter = 0)
[( ${repeat('-', 5)} | ) + ; ]  # condition: counter - 5 != 0
> ${repeat('+', 10)} ~        # newline in cell 2
`);

// ---------------------------------------------------------------------------
fs.mkdirSync(OUT, { recursive: true });
const manifest = [];
for (const sample of samples) {
  fs.writeFileSync(path.join(OUT, sample.file), sample.code, 'utf8');
  manifest.push({
    id: sample.id,
    file: sample.file,
    title: sample.title,
    description: sample.description
  });
}
fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
console.log(`Generated ${samples.length} samples in ${OUT}`);
