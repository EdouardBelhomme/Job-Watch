/**
 * Comment rules adapted from the Epitech C coding style: every file starts with a header comment
 * describing it, and no comment appears inside a function body. Documentation belongs above
 * declarations, as JSDoc, and only where it says something the code cannot.
 */
import ts from 'typescript';

export interface CommentViolation {
  file: string;
  line: number;
  message: string;
}

interface Span {
  start: number;
  end: number;
}

function functionBodyOf(node: ts.Node): ts.Node | undefined {
  const withBody =
    ts.isFunctionDeclaration(node) ||
    ts.isFunctionExpression(node) ||
    ts.isArrowFunction(node) ||
    ts.isMethodDeclaration(node) ||
    ts.isConstructorDeclaration(node) ||
    ts.isGetAccessorDeclaration(node) ||
    ts.isSetAccessorDeclaration(node) ||
    ts.isClassStaticBlockDeclaration(node);
  return withBody ? node.body : undefined;
}

function isJsDocNode(node: ts.Node): boolean {
  return node.kind >= ts.SyntaxKind.FirstJSDocNode && node.kind <= ts.SyntaxKind.LastJSDocNode;
}

/** The full start of an expression body also covers a comment placed right after the arrow. */
function collectBodies(sourceFile: ts.SourceFile): Span[] {
  const bodies: Span[] = [];
  const visit = (node: ts.Node): void => {
    const body = functionBodyOf(node);
    if (body) bodies.push({ start: body.getFullStart(), end: body.getEnd() });
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return bodies;
}

/**
 * Every comment is either trailing trivia of a token, on the same line, or leading trivia of the
 * next one. Walking every token through `getChildren` keeps regular expressions and templates
 * out of the way, since the parser already classified them.
 */
function collectComments(sourceFile: ts.SourceFile): ts.CommentRange[] {
  const text = sourceFile.getFullText();
  const byPosition = new Map<number, ts.CommentRange>();
  const visit = (node: ts.Node): void => {
    if (isJsDocNode(node)) return;
    const ranges = [
      ...(ts.getLeadingCommentRanges(text, node.getFullStart()) ?? []),
      ...(ts.getTrailingCommentRanges(text, node.getEnd()) ?? []),
    ];
    for (const range of ranges) byPosition.set(range.pos, range);
    for (const child of node.getChildren(sourceFile)) visit(child);
  };
  visit(sourceFile);
  return [...byPosition.values()].sort((a, b) => a.pos - b.pos);
}

function lineOf(sourceFile: ts.SourceFile, position: number): number {
  return sourceFile.getLineAndCharacterOfPosition(position).line + 1;
}

function checkHeader(sourceFile: ts.SourceFile, comments: ts.CommentRange[]): CommentViolation[] {
  const text = sourceFile.getFullText();
  const first = comments[0];
  const atTop = first !== undefined && text.slice(0, first.pos).trim() === '';
  const described =
    atTop &&
    text.startsWith('/**', first.pos) &&
    text.slice(first.pos + 3, first.end - 2).trim() !== '';
  if (described) return [];
  return [
    {
      file: sourceFile.fileName,
      line: 1,
      message: 'missing file header comment (/** … */ describing the file)',
    },
  ];
}

export function findCommentViolations(fileName: string, text: string): CommentViolation[] {
  const sourceFile = ts.createSourceFile(
    fileName,
    text,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  const comments = collectComments(sourceFile);
  const bodies = collectBodies(sourceFile);
  const inside = comments.filter((comment) =>
    bodies.some((body) => comment.pos >= body.start && comment.end <= body.end),
  );
  const violations = inside.map((comment) => ({
    file: fileName,
    line: lineOf(sourceFile, comment.pos),
    message: 'comment inside a function body: move it above the declaration or into the code',
  }));
  return [...checkHeader(sourceFile, comments), ...violations];
}
