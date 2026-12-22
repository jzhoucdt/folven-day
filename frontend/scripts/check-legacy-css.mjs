// Post-build guard for legacy WebViews (Chrome 88-110): no @layer, and every color-mix() declaration has a plain fallback before it.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import postcss from 'postcss';

const dir = fileURLToPath(new URL(process.argv[2] ? 'file:///' + process.argv[2].replace(/\\/g, '/') + '/' : '../dist/assets/', import.meta.url));
let failed = false;

function guarded(node) {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (parent.type === 'atrule' && parent.name === 'supports' && parent.params.includes('color-mix(')) return true;
  }
  return false;
}

const cssFiles = readdirSync(dir).filter((file) => file.endsWith('.css'));
const hasCascadeBump = [];
for (const name of cssFiles) {
  const raw = readFileSync(join(dir, name), 'utf8');
  if (raw.includes(':not(#\\#)')) hasCascadeBump.push(name);
  const root = postcss.parse(raw);
  let layers = 0, mixes = 0, covered = 0, custom = 0, supportsGuarded = 0;
  const bare = [];
  root.walkAtRules('layer', () => { layers++; });
  root.walkDecls((decl) => {
    if (!decl.value.includes('color-mix(')) return;
    if (guarded(decl)) { supportsGuarded++; return; }
    if (decl.prop.startsWith('--')) { custom++; return; }
    mixes++;
    const siblings = decl.parent.nodes;
    const before = siblings.slice(0, siblings.indexOf(decl));
    if (before.some((node) => node.type === 'decl' && node.prop === decl.prop && !node.value.includes('color-mix('))) covered++;
    else bare.push(`${decl.parent.selector ?? '?'} { ${decl.prop}: ${decl.value.slice(0, 80)} }`);
  });
  console.log(`${name}: @layer=${layers} color-mix(unguarded)=${mixes} withFallback=${covered} supportsGuarded=${supportsGuarded} customProps=${custom}`);
  for (const line of bare.slice(0, 25)) console.log('  NO FALLBACK ' + line);
  if (layers > 0 || bare.length > 0) failed = true;
}
if (hasCascadeBump.length > 0 && cssFiles.length > hasCascadeBump.length) {
  console.error(`Split CSS cascade-layers mismatch: bumped=[${hasCascadeBump.join(', ')}], all=[${cssFiles.join(', ')}]`);
  failed = true;
}
if (failed) { console.error('Legacy CSS guard failed.'); process.exit(1); }
