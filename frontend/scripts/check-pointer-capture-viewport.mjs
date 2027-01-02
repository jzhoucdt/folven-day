// Static guard for mobile touch reliability:
// 1. Block raw setPointerCapture / releasePointerCapture calls outside src/utils/pointerCapture.ts.
// 2. Verify frontend/index.html declares viewport-fit=cover in its viewport meta tag.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

function parseArgs(argv) {
  let srcDir = fileURLToPath(new URL('../src', import.meta.url));
  let htmlPath = fileURLToPath(new URL('../index.html', import.meta.url));
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--src' && argv[i + 1]) {
      srcDir = resolve(argv[++i]);
    } else if (arg === '--html' && argv[i + 1]) {
      htmlPath = resolve(argv[++i]);
    }
  }
  return { srcDir, htmlPath };
}

const ALLOWED_HELPER = 'utils/pointerCapture.ts';
const RAW_CAPTURE_RE = /(?:\.|\[['"`])(?:setPointerCapture|releasePointerCapture)(?:['"`]\])?\s*\(/g;

function walk(dir, files = []) {
  for (const entry of readdirSync(dir)) {
    const fullPath = join(dir, entry);
    if (statSync(fullPath).isDirectory()) {
      if (entry !== '__tests__' && entry !== 'node_modules') walk(fullPath, files);
    } else if (/\.(?:[cm]?[jt]sx?)$/.test(entry) && !/\.(?:test|spec)\.[a-z]+$/i.test(entry)) {
      files.push(fullPath);
    }
  }
  return files;
}

// Strip comments while preserving newlines so line numbers remain accurate.
function stripComments(source) {
  let out = '';
  let i = 0;
  const len = source.length;
  while (i < len) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === '/' && next === '/') {
      while (i < len && source[i] !== '\n') i += 1;
    } else if (ch === '/' && next === '*') {
      i += 2;
      while (i < len && !(source[i] === '*' && source[i + 1] === '/')) {
        if (source[i] === '\n') out += '\n';
        i += 1;
      }
      i += 2;
    } else {
      out += ch;
      i += 1;
    }
  }
  return out;
}

function lineNumberAt(text, index) {
  let line = 1;
  for (let i = 0; i < index; i += 1) {
    if (text[i] === '\n') line += 1;
  }
  return line;
}

function checkViewportMeta(htmlPath, violations) {
  let html;
  try {
    html = readFileSync(htmlPath, 'utf8');
  } catch (err) {
    violations.push(`${htmlPath}: unable to read HTML entry point (${err instanceof Error ? err.message : String(err)})`);
    return;
  }
  const metaTags = html.match(/<meta\b[^>]*>/gi) ?? [];
  const viewportTag = metaTags.find((tag) => /\bname\s*=\s*["']viewport["']/i.test(tag));
  if (!viewportTag) {
    violations.push(`${htmlPath}: missing <meta name="viewport"> tag`);
    return;
  }
  const contentMatch = /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(viewportTag);
  const content = contentMatch?.[1] ?? contentMatch?.[2] ?? '';
  if (!/(?:^|[,\s])viewport-fit\s*=\s*cover(?=$|[,\s])/i.test(content)) {
    violations.push(`${htmlPath}: <meta name="viewport"> content must include viewport-fit=cover (found: "${content}")`);
  }
}

const { srcDir, htmlPath } = parseArgs(process.argv.slice(2));
const files = walk(srcDir);
const violations = [];

for (const filePath of files) {
  const relativePath = relative(srcDir, filePath).split(sep).join('/');
  if (relativePath === ALLOWED_HELPER) continue;
  const source = stripComments(readFileSync(filePath, 'utf8'));
  RAW_CAPTURE_RE.lastIndex = 0;
  for (let match = RAW_CAPTURE_RE.exec(source); match !== null; match = RAW_CAPTURE_RE.exec(source)) {
    const line = lineNumberAt(source, match.index);
    violations.push(
      `${relativePath}:${line}: raw pointer capture call "${match[0].trim()}" outside ${ALLOWED_HELPER}; use safeSetPointerCapture / safeReleasePointerCapture`,
    );
  }
}

checkViewportMeta(htmlPath, violations);

if (violations.length > 0) {
  console.error(`Pointer capture & viewport guard failed with ${violations.length} violation(s):`);
  for (const violation of violations) console.error(`  ${violation}`);
  process.exit(1);
}

console.log(`Pointer capture & viewport guard passed (${files.length} files scanned, viewport-fit=cover verified).`);
