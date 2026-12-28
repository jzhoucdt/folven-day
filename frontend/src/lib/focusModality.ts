function markKeyboardFocus(event: KeyboardEvent): void {
  if (!['Tab', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'End', 'Home', 'PageDown', 'PageUp'].includes(event.key)) return;
  document.body.dataset.focusModality = 'keyboard';
}

function markPointerFocus(): void {
  delete document.body.dataset.focusModality;
}

document.addEventListener('keydown', markKeyboardFocus, true);
document.addEventListener('pointerdown', markPointerFocus, true);
