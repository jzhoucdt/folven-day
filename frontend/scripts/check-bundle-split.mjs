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

const lazyChunks = ['CalendarView', 'FocusView', 'HabitsView', 'StatsView', 'SettingsView', 'AuthView', 'TaskDetailDrawer', 'MobileNavDrawer', 'DesktopUpdatePill', 'DateTimeRangeSheet'];
const deferredOfflineChunks = ['taskRecurrence', 'DateTimeRangeSheet', 'ReminderLayer'];
for (const prefix of lazyChunks) {
  assert(Boolean(findChunk(prefix)), `Expected lazy chunk assets/${prefix}-*.js`);
}

const enLocaleChunk = findChunk('en-US');
const zhLocaleChunk = findChunk('zh-CN');
assert(Boolean(enLocaleChunk), 'Expected lazy locale chunk assets/en-US-*.js');
assert(Boolean(zhLocaleChunk), 'Expected lazy locale chunk assets/zh-CN-*.js');

// 2. Verify demo modules are omitted from standard non-demo production builds.
if (process.env.VITE_DEMO_MODE !== 'true') {
  assert(!jsFiles.some((file) => /demo/i.test(file)), `Unexpected demo chunk emitted in non-demo build: ${jsFiles.filter((f) => /demo/i.test(f)).join(', ')}`);
  for (const file of jsFiles) {
    assert(!readFileSync(join(assetsDir, file), 'utf8').includes('demo-browser-session'), `Unexpected demo API in assets/${file}`);
  }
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
const offlineFilesMatch = swSource.match(/const offlineFiles = (\[.*?\]);/s);
assert(Boolean(buildFilesMatch), 'Could not parse buildFiles from dist/sw.js');
assert(Boolean(runtimeFilesMatch), 'Could not parse runtimeFiles from dist/sw.js');
assert(Boolean(offlineFilesMatch), 'Could not parse offlineFiles from dist/sw.js');

const buildFiles = JSON.parse(buildFilesMatch[1]);
const runtimeFiles = JSON.parse(runtimeFilesMatch[1]);
const offlineFiles = JSON.parse(offlineFilesMatch[1]);

assert(buildFiles.includes('index.html'), 'sw.js buildFiles must include index.html');
assert(buildFiles.includes(`assets/${entryChunk}`), `sw.js buildFiles must include entry chunk assets/${entryChunk}`);

for (const excluded of [...new Set([...lazyChunks, ...deferredOfflineChunks]), 'en-US', 'zh-CN']) {
  const chunk = findChunk(excluded);
  assert(!buildFiles.includes(`assets/${chunk}`), `sw.js buildFiles must NOT precache lazy chunk assets/${chunk}`);
  assert(runtimeFiles.includes(`assets/${chunk}`), `sw.js runtimeFiles must track lazy chunk assets/${chunk}`);
  if (!deferredOfflineChunks.includes(excluded)) {
    assert(!offlineFiles.includes(`assets/${chunk}`), `sw.js offlineFiles must not eagerly cache assets/${chunk}`);
  }
}

for (const prefix of deferredOfflineChunks) {
  const chunk = findChunk(prefix);
  assert(chunk && offlineFiles.includes(`assets/${chunk}`), `Expected deferred offline caching for ${prefix}`);
}
assert(offlineFiles.every((file) => runtimeFiles.includes(file)), 'Deferred offline files must be outside the boot shell');

for (const runtimeIcon of ['icons/png/folven-day/512.png', 'icons/folven-day-glyph-dark.svg']) {
  assert(!buildFiles.includes(runtimeIcon), `sw.js buildFiles must NOT eagerly precache non-critical icon ${runtimeIcon}`);
  assert(runtimeFiles.includes(runtimeIcon), `sw.js runtimeFiles must track non-critical icon ${runtimeIcon}`);
}

// 5. Verify boot JS (shell JS + active locale) drops by at least 20% for either locale.
const bootJsFiles = buildFiles.filter((file) => file.endsWith('.js'));
for (const [locale, chunk] of [['en-US', enLocaleChunk], ['zh-CN', zhLocaleChunk]]) {
  let initialRaw = 0;
  let initialGzip = 0;

  for (const relPath of [...bootJsFiles, `assets/${chunk}`]) {
    const buf = readFileSync(join(distDir, relPath));
    initialRaw += buf.byteLength;
    initialGzip += gzipSync(buf).byteLength;
  }

  const rawReduction = 1 - initialRaw / BASELINE_RAW_BYTES;
  const gzipReduction = 1 - initialGzip / BASELINE_GZIP_BYTES;
  const rawPercent = (rawReduction * 100).toFixed(1);
  const gzipPercent = (gzipReduction * 100).toFixed(1);

  assert(rawReduction >= MIN_REDUCTION_RATIO, `${locale} raw boot JS (${initialRaw} B) fell by ${rawPercent}% (need >= 20%)`);
  assert(gzipReduction >= MIN_REDUCTION_RATIO, `${locale} gzipped boot JS (${initialGzip} B) fell by ${gzipPercent}% (need >= 20%)`);
  console.log(`Bundle split verified for ${locale}: ${initialRaw} B raw (-${rawPercent}%), ${initialGzip} B gzip (-${gzipPercent}%).`);
}

console.log(
  `Precached shell files: ${buildFiles.length}, runtime files: ${runtimeFiles.length}, deferred offline files: ${offlineFiles.length}.`,
);
