import { useEffect, useState } from 'react';
import { useI18n } from '../i18n';
import { getWindowsTitlebarWindow } from '../native/tauriBridge';
import './window-controls.css';

const button = 'text-[color:var(--text-primary)]';
const standardButton = `${button} hover:bg-[color:var(--surface-hover)]`;

export function WindowControls() {
  const { t } = useI18n();
  const desktopWindow = getWindowsTitlebarWindow();
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!desktopWindow) return;

    let active = true;
    let unlisten: (() => void) | undefined;
    let latest = 0;
    const updateMaximized = async () => {
      const request = ++latest;
      try {
        const value = await desktopWindow.isMaximized();
        if (active && request === latest) setMaximized(value);
      } catch (error) {
        if (active) console.error('Could not read the desktop window state', error);
      }
    };

    void updateMaximized();
    void desktopWindow.onResized(updateMaximized).then((dispose) => {
      if (!active) return dispose();
      unlisten = dispose;
      void updateMaximized();
    }).catch((error: unknown) => {
      if (active) console.error('Could not track desktop window resizing', error);
    });
    return () => { active = false; unlisten?.(); };
  }, [desktopWindow]);

  if (!desktopWindow) return null;

  const run = (action: Promise<void>) => {
    void action.catch((error: unknown) => console.error('Could not control the desktop window', error));
  };
  const minimize = t('window.minimize');
  const maximize = t(maximized ? 'window.restore' : 'window.maximize');
  const close = t('window.close');

  const interactiveDragTarget = 'button, a, input, select, textarea, [role="button"], [data-no-drag]';
  const startDrag = (event: React.PointerEvent<HTMLSpanElement>) => {
    if (event.pointerType === 'mouse' || !event.isPrimary || event.button !== 0) return;
    const target = event.target instanceof Element
      ? event.target
      : (event.target as Node | null)?.parentElement;
    if (target?.closest?.(interactiveDragTarget)) return;
    event.preventDefault();
    if (typeof desktopWindow.startDragging === 'function') {
      run(desktopWindow.startDragging());
    }
  };

  return (
    <div className="window-titlebar-chrome">
      <span
        className="window-titlebar-drag-region"
        data-tauri-drag-region
        aria-hidden="true"
        onPointerDown={startDrag}
      />
      <div className="window-controls" role="group" aria-label={t('window.controls')}>
        <button type="button" className={standardButton} title={minimize} aria-label={minimize} onClick={() => run(desktopWindow.minimize())}>
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M1 6h10" /></svg>
        </button>
        <button type="button" className={standardButton} title={maximize} aria-label={maximize} onClick={() => run(desktopWindow.toggleMaximize())}>
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
            {maximized ? <path d="M3.5 3.5v-2h7v7h-2m-7-5h7v7h-7z" /> : <rect x="1.5" y="1.5" width="9" height="9" />}
          </svg>
        </button>
        <button type="button" className={`${button} hover:bg-[#C42B1C] hover:text-white`} title={close} aria-label={close} onClick={() => run(desktopWindow.close())}>
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="m1.5 1.5 9 9m0-9-9 9" /></svg>
        </button>
      </div>
    </div>
  );
}
