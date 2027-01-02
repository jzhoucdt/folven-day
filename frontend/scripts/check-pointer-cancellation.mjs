// Reject JSX onMouseDown handlers that invoke action callbacks directly instead of deferring to up-event activation (WCAG 2.2 SC 2.5.2).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const rootDir = process.argv[2] || fileURLToPath(new URL('../src', import.meta.url));
const ALLOWED_EVENT_METHODS = new Set(['preventDefault', 'stopPropagation']);
const ALLOWED_DOM_QUERY_METHODS = new Set(['closest', 'contains', 'matches']);
const violations = [];

function walk(dir, files = []) {
  for (const entry of readdirSync(dir)) {
    const fullPath = join(dir, entry);
    if (statSync(fullPath).isDirectory()) {
      if (entry !== '__tests__' && entry !== 'node_modules') walk(fullPath, files);
    } else if (/\.tsx?$/.test(entry) && !/\.(?:test|spec)\.[a-z]+$/i.test(entry)) {
      files.push(fullPath);
    }
  }
  return files;
}

function unwrapExpression(node) {
  let current = node;
  while (
    ts.isParenthesizedExpression(current)
    || ts.isAsExpression(current)
    || ts.isNonNullExpression(current)
    || ts.isSatisfiesExpression(current)
    || ts.isTypeAssertionExpression(current)
    || ts.isVoidExpression(current)
  ) {
    current = current.expression;
  }
  return current;
}

function isEventMethodCall(expr, eventParamName) {
  const node = unwrapExpression(expr);
  if (!eventParamName || !ts.isCallExpression(node)) return false;
  const callee = unwrapExpression(node.expression);
  if (!ts.isPropertyAccessExpression(callee)) return false;
  const target = unwrapExpression(callee.expression);
  return ts.isIdentifier(target)
    && target.text === eventParamName
    && ALLOWED_EVENT_METHODS.has(callee.name.text);
}

function isAllowedRefTrackingExpression(expr, eventParamName) {
  const node = unwrapExpression(expr);
  if (!ts.isBinaryExpression(node) || node.operatorToken.kind !== ts.SyntaxKind.EqualsToken) {
    return false;
  }
  const lhs = unwrapExpression(node.left);
  if (!ts.isPropertyAccessExpression(lhs) || lhs.name.text !== 'current') {
    return false;
  }

  let safe = true;
  function inspectRhs(child) {
    if (!safe) return;
    if (ts.isCallExpression(child)) {
      const callee = unwrapExpression(child.expression);
      const isAllowedDomQuery = ts.isPropertyAccessExpression(callee)
        && ALLOWED_DOM_QUERY_METHODS.has(callee.name.text)
        && referencesEventParam(callee.expression, eventParamName);
      if (!isAllowedDomQuery) {
        safe = false;
        return;
      }
    }
    ts.forEachChild(child, inspectRhs);
  }
  inspectRhs(node.right);
  return safe;
}

function referencesEventParam(expr, eventParamName) {
  if (!eventParamName) return false;
  let found = false;
  function visit(node) {
    if (found) return;
    if (ts.isIdentifier(node) && node.text === eventParamName) {
      found = true;
      return;
    }
    ts.forEachChild(node, visit);
  }
  visit(expr);
  return found;
}

function isAllowedHandlerExpression(expr, eventParamName) {
  return isEventMethodCall(expr, eventParamName)
    || isAllowedRefTrackingExpression(expr, eventParamName);
}

function isAllowedMouseDownHandler(initializer) {
  if (!initializer || !ts.isJsxExpression(initializer) || !initializer.expression) return true;
  const expr = unwrapExpression(initializer.expression);

  if (expr.kind === ts.SyntaxKind.UndefinedKeyword || expr.kind === ts.SyntaxKind.NullKeyword) {
    return true;
  }

  if (!ts.isArrowFunction(expr) && !ts.isFunctionExpression(expr)) {
    return false;
  }

  const firstParam = expr.parameters[0];
  const eventParamName = firstParam && ts.isIdentifier(firstParam.name) ? firstParam.name.text : null;

  if (!ts.isBlock(expr.body)) {
    return isAllowedHandlerExpression(expr.body, eventParamName);
  }

  for (const statement of expr.body.statements) {
    if (ts.isEmptyStatement(statement)) continue;
    if (ts.isReturnStatement(statement)) {
      if (!statement.expression) continue;
      if (!isAllowedHandlerExpression(statement.expression, eventParamName)) return false;
      continue;
    }
    if (ts.isExpressionStatement(statement)) {
      if (!isAllowedHandlerExpression(statement.expression, eventParamName)) return false;
      continue;
    }
    return false;
  }

  return true;
}

function checkFile(filePath, sourceText, relativePath) {
  const sourceFile = ts.createSourceFile(filePath, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  function visit(node) {
    if (ts.isJsxAttribute(node) && node.name.getText(sourceFile) === 'onMouseDown') {
      if (!isAllowedMouseDownHandler(node.initializer)) {
        const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
        violations.push(
          `${relativePath}:${line + 1}: onMouseDown must only call preventDefault()/stopPropagation() or track ref state; use onClick or useBackdropDismiss for actions`,
        );
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
}

const files = walk(rootDir);
for (const filePath of files) {
  const relativePath = relative(rootDir, filePath).split(sep).join('/');
  const sourceText = readFileSync(filePath, 'utf8');
  checkFile(filePath, sourceText, relativePath);
}

if (violations.length) {
  console.error(`Pointer cancellation guard failed with ${violations.length} violation(s):`);
  for (const violation of violations) console.error(`  ${violation}`);
  process.exit(1);
}

console.log(`Pointer cancellation guard passed (${files.length} files scanned, 0 violations).`);
