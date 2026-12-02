/** Command-line entry of the comment checker: scans the TypeScript sources and fails on violations. */
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { findCommentViolations, type CommentViolation } from './commentRules.js';

const ROOTS = ['src', 'config', 'test', 'scripts'];
const IGNORED = /(^|\/)(node_modules|fixtures)(\/|$)/;

async function listTypeScriptFiles(root: string): Promise<string[]> {
  const entries = await readdir(root, { recursive: true });
  return entries
    .map((entry) => join(root, entry))
    .filter((path) => path.endsWith('.ts') && !IGNORED.test(path))
    .sort();
}

async function checkFile(path: string): Promise<CommentViolation[]> {
  return findCommentViolations(path, await readFile(path, 'utf8'));
}

const files = (await Promise.all(ROOTS.map(listTypeScriptFiles))).flat();
const violations = (await Promise.all(files.map(checkFile))).flat();
for (const { file, line, message } of violations) console.error(`${file}:${line}: ${message}`);
if (violations.length > 0) {
  console.error(`\n${violations.length} comment rule violation(s) in ${files.length} files.`);
  process.exitCode = 1;
} else {
  console.log(`Comment rules: ${files.length} files checked, no violation.`);
}
