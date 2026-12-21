import { useCallback, useEffect, useRef, useState } from 'react';
import { getLocale, useI18n } from '../../i18n';
import { apiClient } from '../../runtime';

export interface CaptchaConfig { enabled: boolean; prefix: string; scene_id: string; region: string }
export interface CaptchaOutcome { captchaResult: boolean; bizResult: boolean }
export interface CaptchaVerifyMeta { silentCaptchaFail: boolean }

interface CaptchaInstance { destroy?: () => void; __isFailoverStub?: boolean }
interface CaptchaAttempt { instance?: CaptchaInstance; verifyCount: number; pendingCaptchaFail: boolean }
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
let sdkLoading: Promise<void> | null = null;

function applyGlobalConfig(config: CaptchaConfig) {
  window.AliyunCaptchaConfig = { region: config.region || 'cn', prefix: config.prefix };
}

function loadSdk(config: CaptchaConfig): Promise<void> {
  if (typeof window.initAliyunCaptcha === 'function') return Promise.resolve();
  sdkLoading ??= new Promise<void>((resolve, reject) => {
    applyGlobalConfig(config);
    const script = document.createElement('script');
    script.src = sdkUrl;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      sdkLoading = null;
      script.remove();
      reject(new CaptchaScriptError());
    };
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
  try { instance?.destroy?.(); } catch { /* Already torn down. */ }
}

function teardownInstance(instance?: CaptchaInstance) {
  destroyInstance(instance);
  try { window.destroyCaptcha?.(); } catch { /* Already torn down. */ }
  document.getElementById('aliyunCaptcha-mask')?.remove();
  document.getElementById('aliyunCaptcha-window-popup')?.remove();
}

/**
 * Loads the public captcha config once, preloads the SDK when active, and opens a fresh
 * Aliyun Captcha 2.0 popup on demand via `immediate: true` whenever `open()` is called.
 */
export function useAliyunCaptcha(active: boolean, verify: (param: string, meta?: CaptchaVerifyMeta) => Promise<CaptchaOutcome>, discoveredConfig?: CaptchaConfig, onClose?: () => void) {
  const { locale } = useI18n();
  const [config, setConfig] = useState<CaptchaConfig | null>(null);
  const [opening, setOpening] = useState(false);
  const verifyRef = useRef(verify);
  const onCloseRef = useRef(onClose);
  const openingRef = useRef(false);
  const verifyingRef = useRef(false);
  const attemptRef = useRef<CaptchaAttempt | undefined>(undefined);
  const configRequestRef = useRef<Promise<CaptchaConfig | null> | null>(null);
  const configRef = useRef<CaptchaConfig | null>(null);
  const activeConfig = discoveredConfig ?? config;

  useEffect(() => { verifyRef.current = verify; });
  useEffect(() => { onCloseRef.current = onClose; });

  const teardown = useCallback(() => {
    const attempt = attemptRef.current;
    attemptRef.current = undefined;
    verifyingRef.current = false;
    teardownInstance(attempt?.instance);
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

  const open = useCallback(async (): Promise<CaptchaErrorKey | null> => {
    if (openingRef.current) return null;
    openingRef.current = true;
    teardown();
    const attempt: CaptchaAttempt = { verifyCount: 0, pendingCaptchaFail: false };
    attemptRef.current = attempt;
    setOpening(true);
    let readyTimer: number | undefined;
    try {
      const activeConfig = await ensureConfig();
      if (!activeConfig || attemptRef.current !== attempt) return null;
      await loadSdk(activeConfig);
      if (attemptRef.current !== attempt) return null;
      if (typeof window.initAliyunCaptcha !== 'function') {
        return 'auth.captchaNotReady';
      }
      applyGlobalConfig(activeConfig);
      let resolveInstance: (() => void) | undefined;
      const instanceReady = new Promise<void>((resolve) => { resolveInstance = resolve; });
      const initialized = window.initAliyunCaptcha({
        SceneId: activeConfig.scene_id,
        prefix: activeConfig.prefix,
        region: activeConfig.region || 'cn',
        mode: 'popup',
        element: '#aliyun-captcha-element',
        button: '#aliyun-captcha-trigger',
        immediate: true,
        captchaVerifyCallback: async (captchaVerifyParam: unknown): Promise<CaptchaOutcome> => {
          if (attemptRef.current !== attempt || verifyingRef.current || typeof captchaVerifyParam !== 'string' || !captchaVerifyParam.trim()) {
            return { captchaResult: false, bizResult: false };
          }
          verifyingRef.current = true;
          attempt.verifyCount += 1;
          const silentCaptchaFail = attempt.verifyCount === 1;
          try {
            const outcome = await verifyRef.current(captchaVerifyParam, { silentCaptchaFail });
            attempt.pendingCaptchaFail = !outcome.captchaResult && silentCaptchaFail;
            return outcome;
          } catch {
            attempt.pendingCaptchaFail = false;
            return { captchaResult: true, bizResult: false };
          } finally {
            if (attemptRef.current === attempt) verifyingRef.current = false;
          }
        },
        onClose: () => {
          if (attemptRef.current !== attempt) return;
          if (attempt.pendingCaptchaFail) {
            attempt.pendingCaptchaFail = false;
            onCloseRef.current?.();
          }
        },
        onBizResultCallback: () => undefined,
        getInstance: (value: CaptchaInstance) => {
          if (attemptRef.current !== attempt) {
            destroyInstance(value);
            return;
          }
          attempt.instance = value;
          resolveInstance?.();
        },
        slideStyle: { width: Math.max(220, Math.min(320, window.innerWidth - 48)), height: 40 },
        language: getLocale() === 'zh-CN' ? 'cn' : 'en',
      });
      await Promise.race([
        Promise.all([Promise.resolve(initialized), instanceReady]),
        new Promise<never>((_, reject) => {
          readyTimer = window.setTimeout(() => reject(new Error('captcha-init-timeout')), 4000);
        }),
      ]);
      if (attemptRef.current !== attempt) return null;
      if (attempt.instance?.__isFailoverStub) {
        teardown();
        return 'auth.captchaLoadFailed';
      }
      return null;
    } catch (reason: unknown) {
      if (attemptRef.current !== attempt) return null;
      teardown();
      return reason instanceof CaptchaScriptError ? 'auth.captchaSdkError' : 'auth.captchaLoadFailed';
    } finally {
      if (readyTimer !== undefined) window.clearTimeout(readyTimer);
      openingRef.current = false;
      setOpening(false);
    }
  }, [ensureConfig, teardown]);

  return { enabled: active && activeConfig !== null, opening, open, ensureConfig };
}
