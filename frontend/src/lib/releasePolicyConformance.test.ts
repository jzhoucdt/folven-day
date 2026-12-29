import { afterEach, describe, expect, it, vi } from 'vitest';
import canonicalPolicy from '../../../shared/release-policy.json';
import vectors from '../../../shared/release-policy-vectors.json';
import { apiClient } from './apiClient';
import {
  checkLatestRelease,
  compareSemver,
  downloadAndInstallUpdate,
  openUpdateDownload,
  parseReleaseInfo,
  parseReleaseSemver,
  parseTrustedReleaseUrl,
} from './appUpdater';
import { evaluateSelfHostedUpdateGate } from './desktopUpdater';
import packagedPolicy from './release-policy.json';

describe('shared release policy conformance (frontend)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('keeps the bundled frontend policy identical to shared/release-policy.json', () => {
    expect(packagedPolicy).toEqual(canonicalPolicy);
  });

  it.each(vectors.trusted_urls)('accepts trusted release URL vector: %s', (url) => {
    expect(parseTrustedReleaseUrl(url)).not.toBeNull();
  });

  it.each(vectors.rejected_urls)('rejects untrusted release URL vector: %s', (url) => {
    expect(parseTrustedReleaseUrl(url)).toBeNull();
  });

  it.each(vectors.semver_comparisons)(
    'compares semver $a vs $b => $expected',
    ({ a, b, expected }) => {
      expect(compareSemver(a, b)).toBe(expected);
    },
  );

  it.each(vectors.semver_invalid)('rejects invalid semver input: %j', (invalid) => {
    expect(parseReleaseSemver(invalid)).toBeNull();
    expect(Number.isNaN(compareSemver(invalid, '1.0.0'))).toBe(true);
    expect(Number.isNaN(compareSemver('1.0.0', invalid))).toBe(true);
  });

  it('normalizes flat release manifest vectors including min_server_version aliases', () => {
    for (const item of vectors.manifest_normalization) {
      if ('platforms' in item.input) continue;
      const parsed = parseReleaseInfo(item.input, 'windows');
      expect(parsed).not.toBeNull();
      expect(parsed?.version).toBe(item.expected.version);
      expect(parsed?.download_url).toBe(item.expected.url);
      expect(parsed?.min_server_version).toBe(item.expected.min_server_version);
      if ('notes' in item.expected) {
        expect(parsed?.notes).toBe(item.expected.notes);
      }
      if ('pub_date' in item.expected) {
        expect(parsed?.published_at).toBe(item.expected.pub_date);
      }
    }
  });

  it('routes checkLatestRelease through apiClient and deduplicates download opener wrappers', async () => {
    expect(downloadAndInstallUpdate).toBe(openUpdateDownload);
    const requestSpy = vi.spyOn(apiClient, 'request').mockResolvedValue({
      platform: 'windows',
      version_name: '1.0.5',
      changelog: 'New build',
      download_url: 'https://dl.folven.cn/folven-day/FolvenDay-1.0.5.exe',
      min_server_version: '1.0.3',
    });

    const release = await checkLatestRelease(apiClient.resolveUrl('').href, 'windows');
    expect(requestSpy).toHaveBeenCalledWith(
      '/api/v1/releases/latest?platform=windows',
      expect.objectContaining({ auth: false, cache: 'no-store' }),
    );
    expect(release).toMatchObject({
      platform: 'windows',
      version: '1.0.5',
      download_url: 'https://dl.folven.cn/folven-day/FolvenDay-1.0.5.exe',
      min_server_version: '1.0.3',
    });
  });

  it('enforces prerelease and invalid-version gating in evaluateSelfHostedUpdateGate', () => {
    expect(
      evaluateSelfHostedUpdateGate({
        syncMode: 'self-hosted',
        serverVersion: '1.0.0-rc.1',
        minServerVersion: '1.0.0',
      }),
    ).toEqual({
      allowed: false,
      reason: 'server-too-old',
      minServerVersion: '1.0.0',
      serverVersion: '1.0.0-rc.1',
    });
    expect(
      evaluateSelfHostedUpdateGate({
        syncMode: 'self-hosted',
        serverVersion: 'invalid',
        minServerVersion: '1.0.0',
      }),
    ).toEqual({
      allowed: false,
      reason: 'server-too-old',
      minServerVersion: '1.0.0',
      serverVersion: 'invalid',
    });
  });
});
