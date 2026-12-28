// Post-build guard for legacy WebViews (Chrome 83-110 / Safari 14-16.1):
// - no @layer rules
// - no :where() selectors
// - every non-transparent color-mix() declaration has a non-transparent fallback before it
// - every dvh declaration has a preceding vh declaration for the same property
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import postcss from 'postcss';

const dir = process.argv[2] ? resolve(process.argv[2]) : fileURLToPath(new URL('../dist/assets/', import.meta.url));
let failed = false;

function guardedBySupportsColorMix(node) {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (parent.type === 'atrule' && parent.name === 'supports' && parent.params.includes('color-mix(')) return parent;
  }
  return null;
}

function hasUnescapedWhere(selector) {
  if (selector.includes(':not(#\\#)')) return false;
  for (let i = selector.indexOf(':where('); i !== -1; i = selector.indexOf(':where(', i + 1)) {
    if (i === 0 || selector.charAt(i - 1) !== '\\') return true;
  }
  return false;
}

function isTransparentColorMix(value) {
  const match = /color-mix\(([^)]*)\)/i.exec(value);
  if (!match) return false;
  const inner = match[1];
  const parts = inner.split(',').slice(1).map((p) => p.trim());
  if (parts.length < 2) return false;
  // Fully transparent only if both operands are transparent, or the non-transparent operand has 0% weight.
  const isZeroOrTransparent = (part) => /^transparent\b/i.test(part) || /\b0(?:\.0+)?%\b/.test(part);
  return parts.every(isZeroOrTransparent);
}

const cssFiles = readdirSync(dir).filter((file) => file.endsWith('.css'));
const hasCascadeBump = [];
for (const name of cssFiles) {
  const raw = readFileSync(join(dir, name), 'utf8');
  if (raw.includes(':not(#\\#)')) hasCascadeBump.push(name);
  const root = postcss.parse(raw);
  let layers = 0, mixes = 0, covered = 0, custom = 0, supportsGuarded = 0, dvhTotal = 0;
  const bare = [];
  const transparentFallbacks = [];
  const whereSelectors = [];
  const bareDvh = [];

  root.walkAtRules('layer', () => { layers++; });

  root.walkRules((rule) => {
    if (hasUnescapedWhere(rule.selector)) {
      whereSelectors.push(rule.selector);
    }
  });

  root.walkDecls((decl) => {
    if (!decl.prop.startsWith('--') && decl.prop !== 'content' && /\d+(?:\.\d+)?dvh\b/i.test(decl.value)) {
      dvhTotal++;
      const siblings = decl.parent.nodes;
      const before = siblings.slice(0, siblings.indexOf(decl));
      const hasVhFallback = before.some(
        (node) => node.type === 'decl' && node.prop === decl.prop && !/\d+(?:\.\d+)?dvh\b/i.test(node.value) && /\d+(?:\.\d+)?vh\b/i.test(node.value),
      );
      if (!hasVhFallback) {
        bareDvh.push(`${decl.parent.selector ?? '?'} { ${decl.prop}: ${decl.value.slice(0, 80)} }`);
      }
    }

    if (!decl.value.includes('color-mix(')) return;
    if (decl.prop.startsWith('--')) { custom++; return; }

    const supportsAtRule = guardedBySupportsColorMix(decl);
    if (supportsAtRule) {
      supportsGuarded++;
      if (!isTransparentColorMix(decl.value)) {
        const prev = supportsAtRule.prev();
        if (prev && prev.type === 'rule' && prev.selector === decl.parent.selector) {
          const prevDecl = prev.nodes.find((node) => node.type === 'decl' && node.prop === decl.prop);
          if (prevDecl && /^transparent$/i.test(prevDecl.value.trim())) {
            transparentFallbacks.push(`${decl.parent.selector ?? '?'} { ${decl.prop}: transparent -> ${decl.value.slice(0, 80)} }`);
          }
        }
      }
      return;
    }

    mixes++;
    const siblings = decl.parent.nodes;
    const before = siblings.slice(0, siblings.indexOf(decl));
    const fallbackDecls = before.filter((node) => node.type === 'decl' && node.prop === decl.prop && !node.value.includes('color-mix('));
    if (fallbackDecls.length === 0) {
      bare.push(`${decl.parent.selector ?? '?'} { ${decl.prop}: ${decl.value.slice(0, 80)} }`);
      return;
    }
    const lastFallback = fallbackDecls[fallbackDecls.length - 1];
    if (!isTransparentColorMix(decl.value) && /^transparent$/i.test(lastFallback.value.trim())) {
      transparentFallbacks.push(`${decl.parent.selector ?? '?'} { ${decl.prop}: transparent -> ${decl.value.slice(0, 80)} }`);
      return;
    }
    covered++;
  });

  console.log(
    `${name}: @layer=${layers} :where=${whereSelectors.length} color-mix(unguarded)=${mixes} withFallback=${covered} transparentFallbacks=${transparentFallbacks.length} supportsGuarded=${supportsGuarded} customProps=${custom} dvh=${dvhTotal} bareDvh=${bareDvh.length}`,
  );
  for (const line of bare.slice(0, 25)) console.log('  NO FALLBACK ' + line);
  for (const line of transparentFallbacks.slice(0, 25)) console.log('  TRANSPARENT FALLBACK ' + line);
  for (const line of whereSelectors.slice(0, 25)) console.log('  WHERE SELECTOR ' + line);
  for (const line of bareDvh.slice(0, 25)) console.log('  BARE DVH ' + line);

  if (layers > 0 || bare.length > 0 || transparentFallbacks.length > 0 || whereSelectors.length > 0 || bareDvh.length > 0) {
    failed = true;
  }
}

if (hasCascadeBump.length > 0 && cssFiles.length > hasCascadeBump.length) {
  console.error(`Split CSS cascade-layers mismatch: bumped=[${hasCascadeBump.join(', ')}], all=[${cssFiles.join(', ')}]`);
  failed = true;
}
if (failed) {
  console.error('Legacy CSS guard failed.');
  process.exit(1);
}
