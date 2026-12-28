import { useEffect, useState } from 'react';
import type { MessageKey } from '../../i18n';
import { ApiClient } from '../../lib/apiClient';
import { getAuthDevice, getClientId } from '../../lib/authDevice';
import { apiClient } from '../../lib/apiClient';
import { storeAuthSession, type LoginResult } from './authSession';
import { isAndroidCapacitor } from '../../native/androidBridge';

const callbackErrors = new Map<string, MessageKey>([
  ['signup_closed', 'auth.signupDisabled'],
  ['invite_required', 'auth.oidcInviteRequired'],
  ['invite_invalid', 'auth.oidcInviteInvalid'],
  ['account_disabled', 'auth.oidcAccountDisabled'],
  ['setup_required', 'auth.oidcSetupRequired'],
]);

export function oidcCallbackErrorKey(errorCode?: string | null): MessageKey {
  return callbackErrors.get(errorCode ?? '') ?? 'auth.oidcFailed';
}

export function useOidcCallback() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<MessageKey>();

  useEffect(() => {
    let disposed = false;
    const url = new URL(window.location.href);
    const code = url.searchParams.get('oidc_code');
    const errorCode = url.searchParams.get('oidc_error');
    if (code === null && errorCode === null) {
      if (isAndroidCapacitor()) {
        void import('../../native/androidOidc')
          .then(({ consumeColdStartAndroidOidcCallback }) => consumeColdStartAndroidOidcCallback())
          .then((callback) => {
            if (!callback || disposed) return;
            if (callback.error || !callback.code) {
              setError(oidcCallbackErrorKey(callback.error));
              return;
            }
            const sameServer = apiClient.resolveUrl('').href === callback.serverBaseUrl;
            const exchangeClient = sameServer ? apiClient : new ApiClient({ baseUrl: callback.serverBaseUrl });
            setPending(true);
            void exchangeClient.request<LoginResult>('/api/v1/auth/oidc/exchange', {
              method: 'POST', auth: false, allowLocal: true, cache: 'no-store', credentials: 'omit',
              json: { code: callback.code, desktop_verifier: callback.desktopVerifier, ...getAuthDevice(), client_id: getClientId() },
            }).then((result) => { if (!disposed) storeAuthSession(result, sameServer ? undefined : callback.serverBaseUrl); })
              .catch(() => { if (!disposed) setError('auth.oidcFailed'); })
              .finally(() => { if (!disposed) setPending(false); });
          }).catch(() => { if (!disposed) setError('auth.oidcFailed'); });
      }
      return () => { disposed = true; };
    }

    // Consume the URL before starting the request so a repeated effect cannot redeem it again.
    url.searchParams.delete('oidc_code');
    url.searchParams.delete('oidc_error');
    window.history.replaceState(window.history.state, '', url);

    if (errorCode !== null || !code) {
      setError(oidcCallbackErrorKey(errorCode));
      return;
    }

    const sameServer = apiClient.resolveUrl('').href === `${url.origin}/`;
    const exchangeClient = sameServer ? apiClient : new ApiClient({ baseUrl: url.origin });
    setPending(true);
    void exchangeClient.request<LoginResult>('/api/v1/auth/oidc/exchange', {
      method: 'POST', auth: false, allowLocal: true, cache: 'no-store', credentials: 'same-origin',
      json: { code, ...getAuthDevice(), client_id: getClientId() },
    }).then((result) => storeAuthSession(result, sameServer ? undefined : url.origin))
      .catch(() => setError('auth.oidcFailed'))
      .finally(() => setPending(false));
    return () => { disposed = true; };
  }, []);

  return { pending, error };
}
