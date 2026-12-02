/** Comment rules adapted from the Epitech coding style, as checked by scripts/check-comments.ts. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findCommentViolations } from '../scripts/commentRules.js';

function linesOf(text: string): number[] {
  return findCommentViolations('sample.ts', text).map((violation) => violation.line);
}

test('documentation above declarations and in top-level objects is allowed', () => {
  const text = [
    '/** Header. */',
    '/** Doc. */',
    'export function f(): number {',
    '  return 1;',
    '}',
    'const settings = {',
    '  /** Property doc. */',
    '  a: 1, // trailing note outside any function',
    '};',
  ].join('\n');
  assert.deepEqual(linesOf(text), []);
});

test('every file starts with a non-empty block comment describing it', () => {
  assert.deepEqual(linesOf('export const a = 1;\n'), [1]);
  assert.deepEqual(linesOf('// header\nexport const a = 1;\n'), [1]);
  assert.deepEqual(linesOf('/** */\nexport const a = 1;\n'), [1]);
});

test('no comment is allowed inside a function body, whatever its kind or place', () => {
  const header = '/** H. */\n';
  assert.deepEqual(linesOf(`${header}function f() {\n  // inside\n  return 1;\n}\n`), [3]);
  assert.deepEqual(linesOf(`${header}function f() {\n  return 1; // trailing\n}\n`), [3]);
  assert.deepEqual(linesOf(`${header}function f() {\n  g();\n  /* before the brace */\n}\n`), [4]);
  assert.deepEqual(linesOf(`${header}const f = () => /* after the arrow */ 1;\n`), [2]);
  assert.deepEqual(linesOf(`${header}[1].map((x) => {\n  // callback\n  return x;\n});\n`), [3]);
  assert.deepEqual(
    linesOf(`${header}class A {\n  /** ok */\n  m() {\n    /** not ok */\n    return 1;\n  }\n}\n`),
    [5],
  );
  assert.deepEqual(linesOf(`${header}function f() {\n  return { /** doc */ a: 1 };\n}\n`), [3]);
});

test('comment markers inside strings, templates and regular expressions are not comments', () => {
  const text = "/** H. */\nfunction f() {\n  return /\\/\\/ x/.test('a // b') && `c /* d */`;\n}\n";
  assert.deepEqual(linesOf(text), []);
});
