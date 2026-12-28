// Reject outline suppression unless the same control has a visible keyboard-focus replacement.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, relative, sep } from 'node:path';
import postcss from 'postcss';
import selectorParser from 'postcss-selector-parser';
import ts from 'typescript';

const rootDir = process.argv[2] || fileURLToPath(new URL('../src', import.meta.url));
const TABINDEX_NEG1_ALLOWLIST = new Set([
  'components/HalfSheet.tsx',
  'components/DateTimeRangeSheet.tsx',
  'features/settings/components/SettingsDetailHeader.tsx',
]);
const violations = [];

function walk(dir, files = []) {
  for (const entry of readdirSync(dir)) {
    const fullPath = join(dir, entry);
    if (statSync(fullPath).isDirectory()) {
      if (entry !== '__tests__' && entry !== 'node_modules') walk(fullPath, files);
    } else if (/\.(?:tsx?|css)$/.test(entry) && !/\.(?:test|spec)\.[a-z]+$/i.test(entry)) {
      files.push(fullPath);
    }
  }
  return files;
}

function approvedFocusClasses(classes) {
  if (classes.includes('fv-focus-ring')) return true;
  if (classes.some((value) => /^focus-visible:ring-(?:0|none)(?:\/.*)?$/.test(value))) return false;
  if (classes.some((value) => /^focus-visible:outline-(?:none|0)$/.test(value))) return false;
  return classes.some((value) => /^focus-visible:ring-(?:[1-9]\d*(?:\/.*)?|\[[^\]]+\])$/.test(value))
    || classes.some((value) => /^focus-visible:outline-(?:[1-9]\d*|\[[^\]]+\])$/.test(value));
}

function classNamesFromJsxAttribute(attribute) {
  if (!attribute.initializer) return '';
  if (ts.isStringLiteral(attribute.initializer)) return attribute.initializer.text;
  if (!ts.isJsxExpression(attribute.initializer) || !attribute.initializer.expression) return '';
  const expression = attribute.initializer.expression;
  if (ts.isStringLiteral(expression) || ts.isNoSubstitutionTemplateLiteral(expression)) return expression.text;
  if (!ts.isTemplateExpression(expression)) return '';
  return [expression.head.text, ...expression.templateSpans.map((span) => span.literal.text)].join(' ');
}

function checkTsx(filePath, sourceText, relativePath) {
  const sourceFile = ts.createSourceFile(filePath, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  function visit(node) {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const classAttribute = node.attributes.properties.find(
        (attribute) => ts.isJsxAttribute(attribute) && attribute.name.getText(sourceFile) === 'className',
      );
      if (classAttribute && ts.isJsxAttribute(classAttribute)) {
        const classes = classNamesFromJsxAttribute(classAttribute).split(/\s+/).filter(Boolean);
        const suppressesOutline = classes.some((value) => /^(?:focus:|focus-visible:)?outline-none$/.test(value));
        if (suppressesOutline) {
          const hasTabIndexNeg1 = node.attributes.properties.some(
            (attribute) => ts.isJsxAttribute(attribute)
              && attribute.name.getText(sourceFile) === 'tabIndex'
              && attribute.initializer?.getText(sourceFile) === '{-1}',
          );
          if (!(TABINDEX_NEG1_ALLOWLIST.has(relativePath) && hasTabIndexNeg1) && !approvedFocusClasses(classes)) {
            const { line } = sourceFile.getLineAndCharacterOfPosition(classAttribute.getStart(sourceFile));
            violations.push(`${relativePath}:${line + 1}: outline suppression without a visible keyboard-focus replacement`);
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
}

function hasMouseOnlyFocusScope(selector) {
  try {
    let allSelectorsAreMouseOnly = true;
    selectorParser((selectors) => {
      selectors.each((current) => {
        const focusNodes = [];
        const notNodes = [];
        current.walkPseudos((pseudo) => {
          if (pseudo.value === ':focus') focusNodes.push(pseudo);
          if (pseudo.value === ':not') notNodes.push(pseudo);
        });
        const scoped = focusNodes.some((focus) =>
          notNodes.some((not) => not.parent === focus.parent
            && !focus.parent.nodes.slice(
              Math.min(focus.parent.nodes.indexOf(focus), focus.parent.nodes.indexOf(not)) + 1,
              Math.max(focus.parent.nodes.indexOf(focus), focus.parent.nodes.indexOf(not)),
            ).some((node) => node.type === 'combinator')
            && not.nodes?.some((group) => group.nodes.some(
              (part) => part.type === 'pseudo' && part.value === ':focus-visible',
            ))),
        );
        if (!scoped) allSelectorsAreMouseOnly = false;
      });
    }).processSync(selector);
    return allSelectorsAreMouseOnly;
  } catch {
    return false;
  }
}

for (const filePath of walk(rootDir)) {
  const relativePath = relative(rootDir, filePath).split(sep).join('/');
  const sourceText = readFileSync(filePath, 'utf8');
  if (!filePath.endsWith('.css')) {
    checkTsx(filePath, sourceText, relativePath);
    continue;
  }
  const root = postcss.parse(sourceText, { from: filePath });
  root.walkDecls('outline', (declaration) => {
    if (!/^(?:none|0)$/i.test(declaration.value.trim())) return;
    const selector = declaration.parent?.type === 'rule' ? declaration.parent.selector : '';
    if (!selector || !hasMouseOnlyFocusScope(selector)) {
      violations.push(`${relativePath}:${declaration.source?.start?.line ?? 1}: outline suppression outside a :focus:not(:focus-visible) rule`);
    }
  });
}

if (violations.length) {
  console.error(`Focus outline guard failed with ${violations.length} violation(s):`);
  for (const violation of violations) console.error(`  ${violation}`);
  process.exit(1);
}

console.log(`Focus outline guard passed (${walk(rootDir).length} files scanned, 0 violations).`);
