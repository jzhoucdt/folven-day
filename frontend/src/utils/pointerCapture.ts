/**
 * Safely capture a pointer on a DOM element.
 * Guards against browsers/WebViews that lack Pointer Capture support or throw
 * DOMException (e.g. InvalidStateError / NotFoundError when a touch pointer is
 * canceled by scrolling on iOS Safari or older WebViews).
 */
export function safeSetPointerCapture(target: Element | null | undefined, pointerId: number): boolean {
  if (!target || typeof target.setPointerCapture !== 'function') return false;
  try {
    target.setPointerCapture(pointerId);
    return true;
  } catch {
    return false;
  }
}

/**
 * Safely release a previously captured pointer on a DOM element.
 */
export function safeReleasePointerCapture(target: Element | null | undefined, pointerId: number): boolean {
  if (!target || typeof target.releasePointerCapture !== 'function') return false;
  try {
    if (typeof target.hasPointerCapture === 'function' && !target.hasPointerCapture(pointerId)) {
      return false;
    }
    target.releasePointerCapture(pointerId);
    return true;
  } catch {
    return false;
  }
}
