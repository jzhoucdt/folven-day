import { getInviteApplicationUrl } from '@folven/auth';
import { Globe, X } from 'lucide-react';
import { isDemoMode } from '../../demo/demoMode';
import { useI18n, type MessageKey } from '../../i18n';
import { ApiError } from '../../lib/apiClient';
import { classifyNetworkError } from '../../lib/networkGuard';
import { getAuthDevice, getClientId } from '../../lib/authDevice';
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { apiClient } from '../../runtime';
import { useAliyunCaptcha, type CaptchaConfig } from './useAliyunCaptcha';
import { openExternalActionUrl } from '../../lib/safeExternalActionUrl';
import { isTauri } from '../../native/tauriBridge';
import { Turnstile } from './Turnstile';
import { AnnouncementBanner } from '../../components/AnnouncementBanner';
import { FormField } from '../../components/ui/FormField';
import { useFieldErrors } from '../../components/ui/useFieldErrors';
import type { Announcement } from '../../lib/announcements';
import { AuthCredentialsError, storeAuthSession, type LoginResult } from './authSession';
import { OidcSignIn } from './OidcSignIn';
import { OidcCallbackFeedback } from './OidcCallbackFeedback';
import './authView.css';

const authPath = '/api/v1/auth';
const folvenIdOrigin = 'https://id.jzhou.zj.cn';
const inviteRegistrationUrl = getInviteApplicationUrl({
  url: folvenIdOrigin + '/register',
  allowedOrigins: [folvenIdOrigin],
});
const field = 'grid min-w-0 gap-1.5 text-xs font-medium text-[color:var(--fv-ink-secondary)]';
const input = 'h-10 w-full min-w-0 px-3.5 rounded-lg bg-[color:var(--fv-bg-canvas)] border border-[color:var(--border-hairline)] aria-[invalid=true]:border-[color:var(--priority-high)] text-13 font-normal text-[color:var(--fv-ink-primary)] placeholder:text-[color:var(--fv-ink-tertiary)] fv-focus-ring focus:border-[color:var(--fv-accent-fill)] transition-colors';

function normalizePhone(value: string): string | null {
  const number = value.trim().replace(/[\s()-]/g, '');
  if (/^1\d{10}$/.test(number)) return `+86${number}`;
  return /^\+[1-9]\d{6,14}$/.test(number) ? number : null;
}


/** `?invite=CODE` from a shared invite link; empty when absent. */
function readInviteParam(): string {
  try { return new URLSearchParams(window.location.search).get('invite')?.trim() ?? ''; } catch { return ''; }
}

interface AuthConfig {
  auth_mode: 'password' | 'sms' | 'oidc';
  local_login_enabled?: boolean;
  oidc?: { enabled: boolean; display_name: string };
  folvenId?: boolean;
  allow_signup: boolean;
  signup_mode?: 'closed' | 'invite' | 'open';
  needs_setup?: boolean;
  announcements?: Announcement[];
  provider: 'none' | 'aliyun' | 'turnstile';
  site_key: string;
  aliyunCaptcha?: CaptchaConfig;
  terms_version?: string;
  privacy_version?: string;
}

function isJsonObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype;
}

function isAbortError(error: unknown): boolean {
  return error !== null && typeof error === 'object' && 'name' in error && error.name === 'AbortError';
}

async function loadAuthConfig(signal: AbortSignal): Promise<AuthConfig> {
  const options = { auth: false, allowLocal: true, cache: 'no-store', signal } as const;
  let next: unknown;
  try {
    next = await apiClient.request<unknown>(authPath + '/config', options);
  } catch (error) {
    if (error instanceof SyntaxError) throw new AuthInputError('auth.serverUnavailable');
    throw error;
  }
  if (!isJsonObject(next) || (next.auth_mode !== undefined && typeof next.auth_mode !== 'string')) {
    throw new AuthInputError('auth.serverUnavailable');
  }
  if (next.auth_mode === 'password' || next.auth_mode === 'sms' || next.auth_mode === 'oidc') return next as unknown as AuthConfig;

  signal.throwIfAborted();
  let idConfig: unknown;
  try {
    idConfig = await apiClient.request<unknown>('/api/id/config', options);
  } catch (error) {
    if (isAbortError(error)) throw error;
  }
  signal.throwIfAborted();
  if (!isJsonObject(idConfig)) {
    return {
      ...next,
      auth_mode: 'password',
      allow_signup: Boolean(next.allow_signup),
      provider: next.provider === 'aliyun' || next.provider === 'turnstile' ? next.provider : 'none',
      site_key: typeof next.site_key === 'string' ? next.site_key : '',
    };
  }

  const { signup_mode, captcha_enabled, captcha_prefix, captcha_scene_id, terms_version, privacy_version } = idConfig;
  const aliyunCaptcha = captcha_enabled === true && typeof captcha_prefix === 'string' && captcha_prefix
    && typeof captcha_scene_id === 'string' && captcha_scene_id
    ? { enabled: true, prefix: captcha_prefix, scene_id: captcha_scene_id, region: 'cn' }
    : undefined;
  return {
    auth_mode: 'sms',
    folvenId: true,
    allow_signup: typeof next.allow_signup === 'boolean' ? next.allow_signup : false,
    signup_mode: signup_mode === 'closed' || signup_mode === 'invite' || signup_mode === 'open' ? signup_mode : undefined,
    provider: captcha_enabled === true ? 'aliyun' : 'none',
    site_key: '',
    aliyunCaptcha,
    terms_version: typeof terms_version === 'string' ? terms_version : undefined,
    privacy_version: typeof privacy_version === 'string' ? privacy_version : undefined,
  };
}

const authDetails: Record<string, MessageKey> = {
  'Phone must be in E.164 format': 'auth.invalidPhone',
  'CAPTCHA_REQUIRED': 'auth.captchaRequired',
  'CAPTCHA_FAILED': 'auth.captchaFailed',
  'CAPTCHA_UNAVAILABLE': 'auth.captchaUnavailable',
  'CAPTCHA verification is required': 'auth.captchaRequired',
  'CAPTCHA provider unavailable': 'auth.captchaUnavailable',
  'CAPTCHA verification failed': 'auth.captchaFailed',
  '请先完成人机验证': 'auth.captchaRequired',
  '人机验证服务暂时不可用，请稍后重试': 'auth.captchaUnavailable',
  '人机验证未通过，请重试': 'auth.captchaFailed',
  'SMS login is disabled': 'auth.smsDisabled',
  'Unsupported SMS template': 'auth.unsupportedTemplate',
  'Please wait before requesting another code': 'auth.rateLimit',
  'Daily SMS limit reached': 'auth.dailySmsLimit',
  'SMS delivery failed': 'auth.smsFailed',
  'Invalid verification code': 'auth.invalidCode',
  'Invalid or expired verification code': 'auth.invalidCode',
  'Password login is disabled': 'auth.passwordUnavailable',
  'Invalid username, email or password': 'auth.invalidPassword',
  'Account signup is disabled': 'auth.signupDisabled',
  'Account is disabled': 'auth.accountDisabled',
  'An invite code is required': 'auth.inviteRequired',
  'INVITE_REQUIRED': 'auth.inviteRequired',
  'INVITE_INVALID': 'auth.inviteInvalid',
  'INVITE_REVOKED': 'auth.inviteRevoked',
  'INVITE_EXPIRED': 'auth.inviteExpired',
  'INVITE_EXHAUSTED': 'auth.inviteExhausted',
  'SIGNUP_CLOSED': 'auth.signupDisabled',
  'TERMS_REQUIRED': 'auth.termsRequired',
  'ACCOUNT_EXISTS': 'auth.accountExists',
  'Phone is already registered': 'auth.phoneExists',
  'Account already exists': 'auth.phoneExists',
  'OTP_INVALID': 'auth.invalidCode',
  'Invalid invite code': 'auth.inviteInvalid',
  'Invite code was revoked': 'auth.inviteRevoked',
  'Invite code expired': 'auth.inviteExpired',
  'Invite code has no uses remaining': 'auth.inviteExhausted',
  'Invite code has been revoked': 'auth.inviteRevoked',
  'Invite code has expired': 'auth.inviteExpired',
  'Invite code is exhausted': 'auth.inviteExhausted',
  'That username or email is already in use': 'auth.accountExists',
  'Provide a username or email': 'auth.accountIdentifierRequired',
  'Username must be 1–64 letters, numbers, dots, underscores or hyphens': 'auth.usernameRules',
  'Invalid email address': 'auth.invalidEmail',
  'Password must be 8–1024 characters': 'auth.passwordLength',
};

type AuthField =
  | 'server'
  | 'username'
  | 'email'
  | 'password'
  | 'confirmPassword'
  | 'inviteCode'
  | 'phone'
  | 'code'
  | 'acceptedTerms'
  | 'identifier';

function fieldForAuthError(key: MessageKey, context: { setup: boolean; signup: boolean }): AuthField | undefined {
  switch (key) {
    case 'auth.serverRequired':
    case 'auth.invalidServer':
      return 'server';
    case 'auth.usernameRules':
    case 'auth.accountExists':
      return 'username';
    case 'auth.accountIdentifierRequired':
      return context.setup || context.signup ? 'username' : 'identifier';
    case 'auth.invalidEmail':
      return 'email';
    case 'auth.passwordLength':
    case 'auth.invalidPassword':
      return 'password';
    case 'auth.passwordMismatch':
      return 'confirmPassword';
    case 'auth.inviteRequired':
    case 'auth.inviteInvalid':
    case 'auth.inviteRevoked':
    case 'auth.inviteExpired':
    case 'auth.inviteExhausted':
      return 'inviteCode';
    case 'auth.invalidPhone':
    case 'auth.phoneExists':
      return 'phone';
    case 'auth.invalidCode':
    case 'auth.enterCode':
      return 'code';
    case 'auth.termsRequired':
      return 'acceptedTerms';
    default:
      return undefined;
  }
}

class AuthInputError extends Error {
  constructor(readonly key: MessageKey) {
    super(key);
  }
}

function authErrorKey(error: unknown): MessageKey {
  if (error instanceof AuthInputError) return error.key;
  if (error instanceof AuthCredentialsError) return 'auth.credentialsMissing';
  if (error instanceof ApiError) {
    const { body } = error;
    const detail = typeof body === 'string' ? body : body && typeof body === 'object' && 'detail' in body
      ? typeof body.detail === 'string' ? body.detail
        : body.detail && typeof body.detail === 'object' && 'code' in body.detail ? body.detail.code : undefined
      : undefined;
    if (typeof detail === 'string' && Object.hasOwn(authDetails, detail)) {
      const key = authDetails[detail];
      if (key) return key;
    }
    const apiNetworkKind = classifyNetworkError(error);
    if (apiNetworkKind) return `error.network.${apiNetworkKind}` as MessageKey;
    if (error.status === 429) return 'error.rateLimit';
    if (error.status >= 500) return 'error.serviceDown';
  }
  const networkKind = classifyNetworkError(error);
  if (networkKind) return `error.network.${networkKind}` as MessageKey;
  if (error instanceof DOMException && error.name === 'TimeoutError') return 'error.timeout';
  return 'auth.requestFailed';
}

const button = 'h-10 rounded-lg bg-[color:var(--fv-accent-fill)] px-3 text-xs font-medium text-[color:var(--fv-accent-text-on)] hover:bg-[color:var(--fv-accent-fill-hover)] disabled:opacity-40 disabled:hover:bg-[color:var(--fv-accent-fill)]';
const iconButton = 'auth-icon-button rounded-[var(--fv-r-sm)] text-[color:var(--fv-ink-secondary)] hover:bg-[color:var(--fv-bg-subtle)] hover:text-[color:var(--fv-ink-primary)]';

interface AuthViewProps {
  oidcError?: MessageKey;
  oidcPending?: boolean;
  serverUrl?: string;
  onAuthenticated?: () => void;
  onClose?: () => void;
}

export function AuthView({ oidcError, oidcPending = false, serverUrl, onAuthenticated, onClose }: AuthViewProps) {
  const { isZh, setLanguage, t } = useI18n();
  const modal = onClose !== undefined;
  const native = apiClient.isNative();
  const initialServer = native ? serverUrl?.trim() ?? '' : '';
  const [server, setServer] = useState(initialServer);
  const [useSelfHosted, setUseSelfHosted] = useState(Boolean(initialServer));
  const [config, setConfig] = useState<AuthConfig>();
  const [identifier, setIdentifier] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [code, setCode] = useState('');
  const [signup, setSignup] = useState(false);
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [inviteCode, setInviteCode] = useState(readInviteParam);
  const [busy, setBusy] = useState(false);
  const [desktopOidcPending, setDesktopOidcPending] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [captchaToken, setCaptchaToken] = useState('');
  const [captchaReset, setCaptchaReset] = useState(0);
  const [statusMessage, setStatusMessage] = useState<MessageKey>();
  const errors = useFieldErrors<AuthField, MessageKey>();
  const dialog = useRef<HTMLDialogElement>(null);
  const configRequest = useRef<AbortController | undefined>(undefined);
  const formRequest = useRef<AbortController | undefined>(undefined);
  const sms = config?.auth_mode === 'sms';
  const folvenId = sms && config?.folvenId === true;
  const setup = config?.needs_setup === true && !isDemoMode();
  const oidcOnly = !setup && (config?.auth_mode === 'oidc' || config?.local_login_enabled === false);
  const oidcBusy = oidcPending || desktopOidcPending;
  const signupMode = config?.signup_mode ?? (config?.allow_signup ? 'open' : 'closed');
  const signupAllowed = signupMode !== 'closed';
  const inviteRequired = signupMode === 'invite';
  const captchaAction = !setup && !oidcOnly && (sms || signup);

  function clearFeedback() {
    setStatusMessage(undefined);
    errors.clearAll();
  }

  function reportStatus(message: MessageKey) {
    errors.clearAll();
    setStatusMessage(message);
  }

  function reportError(key: MessageKey, explicitField?: AuthField) {
    setStatusMessage(undefined);
    const target = explicitField ?? fieldForAuthError(key, { setup, signup });
    if (target && errors.hasField(target)) {
      const next: Partial<Record<AuthField, MessageKey>> = { [target]: key };
      errors.setFieldErrors(next);
      errors.focusFirstError(next);
      return;
    }
    errors.clearAll();
    errors.setFormError(key);
  }

  const fieldError = (name: AuthField): string | undefined => {
    const key = errors.fieldErrors[name];
    return key ? t(key) : undefined;
  };

  const aliyun = useAliyunCaptcha(captchaAction && config?.provider === 'aliyun', async (token, meta) => {
    const { ok, errorKey } = await authenticate(sms ? 'send' : 'signup', token, meta);
    return { captchaResult: errorKey !== 'auth.captchaRequired' && errorKey !== 'auth.captchaFailed', bizResult: ok };
  }, config?.aliyunCaptcha, () => reportError('auth.captchaFailed'));

  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return;
    element.open = true;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (document.getElementById('aliyunCaptcha-window-popup')) return;
      event.preventDefault();
      onClose?.();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      element.open = false;
    };
  }, [modal, onClose]);

  useEffect(() => {
    if (!seconds) return;
    const timer = window.setTimeout(() => setSeconds((value) => value - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [seconds]);

  async function connect(value: string, selfHosted = useSelfHosted): Promise<AuthConfig> {
    if (native && !value.trim() && (selfHosted || !apiClient.getOfficialBaseUrl())) throw new AuthInputError('auth.serverRequired');
    configRequest.current?.abort();
    const request = new AbortController();
    configRequest.current = request;
    try { apiClient.setBaseUrl(value); } catch { throw new AuthInputError('auth.invalidServer'); }
    const next = await loadAuthConfig(request.signal);
    request.signal.throwIfAborted();
    setConfig(next);
    if (next.auth_mode === 'password' && next.signup_mode === 'invite' && readInviteParam()) setSignup(true);
    return next;
  }

  function discover(value: string, selfHosted: boolean) {
    if (navigator.onLine === false) return;
    void connect(value, selfHosted).catch((error: unknown) => {
      if (!isAbortError(error)) {
        reportError(authErrorKey(error));
      }
    });
  }

  useEffect(() => {
    const custom = Boolean(initialServer);
    setUseSelfHosted(custom);
    updateServer(initialServer);
    if (!native || custom || apiClient.getOfficialBaseUrl()) discover(initialServer, custom);
    return () => {
      configRequest.current?.abort();
      formRequest.current?.abort();
    };
  }, [initialServer, native]);

  function updateServer(value: string) {
    configRequest.current?.abort();
    setServer(value);
    setConfig(undefined);
    setCaptchaToken('');
    setSignup(false);
    setSeconds(0);
    setCode('');
    setPassword('');
    clearFeedback();
  }

  function toggleSelfHosted() {
    setUseSelfHosted(!useSelfHosted);
    updateServer('');
    if (useSelfHosted && apiClient.getOfficialBaseUrl()) discover('', false);
  }

  async function authenticate(action: 'send' | 'login' | 'signup', token?: string, options?: { silentCaptchaFail?: boolean }): Promise<{ ok: boolean; errorKey?: MessageKey }> {
    setBusy(true);
    clearFeedback();
    let useFolvenId = folvenId;
    try {
      const settings = config ?? await connect(server);
      const smsMode = settings.auth_mode === 'sms';
      useFolvenId = smsMode && settings.folvenId === true;
      const isSignup = action === 'signup' || (useFolvenId && action === 'send' && signup);
      if (smsMode && action === 'login' && !sms) return { ok: false };
      const number = smsMode ? normalizePhone(phone) : null;
      if (smsMode && !number) throw new AuthInputError('auth.invalidPhone');
      if (isSignup && settings.signup_mode === 'invite' && !inviteCode.trim()) throw new AuthInputError('auth.inviteRequired');
      if ((action === 'send' || (action === 'signup' && !smsMode)) && settings.provider !== 'none' && !token) {
        throw new AuthInputError('auth.captchaRequired');
      }
      if (useFolvenId && action === 'signup' && !acceptedTerms) throw new AuthInputError('auth.termsRequired');
      if (useFolvenId && isSignup && settings.signup_mode === 'invite') {
        await apiClient.request('/api/id/invites/validate', {
          method: 'POST', auth: false, allowLocal: true, cache: 'no-store',
          json: { code: inviteCode.trim() },
        });
      }
      const endpoint = useFolvenId
        ? action === 'send' ? '/api/id/sms/send-code' : action === 'signup' ? '/api/id/register' : '/api/id/login'
        : authPath + (action === 'send' ? '/sms/send' : action === 'signup' ? '/signup' : smsMode ? '/verify-code' : '/login');
      const credentials = action === 'send' ? useFolvenId
        ? { phone: number, purpose: signup ? 'register' : 'login', invite_code: signup && settings.signup_mode === 'invite' ? inviteCode.trim() : undefined, captcha_verify_param: token }
        : { phone: number, captcha_verify_param: token }
        : useFolvenId && action === 'signup' ? {
          phone: number, sms_code: code, invite_code: settings.signup_mode === 'invite' ? inviteCode.trim() : undefined,
          terms_accepted: true, terms_version: settings.terms_version, privacy_version: settings.privacy_version,
        }
        : action === 'signup' ? { username: username.trim() || undefined, email: email.trim() || undefined, password, captcha_verify_param: token, invite_code: settings.signup_mode === 'invite' ? inviteCode.trim() : undefined }
        : useFolvenId ? { phone: number, sms_code: code }
        : smsMode ? { phone: number, code } : { identifier, password };
      const request = new AbortController();
      formRequest.current = request;
      const result = await apiClient.request<LoginResult>(endpoint, {
        method: 'POST', auth: false, allowLocal: true, cache: 'no-store', signal: request.signal,
        json: action === 'send' ? credentials : { ...credentials, ...getAuthDevice(), client_id: getClientId() },
      });
      request.signal.throwIfAborted();
      if (action === 'send') {
        setSeconds(60);
        reportStatus('auth.smsSent');
      } else if (action === 'signup' && !useFolvenId) {
        setIdentifier(username.trim() || email.trim());
        setSignup(false);
        setPassword('');
        reportStatus('auth.accountCreated');
      } else {
        if (!result?.user?.id || (useFolvenId && !result.access_token)) throw new AuthCredentialsError();
        storeAuthSession(result);
        onAuthenticated?.();
      }
      return { ok: true };
    } catch (error) {
      const key = authErrorKey(error);
      const isPhoneExists = useFolvenId && action === 'signup' && key === 'auth.accountExists';
      const errorKey = isPhoneExists ? 'auth.phoneExists' : key;
      if (!(errorKey === 'auth.captchaFailed' && options?.silentCaptchaFail === true)) {
        reportError(errorKey);
      }
      return { ok: false, errorKey };
    } finally {
      if (action !== 'login') {
        setCaptchaToken('');
        setCaptchaReset((value) => value + 1);
      }
      setBusy(false);
    }
  }

  async function setupAdmin() {
    setBusy(true);
    clearFeedback();
    try {
      if (!config) await connect(server);
      if (!username.trim() && !email.trim()) throw new AuthInputError('auth.accountIdentifierRequired');
      if (password.length < 8 || password.length > 1024) throw new AuthInputError('auth.passwordLength');
      if (password !== confirmPassword) throw new AuthInputError('auth.passwordMismatch');
      const request = new AbortController();
      formRequest.current = request;
      const result = await apiClient.request<LoginResult>(authPath + '/setup', {
        method: 'POST', auth: false, allowLocal: true, cache: 'no-store', signal: request.signal,
        json: { username: username.trim() || undefined, email: email.trim() || undefined, password, ...getAuthDevice(), client_id: getClientId() },
      });
      request.signal.throwIfAborted();
      if (!result?.user?.id) throw new AuthCredentialsError();
      storeAuthSession(result);
      onAuthenticated?.();
    } catch (error) {
      if (error instanceof ApiError && error.status === 403) {
        // Another admin finished setup first: fall back to the normal sign-in form.
        setPassword('');
        setConfirmPassword('');
        setIdentifier(username.trim() || email.trim());
        try { await connect(server); } catch { setConfig((current) => current && { ...current, needs_setup: false }); }
        reportStatus('auth.setupAlreadyDone');
      } else reportError(authErrorKey(error));
    } finally {
      setBusy(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (oidcOnly || oidcBusy) return;
    if (!config) {
      setBusy(true);
      clearFeedback();
      try { await connect(server); }
      catch (error) { reportError(authErrorKey(error)); }
      finally { setBusy(false); }
      return;
    }
    if (setup) {
      await setupAdmin();
      return;
    }
    if (signup && !sms && aliyun.enabled) {
      const error = await aliyun.open();
      if (error) reportError(error);
      return;
    }
    await authenticate(signup ? 'signup' : 'login', captchaToken);
  }

  async function sendCode() {
    if (!normalizePhone(phone)) {
      reportError('auth.invalidPhone', 'phone');
      return;
    }
    if (folvenId && signup && inviteRequired && !inviteCode.trim()) {
      reportError('auth.inviteRequired', 'inviteCode');
      return;
    }
    let current = config;
    if (!current) {
      setBusy(true);
      clearFeedback();
      try {
        current = await connect(server);
      } catch (error) {
        reportError(authErrorKey(error));
        return;
      } finally {
        setBusy(false);
      }
    }
    if (current.provider === 'aliyun') {
      const error = await aliyun.open(current.aliyunCaptcha);
      if (error) reportError(error);
    } else {
      await authenticate('send', captchaToken);
    }
  }

  const renderInviteField = (footer?: ReactNode) => (
    <FormField
      label={t('auth.inviteCode')}
      className={field}
      error={fieldError('inviteCode')}
      announceError={errors.isAlertField('inviteCode')}
      footer={footer}
    >
      {(_id, controlProps) => (
        <input
          {...controlProps}
          ref={errors.registerField('inviteCode')}
          className={input}
          name="invite_code"
          autoComplete="off"
          spellCheck={false}
          autoCapitalize="characters"
          required
          placeholder="DAILY-XXXX-XXXX"
          value={inviteCode}
          onChange={(event) => {
            setInviteCode(event.target.value);
            errors.clearFieldError('inviteCode');
          }}
        />
      )}
    </FormField>
  );
  const oidcSignIn = config && !setup && <OidcSignIn variant={oidcOnly ? 'primary' : 'secondary'} server={server} inviteCode={inviteCode}
    discoveredProvider={config.oidc} disabled={busy || oidcBusy || (!oidcOnly && aliyun.opening)}
    onAuthenticated={onAuthenticated} onError={(key) => reportError(key)}
    onPendingChange={setDesktopOidcPending} />;

  const card = (
      <section className="auth-card w-full max-w-sm p-5 sm:p-7">
        <header className="flex items-center gap-3 mb-6">
          <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl border border-[color:var(--fv-border-hair)] bg-[color:var(--surface)] p-1.5">
            <img src={`${import.meta.env.BASE_URL}icons/folven-mark-glyph.svg`} alt="" className="folven-mark-light size-full" />
            <img src={`${import.meta.env.BASE_URL}icons/folven-mark-glyph-dark.svg`} alt="" className="folven-mark-dark size-full" />
          </span>
          <h1 id="auth-title" className="min-w-0 flex-1 text-20 font-semibold">{t('suite.idName')}</h1>
          {onClose ? <button type="button" aria-label={t('app.close')} onClick={onClose} className={iconButton}>
            <X className="size-4" aria-hidden />
          </button> : <button type="button" aria-label={t('auth.switchLanguage')} title={t('auth.switchLanguage')}
            className={iconButton}
            onClick={() => { setLanguage(isZh ? 'en-US' : 'zh-CN'); setCaptchaToken(''); }}>
            <Globe className="size-4" aria-hidden />
          </button>}
        </header>
        {config?.announcements?.length ? <div className="mb-4"><AnnouncementBanner announcements={config.announcements} /></div> : null}
        {setup && <div className="-mt-2 mb-5 grid gap-1.5">
          <h2 className="text-base font-semibold text-[color:var(--text-primary)]">{t('auth.setupTitle')}</h2>
          <p className="text-xs leading-relaxed text-[color:var(--text-secondary)]">{t('auth.setupSubtitle')}</p>
        </div>}
        <form className="grid gap-3.5" onSubmit={(event) => void submit(event)}>
          <OidcCallbackFeedback error={oidcError} pending={oidcPending} />
          {native && useSelfHosted && !oidcOnly && (
            <FormField
              label={t('auth.serverAddress')}
              className={field}
              error={fieldError('server')}
              announceError={errors.isAlertField('server')}
            >
              {(_id, controlProps) => (
                <input
                  {...controlProps}
                  ref={errors.registerField('server')}
                  className={input}
                  inputMode="url"
                  autoComplete="url"
                  spellCheck={false}
                  autoCapitalize="none"
                  required
                  placeholder="https://day.example.com"
                  value={server}
                  disabled={busy || aliyun.opening}
                  onChange={(event) => updateServer(event.target.value)}
                />
              )}
            </FormField>
          )}
          {!config ? null : oidcOnly ? inviteRequired && renderInviteField() : setup ? <>
            <FormField
              label={t('auth.username')}
              className={field}
              error={fieldError('username')}
              announceError={errors.isAlertField('username')}
            >
              {(_id, controlProps) => (
                <input
                  {...controlProps}
                  ref={errors.registerField('username')}
                  className={input}
                  name="username"
                  autoComplete="username"
                  required
                  value={username}
                  onChange={(event) => {
                    setUsername(event.target.value);
                    errors.clearFieldError('username');
                  }}
                />
              )}
            </FormField>
            <FormField
              label={t('auth.email')}
              className={field}
              error={fieldError('email')}
              announceError={errors.isAlertField('email')}
            >
              {(_id, controlProps) => (
                <input
                  {...controlProps}
                  ref={errors.registerField('email')}
                  className={input}
                  name="email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(event) => {
                    setEmail(event.target.value);
                    errors.clearFieldError('email');
                  }}
                />
              )}
            </FormField>
            <FormField
              label={t('auth.password')}
              className={field}
              error={fieldError('password')}
              announceError={errors.isAlertField('password')}
            >
              {(_id, controlProps) => (
                <input
                  {...controlProps}
                  ref={errors.registerField('password')}
                  className={input}
                  name="password"
                  type="password"
                  required
                  minLength={8}
                  autoComplete="new-password"
                  value={password}
                  onChange={(event) => {
                    setPassword(event.target.value);
                    errors.clearFieldError('password');
                  }}
                />
              )}
            </FormField>
            <FormField
              label={t('auth.confirmPassword')}
              className={field}
              error={fieldError('confirmPassword')}
              announceError={errors.isAlertField('confirmPassword')}
            >
              {(_id, controlProps) => (
                <input
                  {...controlProps}
                  ref={errors.registerField('confirmPassword')}
                  className={input}
                  name="confirm_password"
                  type="password"
                  required
                  minLength={8}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(event) => {
                    setConfirmPassword(event.target.value);
                    errors.clearFieldError('confirmPassword');
                  }}
                />
              )}
            </FormField>
          </> : sms ? <>
            {signup && inviteRequired && renderInviteField(
              inviteRegistrationUrl ? (
                <a
                  href={inviteRegistrationUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="justify-self-start text-xs text-[color:var(--fv-ink-secondary)] underline-offset-4 hover:underline"
                  onClick={(event) => {
                    if (!isTauri()) return;
                    event.preventDefault();
                    void openExternalActionUrl(inviteRegistrationUrl, folvenIdOrigin);
                  }}
                >
                  {t('auth.applyForInvite')}
                </a>
              ) : undefined,
            )}
            <FormField
              label={t('auth.phone')}
              className={field}
              error={fieldError('phone')}
              announceError={errors.isAlertField('phone')}
            >
              {(_id, controlProps) => (
                <input
                  {...controlProps}
                  ref={errors.registerField('phone')}
                  className={input}
                  type="tel"
                  autoComplete="tel"
                  required
                  value={phone}
                  onChange={(event) => {
                    setPhone(event.target.value);
                    errors.clearFieldError('phone');
                  }}
                />
              )}
            </FormField>
            <FormField
              label={t('auth.code')}
              className={field}
              error={fieldError('code')}
              announceError={errors.isAlertField('code')}
            >
              {(_id, controlProps) => (
                <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 items-start">
                  <input
                    {...controlProps}
                    ref={errors.registerField('code')}
                    className={input}
                    autoComplete="one-time-code"
                    inputMode="numeric"
                    pattern="[0-9]{6}"
                    required
                    value={code}
                    onChange={(event) => {
                      setCode(event.target.value.replace(/\D/g, '').slice(0, 6));
                      errors.clearFieldError('code');
                    }}
                  />
                  <button
                    type="button"
                    className={button}
                    disabled={busy || oidcBusy || seconds > 0 || aliyun.opening}
                    onClick={() => void sendCode()}
                  >
                    {seconds > 0 ? t('auth.resendCountdown', { count: seconds }) : t('auth.getCode')}
                  </button>
                </div>
              )}
            </FormField>
            {folvenId && signup && (
              <FormField
                label={t('auth.termsConsent', { terms: config?.terms_version || 'v1', privacy: config?.privacy_version || 'v1' })}
                className="grid gap-1"
                inline
                inlineRowClassName="flex items-start gap-2 text-xs leading-relaxed text-[color:var(--fv-ink-secondary)]"
                error={fieldError('acceptedTerms')}
                announceError={errors.isAlertField('acceptedTerms')}
              >
                {(_id, controlProps) => (
                  <input
                    {...controlProps}
                    ref={errors.registerField('acceptedTerms')}
                    className="mt-0.5"
                    type="checkbox"
                    checked={acceptedTerms}
                    onChange={(event) => {
                      setAcceptedTerms(event.target.checked);
                      errors.clearFieldError('acceptedTerms');
                    }}
                  />
                )}
              </FormField>
            )}
          </> : <>
            {signup ? <>
              <FormField
                label={t('auth.username')}
                className={field}
                error={fieldError('username')}
                announceError={errors.isAlertField('username')}
              >
                {(_id, controlProps) => (
                  <input
                    {...controlProps}
                    ref={errors.registerField('username')}
                    className={input}
                    autoComplete="username"
                    value={username}
                    onChange={(event) => {
                      setUsername(event.target.value);
                      errors.clearFieldError('username');
                    }}
                  />
                )}
              </FormField>
              <FormField
                label={t('auth.email')}
                className={field}
                error={fieldError('email')}
                announceError={errors.isAlertField('email')}
              >
                {(_id, controlProps) => (
                  <input
                    {...controlProps}
                    ref={errors.registerField('email')}
                    className={input}
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(event) => {
                      setEmail(event.target.value);
                      errors.clearFieldError('email');
                    }}
                  />
                )}
              </FormField>
              {inviteRequired && renderInviteField()}
            </> : (
              <FormField
                label={t('auth.usernameOrEmail')}
                className={field}
                error={fieldError('identifier')}
                announceError={errors.isAlertField('identifier')}
              >
                {(_id, controlProps) => (
                  <input
                    {...controlProps}
                    ref={errors.registerField('identifier')}
                    className={input}
                    autoComplete="username"
                    required
                    value={identifier}
                    onChange={(event) => {
                      setIdentifier(event.target.value);
                      errors.clearFieldError('identifier');
                    }}
                  />
                )}
              </FormField>
            )}
            <FormField
              label={t('auth.password')}
              className={field}
              error={fieldError('password')}
              announceError={errors.isAlertField('password')}
            >
              {(_id, controlProps) => (
                <input
                  {...controlProps}
                  ref={errors.registerField('password')}
                  className={input}
                  type="password"
                  required
                  minLength={signup ? 8 : undefined}
                  autoComplete={signup ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(event) => {
                    setPassword(event.target.value);
                    errors.clearFieldError('password');
                  }}
                />
              )}
            </FormField>
          </>}
          {captchaAction && config?.provider === 'aliyun' && <>
            <div id="aliyun-captcha-element" />
            <button id="aliyun-captcha-trigger" type="button" hidden tabIndex={-1} aria-hidden="true" />
          </>}
          {captchaAction && config?.provider === 'turnstile' && <Turnstile key={captchaReset} siteKey={config.site_key} onToken={setCaptchaToken} />}
          {errors.formError && <p className="text-xs text-[color:var(--priority-high)]" role="alert">{t(errors.formError)}</p>}
          {!errors.formError && statusMessage && <p className="text-xs text-[color:var(--text-secondary)]" role="status">{t(statusMessage)}</p>}
          {oidcOnly ? oidcSignIn : <button className={button} type="submit" disabled={busy || aliyun.opening || oidcBusy}>
            {busy ? t('auth.working') : useSelfHosted && !config ? t('auth.applyServer') : setup ? t('auth.setupSubmit') : signup ? t('auth.signUp') : t('auth.signIn')}
          </button>}
          {native && <button type="button" className="justify-self-start text-xs text-[color:var(--fv-ink-tertiary)] hover:text-[color:var(--fv-ink-secondary)]"
            aria-expanded={useSelfHosted} disabled={busy || aliyun.opening} onClick={toggleSelfHosted}>
            {t(useSelfHosted ? 'auth.useOfficialServer' : 'auth.useSelfHosted')}
          </button>}
          {!oidcOnly && !setup && folvenId && signup && <button type="button" className="justify-self-start text-xs text-[color:var(--text-secondary)]"
            disabled={busy || aliyun.opening || oidcBusy} onClick={() => { setSignup(false); setCode(''); setCaptchaToken(''); clearFeedback(); setAcceptedTerms(false); }}>
            {t('auth.backToSignIn')}
          </button>}
          {!oidcOnly && !setup && folvenId && !signup && signupAllowed && <button type="button" className="justify-self-start text-xs text-[color:var(--text-secondary)]"
            disabled={busy || aliyun.opening || oidcBusy} onClick={() => { setSignup(true); setCode(''); setCaptchaToken(''); clearFeedback(); }}>
            {t('auth.createAccount')}
          </button>}
          {!oidcOnly && !setup && folvenId && !signup && !signupAllowed && <p className="text-xs text-[color:var(--text-tertiary)]">{t('auth.signupDisabled')}</p>}
          {!oidcOnly && !setup && !sms && signupAllowed && <button type="button" className="text-xs text-[color:var(--text-secondary)]"
            disabled={busy || aliyun.opening || oidcBusy} onClick={() => { setSignup(!signup); setCaptchaToken(''); clearFeedback(); }}>
            {signup ? t('auth.backToSignIn') : t('auth.createAccount')}
          </button>}
          {!oidcOnly && oidcSignIn}
        </form>
      </section>
  );

  return onClose ? (
    <div className="auth-backdrop" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <dialog ref={dialog} className="auth-dialog" aria-labelledby="auth-title" aria-modal="true"
        onCancel={(event) => { event.preventDefault(); onClose(); }}>
        {card}
      </dialog>
    </div>
  ) : (
    <main className="grid min-h-dvh place-items-center bg-[color:var(--surface-inset)] p-4" aria-labelledby="auth-title">
      {card}
    </main>
  );
}
