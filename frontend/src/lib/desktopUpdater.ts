import { compareSemver } from './appUpdater';
import { checkDesktopUpdate, installPredownloadedUpdate, predownloadDesktopUpdate, type DesktopUpdateMeta, type DesktopUpdateReady } from '../native/tauriBridge';
import type { SyncMode } from './apiClient';
import { fetchServerInfo } from './versionStatus';

export type SelfHostedGateResult =
  | { allowed: true }
  | { allowed: false; reason: 'server-too-old'; minServerVersion: string; serverVersion: string | null };

export function evaluateSelfHostedUpdateGate(input: {
  syncMode: SyncMode;
  serverVersion: string | null;
  serverLegacy?: boolean;
  minServerVersion?: string | null;
}): SelfHostedGateResult {
  const min = input.minServerVersion?.trim();
  if (input.syncMode !== 'self-hosted' || !min) return { allowed: true };
  const server = input.serverVersion?.trim() || null;
  if (!server || input.serverLegacy) {
    return { allowed: false, reason: 'server-too-old', minServerVersion: min, serverVersion: server };
  }
  const comparison = compareSemver(server, min);
  const allowed = !Number.isNaN(comparison) && comparison >= 0;
  return allowed
    ? { allowed: true }
    : { allowed: false, reason: 'server-too-old', minServerVersion: min, serverVersion: server };
}

export async function stageDesktopUpdate(
  syncMode: SyncMode,
  request: (path: string) => Promise<unknown>,
  options?: {
    /** Called with compatible update metadata before the download starts. */
    onUpdateFound?: (meta: DesktopUpdateMeta) => void;
  },
): Promise<{
  state: 'ready' | 'blocked' | 'none';
  update?: DesktopUpdateReady;
  gate?: SelfHostedGateResult;
}> {
  const metadata = await checkDesktopUpdate();
  if (!metadata) return { state: 'none' };
  let gate: SelfHostedGateResult = { allowed: true };
  if (syncMode === 'self-hosted' && metadata.min_server_version) {
    const server = await fetchServerInfo(request);
    gate = evaluateSelfHostedUpdateGate({ syncMode, serverVersion: server.version, serverLegacy: server.legacy, minServerVersion: metadata.min_server_version });
    if (!gate.allowed) return { state: 'blocked', gate };
  }
  options?.onUpdateFound?.(metadata);
  const update = await predownloadDesktopUpdate();
  return update?.ready ? { state: 'ready', update, gate } : { state: 'none', gate };
}

export { installPredownloadedUpdate };
