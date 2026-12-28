import {
  compareSemver as compareSharedSemver,
  isTrustedReleaseUrl,
  parseReleaseManifest,
  parseSemver,
  resolveAppVersion,
} from '@folven/desktop-updater';
import packageJson from '../../package.json';
import { t } from '../i18n';
import { isDemoMode } from '../demo/demoMode';
import { isAndroidCapacitor } from '../native/androidBridge';
import { isTauri, openTrustedReleaseUrl } from '../native/tauriBridge';

export { isTrustedReleaseUrl, parseReleaseManifest, probeServerVersion } from '@folven/desktop-updater';

export const APP_VERSION: string = resolveAppVersion(packageJson, packageJson.version);

export type UpdatePlatform = 'windows' | 'android';

export interface ReleaseInfo {
  platform: string;
  version: string;
  notes: string;
  published_at: string;
  download_url: string;
  sha256?: string;
  force?: boolean;
  min_server_version?: string;
}

const dismissedKey = 'dailyos-update-dismissed';

const trustedReleaseUrlOptions = {
  additionalHosts: ['objects.githubusercontent.com', 'release-assets.githubusercontent.com'],
};

// Keep in sync with trusted_release_url in the desktop shell.
const trustedReleasePaths: ReadonlyMap<string, readonly string[]> = new Map([
  ['github.com', ['/jzhoucdt/folven-day/releases', '/jzhoucdt/dailyos/releases']],
  ['objects.githubusercontent.com', []],
  ['release-assets.githubusercontent.com', []],
  ['dl.jzhou.zj.cn', ['/dailyos']],
  ['dl.folven.cn', ['/folven-day', '/dailyos']],
]);

function parseTrustedReleaseUrl(value: string): URL | null {
  if (!isTrustedReleaseUrl(value, trustedReleaseUrlOptions)) return null;

  const url = new URL(value);
  const path = url.pathname.toLowerCase();
  const allowedPaths = trustedReleasePaths.get(url.hostname);
  if (!allowedPaths || path.includes('%2e')) return null;
  if (allowedPaths.length === 0) return url;

  const gitHost = url.hostname === 'github.com';
  if (!gitHost && path.includes('..')) return null;
  return allowedPaths.some((prefix) => path.startsWith(`${prefix}/`) || (gitHost && path === prefix))
    ? url
    : null;
}

/** 'windows' inside the Tauri desktop shell, 'android' inside Capacitor, null in a plain browser. */
export function detectUpdatePlatform(): UpdatePlatform | null {
  try {
    if (isAndroidCapacitor()) return 'android';
    if (isTauri()) return 'windows';
  } catch { /* fall through to plain web */ }
  return null;
}

/** Returns the numeric version core accepted by both DailyOS and the shared updater. */
export function parseUpdateVersionCore(value: string | null): string | null {
  const version = parseSemver(value?.trim().split(/[-+]/, 1)[0]);
  if (!version) return null;
  const parts = [version.major, version.minor, version.patch];
  return parts.every((part) => Number.isSafeInteger(Number(part))) ? parts.join('.') : null;
}

/** Returns <0 when a<b, 0 when equal, >0 when a>b. Ignores a leading "v" and any pre-release/build suffix. */
export function compareSemver(a: string, b: string): number {
  const leftCore = parseUpdateVersionCore(a);
  const rightCore = parseUpdateVersionCore(b);
  if (leftCore && rightCore) return compareSharedSemver(leftCore, rightCore);

  // Keep the historical numeric comparison for extra components and other loose version strings.
  const parseLegacy = (value: string) => value.trim().replace(/^v/i, '').split(/[-+]/)[0]!.split('.')
    .map((part) => Number.parseInt(part, 10) || 0);
  const left = parseLegacy(a);
  const right = parseLegacy(b);
  for (let index = 0; index < Math.max(left.length, right.length, 3); index += 1) {
    const diff = (left[index] ?? 0) - (right[index] ?? 0);
    if (diff !== 0) return diff < 0 ? -1 : 1;
  }
  return 0;
}

export function parseReleaseInfo(value: unknown, platform: UpdatePlatform): ReleaseInfo | null {
  if (!value || typeof value !== 'object') return null;
  const release = value as Record<string, unknown>;
  const version = typeof release.version_name === 'string' && release.version_name
    ? release.version_name
    : release.version;
  if (typeof version !== 'string' || !version || typeof release.download_url !== 'string') return null;

  const notes = typeof release.changelog === 'string' ? release.changelog : release.notes;
  const publishedAt = typeof release.created_at === 'string' ? release.created_at : release.published_at;
  const force = typeof release.is_mandatory === 'boolean' ? release.is_mandatory : release.force;
  const minServerVersion = typeof release.min_server_version === 'string' ? release.min_server_version
    : typeof release.minServerVersion === 'string' ? release.minServerVersion : undefined;
  const fields = {
    version,
    notes: typeof notes === 'string' ? notes : undefined,
    pub_date: typeof publishedAt === 'string' ? publishedAt : undefined,
    url: release.download_url,
    sha256: typeof release.sha256 === 'string' ? release.sha256 : undefined,
    min_server_version: minServerVersion || undefined,
  };
  const parsed = parseReleaseManifest(fields, trustedReleaseUrlOptions);
  // Keep the API's original version strings and permissive fields for legacy responses.
  const manifest = parsed?.url !== undefined && parsed.version === fields.version
    && parsed.min_server_version === fields.min_server_version ? parsed : fields;
  return {
    platform: typeof release.platform === 'string' ? release.platform : platform,
    version: manifest.version,
    notes: manifest.notes ?? '',
    published_at: manifest.pub_date ?? '',
    download_url: manifest.url,
    ...(manifest.sha256 !== undefined ? { sha256: manifest.sha256 } : {}),
    ...(typeof force === 'boolean' ? { force } : {}),
    ...(manifest.min_server_version ? { min_server_version: manifest.min_server_version } : {}),
  };
}

/** Never throws: network errors, 404s and malformed bodies all resolve to null. */
export async function checkLatestRelease(apiBaseUrl: string, platform: UpdatePlatform): Promise<ReleaseInfo | null> {
  if (isDemoMode()) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const base = apiBaseUrl.replace(/\/+$/, '');
    const response = await fetch(`${base}/api/v1/releases/latest?platform=${encodeURIComponent(platform)}`, {
      signal: controller.signal, cache: 'no-store', headers: { Accept: 'application/json' },
    });
    if (!response.ok) return null;
    const body: unknown = await response.json();
    return parseReleaseInfo(body, platform);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function isUpdateDismissed(version: string): boolean {
  try { return globalThis.localStorage?.getItem(dismissedKey) === version; } catch { return false; }
}

export function dismissUpdate(version: string): void {
  try { globalThis.localStorage?.setItem(dismissedKey, version); } catch { /* shown again next session */ }
}

/** Opens a trusted release page or asset in the user's browser. */
export async function openDownloadUrl(url: string): Promise<boolean> {
  const target = parseTrustedReleaseUrl(url);
  if (!target) return false;

  try {
    if (isTauri()) {
      await openTrustedReleaseUrl(target.href);
    } else {
      if (typeof globalThis.open !== 'function') return false;
      globalThis.open(target.href, '_blank', 'noopener,noreferrer');
    }
    return true;
  } catch {
    return false;
  }
}

export async function openUpdateDownload(release: ReleaseInfo): Promise<{ ok: boolean; message: string }> {
  const ok = await openDownloadUrl(release.download_url);
  return { ok, message: t(ok ? 'settings.updater.linkOpened' : 'settings.updater.linkFailed') };
}

export async function downloadAndInstallUpdate(release: ReleaseInfo): Promise<{ ok: boolean; message: string }> {
  const ok = await openDownloadUrl(release.download_url);
  return { ok, message: t(ok ? 'settings.updater.linkOpened' : 'settings.updater.linkFailed') };
}
