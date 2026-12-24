import { useCallback, useEffect, useRef, useState } from 'react';
import { getLocale, useI18n } from '../../i18n';
import { apiClient } from '../../runtime';

export interface CaptchaConfig { enabled: boolean; prefix: string; scene_id: string; region: string }
export interface CaptchaOutcome { captchaResult: boolean; bizResult: boolean }
export interface CaptchaVerifyMeta { silentCaptchaFail: boolean }

interface CaptchaInstance { destroy?: () => void; __isFailoverStub?: boolean }
interface CaptchaAttempt {
  instance?: CaptchaInstance;
  cleanup?: () => void;
}
type CaptchaErrorKey = 'auth.captchaSdkError' | 'auth.captchaNotReady' | 'auth.captchaLoadFailed';
class CaptchaScriptError extends Error {}

declare global {
  interface Window {
    AliyunCaptchaConfig?: { region: string; prefix: string };
    initAliyunCaptcha?: (options: Record<string, unknown>) => Promise<unknown> | void;
    destroyCaptcha?: () => void;
  }
}

const sdkUrl = 'https://o.alicdn.com/captcha-frontend/aliyunCaptcha/AliyunCaptcha.js';
const maskId = 'aliyunCaptcha-mask';
const popupId = 'aliyunCaptcha-window-popup';
const mountId = 'aliyun-captcha-element';
const triggerId = 'aliyun-captcha-trigger';
const failedOutcome: CaptchaOutcome = { captchaResult: false, bizResult: false };
let sdkLoading: Promise<void> | undefined;

function applyGlobalConfig(config: CaptchaConfig) {
  window.AliyunCaptchaConfig = { region: config.region || 'cn', prefix: config.prefix };
}

function loadSdk(config: CaptchaConfig): Promise<void> {
  if (typeof window.initAliyunCaptcha === 'function') return Promise.resolve();
  sdkLoading ??= new Promise<void>((resolve, reject) => {
    applyGlobalConfig(config);
    const script = document.createElement('script');
    let timer: number | undefined;
    const finish = () => {
      if (timer !== undefined) window.clearTimeout(timer);
      script.onload = null;
      script.onerror = null;
    };
    const fail = () => {
      finish();
      script.remove();
      sdkLoading = undefined;
      reject(new CaptchaScriptError());
    };
    timer = window.setTimeout(fail, 15_000);
    script.src = sdkUrl;
    script.async = true;
    script.onload = () => {
      if (typeof window.initAliyunCaptcha !== 'function') { fail(); return; }
      finish();
      sdkLoading = undefined;
      resolve();
    };
    script.onerror = fail;
    document.head.appendChild(script);
  });
  return sdkLoading;
}

function parseConfig(value: unknown): CaptchaConfig | null {
  if (!value || typeof value !== 'object') return null;
  const body = value as Record<string, unknown>;
  if (body.enabled !== true) return null;
  if (typeof body.scene_id !== 'string' || !body.scene_id || typeof body.prefix !== 'string' || !body.prefix) return null;
  return { enabled: true, prefix: body.prefix, scene_id: body.scene_id, region: typeof body.region === 'string' && body.region ? body.region : 'cn' };
}

function destroyInstance(instance?: CaptchaInstance) {
  try { instance?.destroy?.(); } catch { /* The SDK may have torn down the popup. */ }
}

function teardownInstance(instance?: CaptchaInstance) {
  destroyInstance(instance);
  try { window.destroyCaptcha?.(); } catch { /* The SDK may have torn down the popup. */ }
  document.getElementById(maskId)?.remove();
  document.getElementById(popupId)?.remove();
}

function isPopupVisible() {
  const popup = document.getElementById(popupId);
  const style = popup && window.getComputedStyle(popup);
  return Boolean(style && style.display !== 'none' && style.visibility !== 'hidden');
}

function suspendDialog(dialog: HTMLDialogElement | null) {
  if (!dialog?.open) return () => undefined;
  const activeElement = document.activeElement;
  let wasModal = false;
  try { wasModal = dialog.matches(':modal'); } catch { /* Older WebViews do not expose :modal. */ }
  // The SDK mounts its popup in document.body, outside a native modal dialog's top layer.
  if (wasModal) {
    dialog.close();
    dialog.dataset.cloudCaptcha = '';
    dialog.show();
  } else {
    dialog.dataset.cloudCaptcha = '';
  }
  return () => {
    delete dialog.dataset.cloudCaptcha;
    if (!dialog.isConnected || !dialog.open) return;
    if (wasModal) {
      dialog.close();
      dialog.showModal();
    }
    if (activeElement instanceof HTMLElement && dialog.contains(activeElement)) activeElement.focus();
  };
}

/**
 * Loads the public captcha config once, preloads the SDK when active, and opens a fresh
 * Aliyun Captcha 2.0 popup on demand using the verified Folven Canvas lifecycle:
 * dialog top-layer suspension, MutationObserver visibility tracking, triggerPopupIfNeeded,
 * silent first invisible F001 failure until interactive retry or close, Escape handling,
 * and guaranteed cleanup on every exit path.
 */
export function useAliyunCaptcha(
  active: boolean,
  verify: (param: string, meta?: CaptchaVerifyMeta) => Promise<CaptchaOutcome>,
  discoveredConfig?: CaptchaConfig,
  onClose?: () => void,
) {
  const { locale } = useI18n();
  const [config, setConfig] = useState<CaptchaConfig | null>(null);
  const [opening, setOpening] = useState(false);
  const verifyRef = useRef(verify);
  const onCloseRef = useRef(onClose);
  const openingRef = useRef(false);
  const attemptRef = useRef<CaptchaAttempt | undefined>(undefined);
  const configRequestRef = useRef<Promise<CaptchaConfig | null> | null>(null);
  const configRef = useRef<CaptchaConfig | null>(null);
  const activeConfig = discoveredConfig ?? config;

  useEffect(() => { verifyRef.current = verify; });
  useEffect(() => { onCloseRef.current = onClose; });

  const teardown = useCallback(() => {
    const attempt = attemptRef.current;
    attemptRef.current = undefined;
    if (attempt?.cleanup) {
      attempt.cleanup();
    } else {
      teardownInstance(attempt?.instance);
    }
    openingRef.current = false;
    setOpening(false);
  }, []);

  const ensureConfig = useCallback(({ force = false }: { force?: boolean } = {}): Promise<CaptchaConfig | null> => {
    if (discoveredConfig) return Promise.resolve(discoveredConfig);
    if (!force && configRef.current) return Promise.resolve(configRef.current);
    if (!force && configRequestRef.current) return configRequestRef.current;
    const request = apiClient.request<unknown>('/api/v1/auth/captcha/config', { auth: false, allowLocal: true, cache: 'no-store' })
      .then((value) => {
        const next = parseConfig(value);
        configRef.current = next;
        setConfig(next);
        return next;
      })
      .catch(() => {
        configRef.current = null;
        setConfig(null);
        return null;
      })
      .finally(() => { configRequestRef.current = null; });
    configRequestRef.current = request;
    return request;
  }, [discoveredConfig]);

  useEffect(() => {
    if (active) void ensureConfig();
  }, [active, ensureConfig]);

  // Preload SDK quietly in the background when enabled so clicking feels instant.
  useEffect(() => {
    if (!active || !activeConfig) return;
    void loadSdk(activeConfig).catch(() => undefined);
    return teardown;
  }, [active, activeConfig, locale, teardown]);

  useEffect(() => () => {
    if (attemptRef.current) teardown();
  }, [teardown]);

  const open = useCallback(async (overrideConfig?: CaptchaConfig): Promise<CaptchaErrorKey | null> => {
    if (openingRef.current) return null;
    openingRef.current = true;
    teardown();
    openingRef.current = true;
    const attempt: CaptchaAttempt = {};
    attemptRef.current = attempt;
    setOpening(true);
    let readyTimer: number | undefined;
    let openTimer: number | undefined;
    let resultTimer: number | undefined;
    let observer: MutationObserver | undefined;
    let restoreDialog: (() => void) | undefined;
    let settled = false;
    let verifying = false;
    let attempts = 0;
    let completed = false;
    let bizError = false;
    let failureReported = false;
    let wasVisible = false;
    let dismissed = false;
    let initResolved = false;
    let failoverStub = false;

    const reportFailureOnce = () => {
      if (failureReported) return;
      failureReported = true;
      onCloseRef.current?.();
    };
    const reportPendingFailure = () => {
      if (failureReported || completed || bizError || attempts < 1) return;
      failureReported = true;
      onCloseRef.current?.();
    };
    const finish = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(readyTimer);
      window.clearTimeout(openTimer);
      window.clearTimeout(resultTimer);
      observer?.disconnect();
      window.removeEventListener('keydown', handleEscape, true);
      if (attemptRef.current === attempt) attemptRef.current = undefined;
      teardownInstance(attempt.instance);
      restoreDialog?.();
      restoreDialog = undefined;
      openingRef.current = false;
      setOpening(false);
    };
    const dismiss = () => {
      if (attemptRef.current !== attempt && settled) return;
      dismissed = true;
      if (!verifying) {
        reportPendingFailure();
        finish();
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!verifying) finish();
    };
    const triggerPopupIfNeeded = () => {
      if (settled || wasVisible) return;
      if (isPopupVisible()) {
        wasVisible = true;
        window.clearTimeout(openTimer);
        return;
      }
      document.getElementById(triggerId)?.click();
    };

    attempt.cleanup = finish;

    try {
      const targetConfig = overrideConfig ?? await ensureConfig();
      if (!targetConfig || attemptRef.current !== attempt || settled) {
        finish();
        return null;
      }
      applyGlobalConfig(targetConfig);
      await loadSdk(targetConfig);
      if (attemptRef.current !== attempt || settled) {
        finish();
        return null;
      }
      if (typeof window.initAliyunCaptcha !== 'function') {
        finish();
        return 'auth.captchaNotReady';
      }
      applyGlobalConfig(targetConfig);

      const mount = document.getElementById(mountId);
      restoreDialog = suspendDialog(mount?.closest('dialog') ?? null);
      observer = new MutationObserver(() => {
        if (settled) return;
        const visible = isPopupVisible();
        if (visible) {
          wasVisible = true;
          window.clearTimeout(openTimer);
        } else if (wasVisible) {
          dismiss();
        }
      });
      observer.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['style', 'class', 'hidden'],
      });
      window.addEventListener('keydown', handleEscape, true);
      openTimer = window.setTimeout(() => {
        if (settled || wasVisible) return;
        reportFailureOnce();
        finish();
      }, 15_000);

      let resolveInstance: (() => void) | undefined;
      const instanceReady = new Promise<void>((resolve) => { resolveInstance = resolve; });
      const init = window.initAliyunCaptcha;
      const initialized = init.call(window, {
        ...window.AliyunCaptchaConfig,
        SceneId: targetConfig.scene_id,
        mode: 'popup',
        element: `#${mountId}`,
        button: `#${triggerId}`,
        immediate: true,
        language: getLocale() === 'zh-CN' ? 'cn' : 'en',
        slideStyle: { width: Math.max(220, Math.min(320, window.innerWidth - 48)), height: 40 },
        captchaVerifyCallback: async (captchaVerifyParam: unknown): Promise<CaptchaOutcome> => {
          if (settled || verifying) return failedOutcome;
          if (typeof captchaVerifyParam !== 'string' || !captchaVerifyParam.trim()) {
            reportFailureOnce();
            return failedOutcome;
          }
          attempts += 1;
          window.clearTimeout(openTimer);
          verifying = true;
          const silentCaptchaFail = attempts === 1;
          try {
            const outcome = await verifyRef.current(captchaVerifyParam, { silentCaptchaFail });
            if (outcome.captchaResult && outcome.bizResult) {
              completed = true;
              if (!settled) resultTimer = window.setTimeout(finish, 100);
              return { captchaResult: true, bizResult: true };
            }
            if (outcome.captchaResult) {
              // Non-CAPTCHA business/service error: report immediately and tear down popup.
              bizError = true;
              completed = true;
              if (!settled) resultTimer = window.setTimeout(finish, 0);
              return { captchaResult: true, bizResult: false };
            }
            verifying = false;
            if (!settled && attempts >= 2) reportPendingFailure();
            if (dismissed) {
              reportPendingFailure();
              finish();
            }
            return failedOutcome;
          } catch {
            bizError = true;
            completed = true;
            if (!settled) resultTimer = window.setTimeout(finish, 0);
            return { captchaResult: true, bizResult: false };
          }
        },
        onBizResultCallback: () => undefined,
        onFail: () => {
          if (!settled) reportFailureOnce();
        },
        onClose: dismiss,
        getInstance: (value: CaptchaInstance) => {
          if (settled || attemptRef.current !== attempt) {
            destroyInstance(value);
            return;
          }
          attempt.instance = value;
          resolveInstance?.();
          if (value.__isFailoverStub) {
            failoverStub = true;
            finish();
            return;
          }
          if (initResolved) triggerPopupIfNeeded();
        },
      });
      await Promise.race([
        Promise.all([Promise.resolve(initialized), instanceReady]),
        new Promise<never>((_, reject) => {
          readyTimer = window.setTimeout(() => reject(new Error('captcha-init-timeout')), 15_000);
        }),
      ]);
      if (failoverStub || attempt.instance?.__isFailoverStub) {
        finish();
        return 'auth.captchaLoadFailed';
      }
      if (attemptRef.current !== attempt || settled) return null;
      initResolved = true;
      triggerPopupIfNeeded();
      return null;
    } catch (reason: unknown) {
      if (attemptRef.current !== attempt || settled) return null;
      finish();
      return reason instanceof CaptchaScriptError ? 'auth.captchaSdkError' : 'auth.captchaLoadFailed';
    } finally {
      if (readyTimer !== undefined) window.clearTimeout(readyTimer);
      openingRef.current = false;
      setOpening(false);
    }
  }, [ensureConfig, teardown]);

  return { enabled: active && activeConfig !== null, opening, open, ensureConfig };
}
