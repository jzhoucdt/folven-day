import {
  compareSemver as compareSharedSemver,
  parseReleaseManifest,
  parseSemver,
  resolveAppVersion,
} from '@folven/desktop-updater';
import packageJson from '../../package.json';
import { t } from '../i18n';
import { isDemoMode } from '../demo/demoMode';
import { isAndroidCapacitor } from '../native/androidBridge';
import { isTauri, openTrustedReleaseUrl } from '../native/tauriBridge';
import { ApiClient, apiClient } from './apiClient';
import releasePolicy from './release-policy.json';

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

interface TrustedHostRule {
  readonly allowed_path_prefixes: readonly string[];
  readonly allow_exact_prefix: boolean;
  readonly allow_query: boolean;
}

const dismissedKey = 'dailyos-update-dismissed';
const rawHttpsPattern = /^https:\/\/([^/?#]+)([^?#]*)/i;
const trustedHosts: ReadonlyMap<string, TrustedHostRule> = new Map(
  Object.entries(releasePolicy.trusted_hosts).map(([host, rule]) => [host.toLowerCase(), rule]),
);
const blockedPathSubstrings: readonly string[] = releasePolicy.blocked_path_substrings.map((token) => token.toLowerCase());
const additionalReleaseHosts: readonly string[] = [...trustedHosts.keys()].filter(
  (host) => host !== 'github.com' && host !== 'dl.folven.cn' && host !== 'dl.jzhou.zj.cn',
);
const trustedReleaseUrlOptions = {
  additionalHosts: [...additionalReleaseHosts],
};

function readStringAlias(record: Record<string, unknown>, aliases: readonly string[]): string | undefined {
  for (const key of aliases) {
    const value = record[key];
    if (typeof value === 'string' && value.length > 0) return value;
  }
  return undefined;
}

function readBooleanAlias(record: Record<string, unknown>, aliases: readonly string[]): boolean | undefined {
  for (const key of aliases) {
    const value = record[key];
    if (typeof value === 'boolean') return value;
  }
  return undefined;
}

/**
 * Validates a release URL against shared/release-policy.json.
 * Enforces HTTPS, blocks credentials, non-default ports, fragments, traversal tokens,
 * unauthorized query strings, and untrusted hosts/path prefixes.
 */
export function parseTrustedReleaseUrl(value: string): URL | null {
  if (typeof value !== 'string' || !value || /[\s\x00-\x1f\x7f\\#]/.test(value)) return null;

  const raw = rawHttpsPattern.exec(value);
  if (!raw) return null;
  const rawAuthority = raw[1]?.toLowerCase() ?? '';
  const rawPath = raw[2]?.toLowerCase() ?? '';

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }

  const host = url.hostname.toLowerCase();
  if (
    url.protocol !== 'https:'
    || url.username
    || url.password
    || url.port
    || url.hash
    || (rawAuthority !== host && rawAuthority !== `${host}:443`)
  ) {
    return null;
  }

  const rule = trustedHosts.get(host);
  if (!rule) return null;
  if (!rule.allow_query && value.includes('?')) return null;

  const parsedPath = url.pathname.toLowerCase();
  if (blockedPathSubstrings.some((token) => rawPath.includes(token) || parsedPath.includes(token))) {
    return null;
  }

  if (rule.allowed_path_prefixes.length === 0) return url;

  return rule.allowed_path_prefixes.some((prefix) => {
    const normalizedPrefix = prefix.toLowerCase();
    return parsedPath.startsWith(`${normalizedPrefix}/`) || (rule.allow_exact_prefix && parsedPath === normalizedPrefix);
  })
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

/** Parses a semantic version using the shared rules (supports leading v, two-part, prerelease, and build metadata). */
export function parseReleaseSemver(value: unknown): ReturnType<typeof parseSemver> {
  if (typeof value !== 'string') return null;
  return parseSemver(value);
}

/**
 * Compares two semantic versions using SemVer 2.0.0 ordering with leading "v" and two-part normalization.
 * Prerelease versions sort below stable versions; malformed inputs return NaN instead of coercing to zero.
 */
export function compareSemver(a: string, b: string): number {
  const left = parseReleaseSemver(a);
  const right = parseReleaseSemver(b);
  if (!left || !right) return Number.NaN;
  return compareSharedSemver(a, b);
}

export function parseReleaseInfo(value: unknown, platform: UpdatePlatform): ReleaseInfo | null {
  if (!value || typeof value !== 'object') return null;
  const release = value as Record<string, unknown>;
  const aliases = releasePolicy.manifest_field_aliases;
  const version = readStringAlias(release, aliases.version);
  const downloadUrl = readStringAlias(release, aliases.url);
  if (!version || !downloadUrl) return null;

  const notes = readStringAlias(release, aliases.notes);
  const publishedAt = readStringAlias(release, aliases.pub_date);
  const force = readBooleanAlias(release, aliases.force);
  const minServerVersion = readStringAlias(release, aliases.min_server_version);
  const sha256 = readStringAlias(release, aliases.sha256);

  const fields = {
    version,
    notes,
    pub_date: publishedAt,
    url: downloadUrl,
    sha256,
    min_server_version: minServerVersion,
  };
  const parsed = parseReleaseManifest(fields, trustedReleaseUrlOptions);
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

/** Never throws: network errors, 404s, local-only mode, and malformed bodies all resolve to null. */
export async function checkLatestRelease(
  apiBaseUrlOrPlatform: string,
  maybePlatform?: UpdatePlatform,
): Promise<ReleaseInfo | null> {
  if (isDemoMode()) return null;
  const platform = maybePlatform ?? (apiBaseUrlOrPlatform as UpdatePlatform);
  const explicitBase = maybePlatform !== undefined ? apiBaseUrlOrPlatform.replace(/\/+$/, '') : '';
  const defaultBase = apiClient.resolveUrl('').href.replace(/\/+$/, '');
  const client = explicitBase && explicitBase !== defaultBase
    ? new ApiClient({ baseUrl: explicitBase, persistSession: false })
    : apiClient;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const body = await client.request<unknown>(
      `/api/v1/releases/latest?platform=${encodeURIComponent(platform)}`,
      { auth: false, cache: 'no-store', headers: { Accept: 'application/json' }, signal: controller.signal },
    );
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

export const downloadAndInstallUpdate = openUpdateDownload;
