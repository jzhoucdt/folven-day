// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyTextToClipboard } from './clipboard';
import { copyText } from './versionStatus';

const originalClipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
const originalExecCommandDescriptor = Object.getOwnPropertyDescriptor(document, 'execCommand');

function setClipboard(value: Clipboard | undefined) {
  Object.defineProperty(navigator, 'clipboard', { value, configurable: true });
}

function setExecCommand(value: ((commandId: string) => boolean) | undefined) {
  Object.defineProperty(document, 'execCommand', { value, configurable: true, writable: true });
}

afterEach(() => {
  if (originalClipboardDescriptor) {
    Object.defineProperty(navigator, 'clipboard', originalClipboardDescriptor);
  } else {
    Reflect.deleteProperty(navigator, 'clipboard');
  }
  if (originalExecCommandDescriptor) {
    Object.defineProperty(document, 'execCommand', originalExecCommandDescriptor);
  } else {
    Reflect.deleteProperty(document, 'execCommand');
  }
  vi.restoreAllMocks();
  if (document.body) {
    document.body.innerHTML = '';
  }
});

describe('copyTextToClipboard', () => {
  it('uses navigator.clipboard.writeText when available and resolves true', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const execCommand = vi.fn().mockReturnValue(true);
    setClipboard({ writeText } as unknown as Clipboard);
    setExecCommand(execCommand);

    await expect(copyTextToClipboard('hello world')).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledExactlyOnceWith('hello world');
    expect(execCommand).not.toHaveBeenCalled();
    expect(document.querySelector('textarea')).toBeNull();
  });

  it('falls back to an off-screen readOnly textarea and execCommand when navigator.clipboard is missing', async () => {
    setClipboard(undefined);
    const trigger = document.createElement('button');
    document.body.appendChild(trigger);
    trigger.focus();

    let observed: {
      value: string;
      readOnly: boolean;
      position: string;
      opacity: string;
      top: string;
    } | null = null;
    const selectSpy = vi.spyOn(HTMLTextAreaElement.prototype, 'select');
    const setSelectionRangeSpy = vi.spyOn(HTMLTextAreaElement.prototype, 'setSelectionRange');
    const execCommand = vi.fn((command: string) => {
      const textarea = document.querySelector('textarea');
      if (textarea) {
        observed = {
          value: textarea.value,
          readOnly: textarea.readOnly,
          position: textarea.style.position,
          opacity: textarea.style.opacity,
          top: textarea.style.top,
        };
      }
      return command === 'copy';
    });
    setExecCommand(execCommand);

    const text = 'git pull && docker compose up -d --build';
    await expect(copyTextToClipboard(text)).resolves.toBe(true);

    expect(execCommand).toHaveBeenCalledExactlyOnceWith('copy');
    expect(observed).toEqual({
      value: text,
      readOnly: true,
      position: 'fixed',
      opacity: '0',
      top: '0px',
    });
    expect(selectSpy).toHaveBeenCalledTimes(1);
    expect(setSelectionRangeSpy).toHaveBeenCalledWith(0, text.length);
    expect(document.querySelector('textarea')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('falls back to execCommand when navigator.clipboard.writeText rejects', async () => {
    const writeText = vi.fn().mockRejectedValue(new Error('NotAllowedError'));
    const execCommand = vi.fn().mockReturnValue(true);
    setClipboard({ writeText } as unknown as Clipboard);
    setExecCommand(execCommand);

    await expect(copyTextToClipboard('secret-token')).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledExactlyOnceWith('secret-token');
    expect(execCommand).toHaveBeenCalledExactlyOnceWith('copy');
    expect(document.querySelector('textarea')).toBeNull();
  });

  it('returns false and cleans up when execCommand returns false', async () => {
    setClipboard(undefined);
    const trigger = document.createElement('button');
    document.body.appendChild(trigger);
    trigger.focus();

    const execCommand = vi.fn().mockReturnValue(false);
    setExecCommand(execCommand);

    await expect(copyTextToClipboard('fail-copy')).resolves.toBe(false);
    expect(execCommand).toHaveBeenCalledExactlyOnceWith('copy');
    expect(document.querySelector('textarea')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('returns false and cleans up when execCommand throws', async () => {
    setClipboard(undefined);
    const trigger = document.createElement('button');
    document.body.appendChild(trigger);
    trigger.focus();

    const execCommand = vi.fn(() => {
      throw new Error('execCommand blocked');
    });
    setExecCommand(execCommand);

    await expect(copyTextToClipboard('throw-copy')).resolves.toBe(false);
    expect(document.querySelector('textarea')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('returns false safely when document.body is unavailable', async () => {
    setClipboard(undefined);
    vi.spyOn(document, 'body', 'get').mockReturnValue(null as unknown as HTMLElement);

    await expect(copyTextToClipboard('no-body')).resolves.toBe(false);
  });

  it('delegates versionStatus.copyText through copyTextToClipboard fallback', async () => {
    setClipboard(undefined);
    const execCommand = vi.fn().mockReturnValue(true);
    setExecCommand(execCommand);

    await expect(copyText('upgrade-cmd')).resolves.toBe(true);
    expect(execCommand).toHaveBeenCalledExactlyOnceWith('copy');
  });
});
