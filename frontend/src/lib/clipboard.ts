/**
 * Copies plain text to the clipboard using the async Clipboard API when
 * available, falling back to an off-screen read-only textarea and
 * `document.execCommand('copy')` for plain HTTP LAN origins and older WebViews.
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  const clipboard = globalThis.navigator?.clipboard;
  if (typeof clipboard?.writeText === 'function') {
    try {
      await clipboard.writeText(text);
      return true;
    } catch {
      // Fall back to execCommand when the async Clipboard API rejects or is blocked.
    }
  }

  if (typeof document === 'undefined' || !document.body) {
    return false;
  }

  const activeElement = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.readOnly = true;
  textarea.setAttribute('aria-hidden', 'true');
  textarea.tabIndex = -1;
  textarea.style.position = 'fixed';
  textarea.style.top = '0';
  textarea.style.left = '0';
  textarea.style.opacity = '0';
  textarea.style.pointerEvents = 'none';

  document.body.appendChild(textarea);
  try {
    textarea.focus({ preventScroll: true });
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    return typeof document.execCommand === 'function' && document.execCommand('copy');
  } catch {
    return false;
  } finally {
    textarea.remove();
    if (activeElement?.isConnected) {
      try {
        activeElement.focus({ preventScroll: true });
      } catch {
        // Ignore focus restoration errors.
      }
    }
  }
}
