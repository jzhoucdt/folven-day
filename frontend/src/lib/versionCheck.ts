import { isDemoMode } from '../demo/demoMode';
import { checkLatestReleaseFromHosts, isAutomaticReleaseCheckEnabled, type LatestRelease, type ReleaseCheckOptions } from './releaseCheck';
import { classifyVersions, fetchServerInfo, normalizeVersion, type VersionRequest, type VersionState } from './versionStatus';

export interface VersionCheckResult {
  state: VersionState;
  client: string;
  server: string | null;
  /** True when the server answered HTTP 200 JSON without a version (a pre-0.1.10 server). */
  legacy: boolean;
  latest: LatestRelease | null;
  /** True when neither GitHub nor Gitee could be reached (and no fresh cache existed). */
  offline: boolean;
}

export interface VersionCheckInput extends ReleaseCheckOptions {
  client: string;
  request: VersionRequest;
  /** Skip GitHub/Gitee entirely (editions that ship their own updater): only client vs server is compared. */
  serverOnly?: boolean;
  /** Permit startup server probes when a configured connection or authenticated session exists. */
  serverCheckAllowed?: boolean;
}

/** Never throws. Automatic requests are opt-in or require an explicitly configured server connection. */
export async function runVersionCheck({ client, request, serverOnly = false, serverCheckAllowed = false, ...release }: VersionCheckInput): Promise<VersionCheckResult> {
  if (isDemoMode()) return { state: 'up-to-date', client, server: client, legacy: false, latest: null, offline: false };
  const forced = release.force === true;
  const online = globalThis.navigator?.onLine !== false;
  const canCheckServer = online && (forced || serverCheckAllowed);
  const canCheckRelease = online && !serverOnly && (forced || isAutomaticReleaseCheckEnabled());
  const [info, checked] = await Promise.all([
    canCheckServer ? fetchServerInfo(request) : Promise.resolve({ version: null, legacy: false }),
    canCheckRelease ? checkLatestReleaseFromHosts(release) : Promise.resolve({ release: null, fromCache: false }),
  ]);
  const latest = checked.release;
  return {
    state: classifyVersions({ client, server: info.version, latest: latest?.version, legacy: info.legacy }),
    client: normalizeVersion(client) ?? client,
    server: info.version,
    legacy: info.legacy,
    latest,
    offline: (!online && !serverOnly) || (canCheckRelease && latest === null),
  };
}
