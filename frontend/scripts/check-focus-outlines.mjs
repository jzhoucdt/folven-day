// Static accessibility guard (WCAG 2.2 SC 2.4.7 / F78):
// Rejects bare `outline-none`, `focus:outline-none`, and CSS `outline: none` / `outline: 0`
// unless paired with an approved `.fv-focus-ring` / `focus-visible:` replacement, scoped to
// `:focus:not(:focus-visible)`, or explicitly allowlisted as a programmatic `tabIndex={-1}` container.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, relative, sep } from 'node:path';
import postcss from 'postcss';

const defaultDir = fileURLToPath(new URL('../src', import.meta.url));
const rootDir = process.argv[2] ? process.argv[2] : defaultDir;

// Explicit allowlist for programmatic focus targets (tabIndex={-1}) such as modal/sheet containers and detail headings.
const TABINDEX_NEG1_ALLOWLIST = new Set([
  'components/HalfSheet.tsx',
  'components/DateTimeRangeSheet.tsx',
  'features/settings/components/SettingsDetailHeader.tsx',
]);

const OUTLINE_CLASS_RE = /\b(?:focus:|focus-visible:)?outline-none\b/;
const LOW_ALPHA_RING_RE = /focus-visible:ring-\[color:color-mix\([^)]*_(?:[1-3]?\d|40)%,transparent\)\]/;
const APPROVED_REPLACEMENT_RE = /\bfv-focus-ring\b|\bfocus-visible:(?:ring-|outline-)/;

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      if (entry === '__tests__' || entry === 'node_modules') continue;
      walk(full, out);
    } else if (/\.(?:tsx?|css)$/.test(entry) && !/\.(?:test|spec)\.[a-z]+$/i.test(entry)) {
      out.push(full);
    }
  }
  return out;
}

function normalizeRel(filePath) {
  return relative(rootDir, filePath).split(sep).join('/');
}

const violations = [];
const files = walk(rootDir);

for (const file of files) {
  const rel = normalizeRel(file);
  const content = readFileSync(file, 'utf8');

  if (file.endsWith('.css')) {
    const root = postcss.parse(content, { from: file });
    root.walkDecls((decl) => {
      if (decl.prop.toLowerCase() !== 'outline') return;
      const val = decl.value.trim().toLowerCase();
      if (val !== 'none' && val !== '0') return;
      const parentSelector = decl.parent && decl.parent.type === 'rule' ? decl.parent.selector : '';
      const selectors = parentSelector.split(',').map((s) => s.trim()).filter(Boolean);
      const isMouseOnly = selectors.length > 0 && selectors.every((s) => s.includes(':not(:focus-visible)'));
      if (!isMouseOnly) {
        const line = decl.source?.start?.line ?? 1;
        violations.push(`${rel}:${line}: disallowed CSS "${decl.prop}: ${decl.value}" in "${parentSelector || '?'}" without :not(:focus-visible) scoping`);
      }
    });
    continue;
  }

  const lines = content.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!OUTLINE_CLASS_RE.test(line)) continue;

    // Check explicit programmatic tabIndex={-1} container allowlist
    if (TABINDEX_NEG1_ALLOWLIST.has(rel)) {
      const context = lines.slice(Math.max(0, i - 3), i + 1).join('\n');
      if (/tabIndex=\{-1\}/.test(context)) continue;
    }

    // Check if paired with an approved focus-visible replacement (excluding low-alpha color-mix rings)
    const hasApprovedReplacement =
      APPROVED_REPLACEMENT_RE.test(line) &&
      !LOW_ALPHA_RING_RE.test(line) &&
      !/focus-visible:outline-none/.test(line);

    if (!hasApprovedReplacement) {
      violations.push(`${rel}:${i + 1}: bare outline suppression without approved .fv-focus-ring or high-contrast focus-visible replacement`);
    }
  }
}

if (violations.length > 0) {
  console.error(`Focus outline guard failed with ${violations.length} violation(s):`);
  for (const v of violations) console.error(`  ${v}`);
  process.exit(1);
}

console.log(`Focus outline guard passed (${files.length} files scanned, 0 violations).`);
