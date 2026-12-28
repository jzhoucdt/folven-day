import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useI18n, type MessageKey } from '../../i18n';
import { getAuthDevice, getClientId } from '../../lib/authDevice';
import { cancelDesktopOidcLogin, isTauri, startDesktopOidcLogin } from '../../native/tauriBridge';
import { cancelAndroidOidcLogin, startAndroidOidcLogin } from '../../native/androidOidc';
import { isAndroidCapacitor } from '../../native/androidBridge';
import { apiClient } from '../../lib/apiClient';
import { storeAuthSession, type LoginResult } from './authSession';
import { oidcCallbackErrorKey } from './useOidcCallback';

interface OidcProvider {
  enabled: boolean;
  display_name: string;
}

interface OidcSignInProps {
  server: string;
  inviteCode?: string;
  disabled: boolean;
  variant?: 'primary' | 'secondary';
  discoveredProvider?: OidcProvider;
  onAuthenticated?: () => void;
  onError?: (key: MessageKey) => void;
  onPendingChange?: (pending: boolean) => void;
}

const primary = 'flex h-10 w-full items-center justify-center rounded-lg bg-[color:var(--fv-accent-fill)] px-3 text-xs font-medium text-[color:var(--fv-accent-text-on)] hover:bg-[color:var(--fv-accent-fill-hover)] disabled:opacity-40 aria-disabled:opacity-40';
const secondary = 'flex h-10 w-full items-center justify-center rounded-xl border border-[color:var(--border-hairline)] px-3 text-xs font-medium text-[color:var(--text-primary)] hover:bg-[color:var(--surface-hover)] aria-disabled:opacity-40';

export function OidcSignIn({
  server, inviteCode, disabled, variant = 'secondary', discoveredProvider, onAuthenticated, onError, onPendingChange,
}: OidcSignInProps) {
  const { t } = useI18n();
  const [discovery, setDiscovery] = useState<{ server: string; provider: OidcProvider }>();
  const [pending, setPending] = useState(false);
  const attempt = useRef<{ controller: AbortController; onPendingChange?: OidcSignInProps['onPendingChange'] }>(undefined);

  useEffect(() => {
    if (discoveredProvider) return;
    const controller = new AbortController();
    void apiClient.request<{ oidc: OidcProvider }>('/api/v1/auth/providers', {
      auth: false, allowLocal: true, cache: 'no-store', signal: controller.signal,
    }).then((providers) => {
      if (!controller.signal.aborted) {
        setDiscovery(providers?.oidc ? { server, provider: providers.oidc } : undefined);
      }
    }).catch(() => { /* Sign-in methods remain available when discovery fails. */ });
    return () => controller.abort();
  }, [server, discoveredProvider]);

  useLayoutEffect(() => () => {
    if (!attempt.current) return;
    const active = attempt.current;
    attempt.current = undefined;
    active.controller.abort();
    if (isTauri()) void cancelDesktopOidcLogin().catch(() => undefined);
    else if (isAndroidCapacitor()) void cancelAndroidOidcLogin().catch(() => undefined);
    setPending(false);
    active.onPendingChange?.(false);
  }, [server]);

  async function signInOnDesktop() {
    if (disabled || attempt.current) return;
    const controller = new AbortController();
    attempt.current = { controller, onPendingChange };
    setPending(true);
    onPendingChange?.(true);

    try {
      const serverBaseUrl = apiClient.resolveUrl('').href;
      const callback = isTauri()
        ? await startDesktopOidcLogin(serverBaseUrl, inviteCode)
        : await startAndroidOidcLogin(serverBaseUrl, inviteCode);
      if (controller.signal.aborted || callback.cancelled || apiClient.resolveUrl('').href !== serverBaseUrl) return;
      if (callback.error || !callback.code) {
        onError?.(oidcCallbackErrorKey(callback.error));
        return;
      }

      const result = await apiClient.request<LoginResult>('/api/v1/auth/oidc/exchange', {
        method: 'POST', auth: false, allowLocal: true, cache: 'no-store', credentials: 'omit', signal: controller.signal,
        json: { code: callback.code, desktop_verifier: callback.desktopVerifier, ...getAuthDevice(), client_id: getClientId() },
      });
      if (controller.signal.aborted || apiClient.resolveUrl('').href !== serverBaseUrl) return;
      storeAuthSession(result);
      onAuthenticated?.();
    } catch {
      if (!controller.signal.aborted) onError?.(oidcCallbackErrorKey());
    } finally {
      if (attempt.current?.controller === controller) {
        attempt.current = undefined;
        setPending(false);
        onPendingChange?.(false);
      }
    }
  }

  const provider = discoveredProvider ?? (discovery?.server === server ? discovery.provider : undefined);
  if (provider?.enabled !== true || typeof provider.display_name !== 'string') return null;
  const name = provider.display_name;
  const label = t('auth.oidcSignIn', { display_name: name === 'Folven ID' ? t('suite.idName') : name });
  const className = variant === 'primary' ? primary : secondary;
  let action: ReactNode;
  const nativeOidc = isTauri() || isAndroidCapacitor();
  if (nativeOidc) {
    action = <button type="button" className={className} disabled={disabled || pending} aria-disabled={disabled || pending || undefined}
      onClick={() => void signInOnDesktop()}>
      {pending ? t('auth.oidcWaitingBrowser') : label}
    </button>;
  } else {
    const url = apiClient.resolveUrl('/api/v1/auth/oidc/login');
    if (inviteCode?.trim()) url.searchParams.set('invite', inviteCode.trim());
    action = <a className={className} href={disabled ? undefined : url.href} aria-disabled={disabled || undefined}>{label}</a>;
  }

  return variant === 'primary' ? action : <div className="border-t border-[color:var(--border-hairline)] pt-3">{action}</div>;
}
