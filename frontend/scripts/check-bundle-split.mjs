import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

const BASELINE_RAW_BYTES = 1_281_698;
const BASELINE_GZIP_BYTES = 362_767;
const MIN_REDUCTION_RATIO = 0.20;

const distDir = resolve(process.cwd(), 'dist');
const assetsDir = join(distDir, 'assets');
const swPath = join(distDir, 'sw.js');

function assert(condition, message) {
  if (!condition) {
    console.error(`Bundle split check failed: ${message}`);
    process.exit(1);
  }
}

assert(existsSync(assetsDir), `Missing build output at ${assetsDir}. Run "npm run build" first.`);
assert(existsSync(swPath), `Missing Service Worker at ${swPath}.`);

const assetFiles = readdirSync(assetsDir);
const jsFiles = assetFiles.filter((file) => file.endsWith('.js'));

const findChunk = (prefix) => jsFiles.find((file) => file.startsWith(`${prefix}-`));

// 1. Verify required entry, vendor, view, and locale chunks exist.
const entryChunk = findChunk('index');
assert(Boolean(entryChunk), 'Expected entry chunk assets/index-*.js');

for (const vendor of ['vendor-react', 'vendor-dexie', 'vendor-motion']) {
  assert(Boolean(findChunk(vendor)), `Expected dedicated vendor chunk assets/${vendor}-*.js`);
}

for (const view of ['CalendarView', 'FocusView', 'HabitsView', 'StatsView', 'SettingsView', 'AuthView']) {
  assert(Boolean(findChunk(view)), `Expected lazy view chunk assets/${view}-*.js`);
}

const enLocaleChunk = findChunk('en-US');
const zhLocaleChunk = findChunk('zh-CN');
assert(Boolean(enLocaleChunk), 'Expected lazy locale chunk assets/en-US-*.js');
assert(Boolean(zhLocaleChunk), 'Expected lazy locale chunk assets/zh-CN-*.js');

// 2. Verify demo modules are omitted from standard non-demo production builds.
if (process.env.VITE_DEMO_MODE !== 'true') {
  assert(!jsFiles.some((file) => /demo/i.test(file)), `Unexpected demo chunk emitted in non-demo build: ${jsFiles.filter((f) => /demo/i.test(f)).join(', ')}`);
}

// 3. Verify entry chunk excludes secondary views, full locale dictionaries, and demo code.
const entryCode = readFileSync(join(assetsDir, entryChunk), 'utf8');
for (const forbidden of ['demo-browser-session', 'views.stats.defaultHeatmap', '习惯打卡热力图 · 近 12 周', 'Habit check-in heatmap · Last 12 weeks']) {
  assert(!entryCode.includes(forbidden), `Entry chunk unexpectedly contains "${forbidden}"`);
}

// 4. Verify generated sw.js precaches only core boot shell assets and excludes lazy views & locales.
const swSource = readFileSync(swPath, 'utf8');
const buildFilesMatch = swSource.match(/const buildFiles = (\[.*?\]);/s);
const runtimeFilesMatch = swSource.match(/const runtimeFiles = (\[.*?\]);/s);
assert(Boolean(buildFilesMatch), 'Could not parse buildFiles from dist/sw.js');
assert(Boolean(runtimeFilesMatch), 'Could not parse runtimeFiles from dist/sw.js');

const buildFiles = JSON.parse(buildFilesMatch[1]);
const runtimeFiles = JSON.parse(runtimeFilesMatch[1]);

assert(buildFiles.includes('index.html'), 'sw.js buildFiles must include index.html');
assert(buildFiles.includes(`assets/${entryChunk}`), `sw.js buildFiles must include entry chunk assets/${entryChunk}`);

for (const excluded of ['CalendarView', 'FocusView', 'HabitsView', 'StatsView', 'SettingsView', 'AuthView', 'en-US', 'zh-CN']) {
  const chunk = findChunk(excluded);
  assert(!buildFiles.includes(`assets/${chunk}`), `sw.js buildFiles must NOT precache lazy chunk assets/${chunk}`);
  assert(runtimeFiles.includes(`assets/${chunk}`), `sw.js runtimeFiles must track lazy chunk assets/${chunk}`);
}

// 5. Verify initial boot JS transfer (boot shell JS + active locale) drops by at least 20% raw and gzipped.
const bootJsFiles = buildFiles.filter((file) => file.endsWith('.js'));
const activeLocaleFile = `assets/${enLocaleChunk}`;
let initialRaw = 0;
let initialGzip = 0;

for (const relPath of [...bootJsFiles, activeLocaleFile]) {
  const buf = readFileSync(join(distDir, relPath));
  initialRaw += buf.byteLength;
  initialGzip += gzipSync(buf).byteLength;
}

const rawReduction = 1 - initialRaw / BASELINE_RAW_BYTES;
const gzipReduction = 1 - initialGzip / BASELINE_GZIP_BYTES;

assert(
  rawReduction >= MIN_REDUCTION_RATIO,
  `Initial raw JS (${initialRaw} B) only reduced by ${(rawReduction * 100).toFixed(1)}% vs baseline ${BASELINE_RAW_BYTES} B (need >= 20%)`,
);
assert(
  gzipReduction >= MIN_REDUCTION_RATIO,
  `Initial gzipped JS (${initialGzip} B) only reduced by ${(gzipReduction * 100).toFixed(1)}% vs baseline ${BASELINE_GZIP_BYTES} B (need >= 20%)`,
);

console.log(
  `Bundle split verified: initial boot JS = ${(initialRaw / 1024).toFixed(1)} kB raw (-${(rawReduction * 100).toFixed(1)}%), `
  + `${(initialGzip / 1024).toFixed(1)} kB gzip (-${(gzipReduction * 100).toFixed(1)}%). `
  + `Precached shell files: ${buildFiles.length}, runtime lazy files: ${runtimeFiles.length}.`,
);
