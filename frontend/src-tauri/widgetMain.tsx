import './nativeFetch';
import './nativeEvents';
import '../src/lib/focusModality';
import '../src/workspace.css';
import { createRoot } from 'react-dom/client';
import { MotionConfig } from 'motion/react';
import DesktopWidgetApp from '../src/features/widgets/DesktopWidgetApp';
import { ensureLocaleLoaded, initializeI18n } from '../src/i18n';

const rootElement = document.getElementById('widget-root');
if (!rootElement) throw new Error('DailyOS desktop widget root is missing');

void ensureLocaleLoaded().then(() => {
  initializeI18n('app.widgetTitle');
  createRoot(rootElement).render(
    <MotionConfig reducedMotion="user">
      <DesktopWidgetApp />
    </MotionConfig>,
  );
});
