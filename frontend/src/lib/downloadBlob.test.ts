import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BLOB_REVOKE_DELAY_MS, downloadBlob, sanitizeFilename } from './downloadBlob';

const originalUserAgent = navigator.userAgent;

function setUserAgent(value: string) {
  Object.defineProperty(navigator, 'userAgent', {
    configurable: true,
    value,
  });
}

describe('sanitizeFilename', () => {
  it('strips path separators, traversal sequences, and control characters', () => {
    expect(sanitizeFilename('folven-day-2026-12-28.json')).toBe('folven-day-2026-12-28.json');
    expect(sanitizeFilename('项目计划.pdf')).toBe('项目计划.pdf');
    expect(sanitizeFilename('../../etc/passwd')).toBe('etc_passwd');
    expect(sanitizeFilename('..\\nested\\report.csv')).toBe('nested_report.csv');
    expect(sanitizeFilename('clean\u0000\n\r\t_name\u007f.ics')).toBe('clean_name.ics');
    expect(sanitizeFilename('   ')).toBe('download');
    expect(sanitizeFilename('...')).toBe('download');
  });

  it('truncates overlong filenames while preserving extension', () => {
    const result = sanitizeFilename(`${'a'.repeat(240)}.json`);
    expect(result.length).toBeLessThanOrEqual(200);
    expect(result.endsWith('.json')).toBe(true);
  });
});

describe('downloadBlob', () => {
  const originalCapacitor = (window as Window & { Capacitor?: unknown }).Capacitor;
  const originalCanShare = navigator.canShare;
  const originalShare = navigator.share;

  beforeEach(() => {
    vi.restoreAllMocks();
    setUserAgent(originalUserAgent);
    delete (window as Window & { Capacitor?: unknown }).Capacitor;
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: originalCanShare });
    Object.defineProperty(navigator, 'share', { configurable: true, value: originalShare });
  });

  afterEach(() => {
    vi.useRealTimers();
    setUserAgent(originalUserAgent);
    if (originalCapacitor === undefined) {
      delete (window as Window & { Capacitor?: unknown }).Capacitor;
    } else {
      (window as Window & { Capacitor?: unknown }).Capacitor = originalCapacitor;
    }
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: originalCanShare });
    Object.defineProperty(navigator, 'share', { configurable: true, value: originalShare });
    document.body.innerHTML = '';
  });

  it('dispatches to the native Android FileExport bridge first when running in Android Capacitor', async () => {
    const exportFile = vi.fn().mockResolvedValue({ exported: true, cancelled: false });
    const canShare = vi.fn(() => true);
    const share = vi.fn().mockResolvedValue(undefined);
    const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:unused');

    (window as Window & { Capacitor?: unknown }).Capacitor = {
      getPlatform: () => 'android',
      isNativePlatform: () => true,
      Plugins: { FileExport: { exportFile } },
    };
    setUserAgent('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Mobile');
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: canShare });
    Object.defineProperty(navigator, 'share', { configurable: true, value: share });

    const blob = new Blob(['{"ok":true}'], { type: 'application/json' });
    const result = await downloadBlob(blob, '../backup.json', 'application/json');

    expect(result).toEqual({ method: 'android', cancelled: false });
    expect(exportFile).toHaveBeenCalledExactlyOnceWith({
      filename: 'backup.json',
      mimeType: 'application/json',
      base64Data: btoa('{"ok":true}'),
    });
    expect(canShare).not.toHaveBeenCalled();
    expect(share).not.toHaveBeenCalled();
    expect(createObjectURL).not.toHaveBeenCalled();
  });

  it('treats native Android cancellation as a non-error outcome and propagates real bridge errors', async () => {
    const exportFile = vi.fn()
      .mockResolvedValueOnce({ exported: false, cancelled: true })
      .mockRejectedValueOnce(new Error('Disk full'));

    (window as Window & { Capacitor?: unknown }).Capacitor = {
      getPlatform: () => 'android',
      isNativePlatform: () => true,
      Plugins: { FileExport: { exportFile } },
    };

    const blob = new Blob(['data'], { type: 'text/plain' });
    await expect(downloadBlob(blob, 'note.txt')).resolves.toEqual({ method: 'android', cancelled: true });
    await expect(downloadBlob(blob, 'note.txt')).rejects.toThrow('Disk full');
  });

  it('dispatches to navigator.share({ files }) second on mobile web when supported', async () => {
    const canShare = vi.fn(() => true);
    const share = vi.fn().mockResolvedValue(undefined);
    const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:unused');

    setUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile');
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: canShare });
    Object.defineProperty(navigator, 'share', { configurable: true, value: share });

    const blob = new Blob(['BEGIN:VCALENDAR'], { type: 'text/calendar' });
    const result = await downloadBlob(blob, 'folven-day.ics', 'text/calendar');

    expect(result).toEqual({ method: 'share', cancelled: false });
    expect(canShare).toHaveBeenCalledTimes(1);
    expect(share).toHaveBeenCalledTimes(1);
    const sharedArg = share.mock.calls[0]?.[0] as ShareData | undefined;
    expect(sharedArg?.files?.[0]?.name).toBe('folven-day.ics');
    expect(sharedArg?.files?.[0]?.type).toBe('text/calendar');
    expect(createObjectURL).not.toHaveBeenCalled();
  });

  it('treats AbortError from navigator.share as a non-error cancellation without falling back to anchor', async () => {
    const abortError = new DOMException('Share cancelled', 'AbortError');
    const canShare = vi.fn(() => true);
    const share = vi.fn().mockRejectedValue(abortError);
    const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:unused');

    setUserAgent('Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Mobile');
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: canShare });
    Object.defineProperty(navigator, 'share', { configurable: true, value: share });

    const blob = new Blob(['csv'], { type: 'text/csv' });
    const result = await downloadBlob(blob, 'backup.csv', 'text/csv');

    expect(result).toEqual({ method: 'share', cancelled: true });
    expect(createObjectURL).not.toHaveBeenCalled();
  });

  it('uses DOM-attached anchor fallback on desktop browsers, removes anchor on next tick, and revokes after 60,000 ms', async () => {
    vi.useFakeTimers();
    const canShare = vi.fn(() => true);
    const share = vi.fn().mockResolvedValue(undefined);
    setUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/128.0.0.0 Safari/537.36');
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: canShare });
    Object.defineProperty(navigator, 'share', { configurable: true, value: share });

    const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:desktop-download');
    const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);

    let attachedDuringClick = false;
    let clickedDownload = '';
    let clickedHref = '';
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      attachedDuringClick = document.body.contains(this);
      clickedDownload = this.download;
      clickedHref = this.href;
    });

    const blob = new Blob(['hello'], { type: 'text/plain' });
    const result = await downloadBlob(blob, 'dir/hello.txt', 'text/plain');

    expect(result).toEqual({ method: 'anchor', cancelled: false });
    expect(canShare).not.toHaveBeenCalled();
    expect(share).not.toHaveBeenCalled();
    expect(createObjectURL).toHaveBeenCalledExactlyOnceWith(blob);
    expect(attachedDuringClick).toBe(true);
    expect(clickedDownload).toBe('dir_hello.txt');
    expect(clickedHref).toBe('blob:desktop-download');
    expect(document.body.querySelector('a')).not.toBeNull();

    await vi.advanceTimersByTimeAsync(0);
    expect(document.body.querySelector('a')).toBeNull();
    expect(revokeObjectURL).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(BLOB_REVOKE_DELAY_MS - 1);
    expect(revokeObjectURL).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:desktop-download');
  });
});
