import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAliyunCaptcha, type CaptchaConfig, type CaptchaOutcome, type CaptchaVerifyMeta } from './useAliyunCaptcha';

interface InitOptions {
  button: string;
  element: string;
  SceneId: string;
  prefix: string;
  region: string;
  mode: string;
  immediate: boolean;
  captchaVerifyCallback: (param: string) => Promise<CaptchaOutcome>;
  getInstance: (instance: { destroy?: () => void; __isFailoverStub?: boolean }) => void;
  onFail: () => void;
  onClose: () => void;
}

const captchaConfig: CaptchaConfig = {
  enabled: true,
  prefix: 'guf4ze',
  scene_id: '1kxu2hfs',
  region: 'cn',
};

describe('useAliyunCaptcha (ported Folven Canvas lifecycle)', () => {
  let container: HTMLElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    document.getElementById('aliyunCaptcha-mask')?.remove();
    document.getElementById('aliyunCaptcha-window-popup')?.remove();
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    document.getElementById('aliyunCaptcha-mask')?.remove();
    document.getElementById('aliyunCaptcha-window-popup')?.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function mount(
    verify: (param: string, meta?: CaptchaVerifyMeta) => Promise<CaptchaOutcome>,
    onClose = vi.fn(),
    withDialog = false,
  ) {
    let api!: ReturnType<typeof useAliyunCaptcha>;
    function Harness() {
      api = useAliyunCaptcha(true, verify, captchaConfig, onClose);
      const nodes = (
        <>
          <div id="aliyun-captcha-element" />
          <button id="aliyun-captcha-trigger" type="button" hidden tabIndex={-1} aria-hidden="true" />
        </>
      );
      return withDialog ? <dialog open>{nodes}</dialog> : nodes;
    }
    await act(async () => root.render(<Harness />));
    return { getApi: () => api, onClose };
  }

  it('clicks #aliyun-captcha-trigger after initAliyunCaptcha resolves when popup is not auto-opened', async () => {
    let triggerClicks = 0;
    let resolveInit!: () => void;
    const initReady = new Promise<void>((resolve) => { resolveInit = resolve; });
    const initMock = vi.fn((options: InitOptions) => {
      const trigger = document.querySelector<HTMLButtonElement>(options.button)!;
      trigger.addEventListener('click', () => {
        triggerClicks += 1;
        const popup = document.createElement('div');
        popup.id = 'aliyunCaptcha-window-popup';
        document.body.append(popup);
      });
      options.getInstance({ destroy: vi.fn() });
      return initReady;
    });
    vi.stubGlobal('initAliyunCaptcha', initMock);

    const { getApi } = await mount(async () => ({ captchaResult: true, bizResult: true }));
    let openPromise!: Promise<string | null>;
    await act(async () => {
      openPromise = getApi().open();
      await Promise.resolve();
    });
    expect(triggerClicks).toBe(0);
    await act(async () => {
      resolveInit();
      await openPromise;
    });
    expect(triggerClicks).toBe(1);
    expect(document.getElementById('aliyunCaptcha-window-popup')).not.toBeNull();
    expect(getApi().opening).toBe(false);
  });

  it('skips trigger click when popup is already visibly opened by initAliyunCaptcha', async () => {
    const clickSpy = vi.spyOn(HTMLButtonElement.prototype, 'click');
    const initMock = vi.fn((options: InitOptions) => {
      const popup = document.createElement('div');
      popup.id = 'aliyunCaptcha-window-popup';
      popup.style.display = 'block';
      popup.style.visibility = 'visible';
      document.body.append(popup);
      options.getInstance({ destroy: vi.fn() });
    });
    vi.stubGlobal('initAliyunCaptcha', initMock);

    const { getApi } = await mount(async () => ({ captchaResult: true, bizResult: true }));
    await act(async () => { await getApi().open(); });
    expect(clickSpy).not.toHaveBeenCalled();
  });

  it('silences first invisible F001 failure, reports second failure, and never deadlocks repeat open', async () => {
    let options!: InitOptions;
    const destroy = vi.fn();
    const initMock = vi.fn((value: InitOptions) => {
      options = value;
      value.getInstance({ destroy });
      const popup = document.createElement('div');
      popup.id = 'aliyunCaptcha-window-popup';
      document.body.append(popup);
    });
    vi.stubGlobal('initAliyunCaptcha', initMock);

    const verify = vi.fn().mockResolvedValue({ captchaResult: false, bizResult: false });
    const { getApi, onClose } = await mount(verify);
    await act(async () => { await getApi().open(); });

    await act(async () => {
      await expect(options.captchaVerifyCallback('first-f001')).resolves.toEqual({ captchaResult: false, bizResult: false });
    });
    expect(verify).toHaveBeenCalledWith('first-f001', { silentCaptchaFail: true });
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => {
      await expect(options.captchaVerifyCallback('second-fail')).resolves.toEqual({ captchaResult: false, bizResult: false });
    });
    expect(verify).toHaveBeenCalledWith('second-fail', { silentCaptchaFail: false });
    expect(onClose).toHaveBeenCalledOnce();

    // Escape closes cleanly and allows opening again without deadlock.
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(document.getElementById('aliyunCaptcha-window-popup')).toBeNull();
    expect(getApi().opening).toBe(false);

    await act(async () => { await getApi().open(); });
    expect(initMock).toHaveBeenCalledTimes(2);
    expect(document.getElementById('aliyunCaptcha-window-popup')).not.toBeNull();
    expect(getApi().opening).toBe(false);
  });

  it('reports pending first failure on popup close and marks dialog with data-cloud-captcha', async () => {
    let options!: InitOptions;
    const initMock = vi.fn((value: InitOptions) => {
      options = value;
      value.getInstance({ destroy: vi.fn() });
      const popup = document.createElement('div');
      popup.id = 'aliyunCaptcha-window-popup';
      document.body.append(popup);
    });
    vi.stubGlobal('initAliyunCaptcha', initMock);

    const { getApi, onClose } = await mount(
      async () => ({ captchaResult: false, bizResult: false }),
      vi.fn(),
      true,
    );
    await act(async () => { await getApi().open(); });
    const dialog = container.querySelector('dialog')!;
    expect(dialog.hasAttribute('data-cloud-captcha')).toBe(true);

    await act(async () => {
      await options.captchaVerifyCallback('first-fail');
    });
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => {
      options.onClose();
    });
    expect(onClose).toHaveBeenCalledOnce();
    expect(dialog.hasAttribute('data-cloud-captcha')).toBe(false);
  });

  it('reports onFail and tears down failover stub cleanly', async () => {
    let options!: InitOptions;
    const initMock = vi.fn((value: InitOptions) => {
      options = value;
      value.getInstance({ destroy: vi.fn() });
    });
    vi.stubGlobal('initAliyunCaptcha', initMock);

    const { getApi, onClose } = await mount(async () => ({ captchaResult: true, bizResult: true }));
    await act(async () => { await getApi().open(); });
    await act(async () => { options.onFail(); });
    expect(onClose).toHaveBeenCalledOnce();

    initMock.mockImplementationOnce((value: InitOptions) => {
      value.getInstance({ __isFailoverStub: true, destroy: vi.fn() });
    });
    let err: string | null = null;
    await act(async () => { err = await getApi().open(); });
    expect(err).toBe('auth.captchaLoadFailed');
    expect(getApi().opening).toBe(false);
  });
});
