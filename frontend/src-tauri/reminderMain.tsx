import './nativeFetch';
import './nativeEvents';
import '../src/lib/focusModality';
import '../src/workspace.css';
import { createRoot } from 'react-dom/client';
import { MotionConfig } from 'motion/react';
import { DesktopReminderApp } from '../src/features/reminder/DesktopReminderApp';
import { ensureLocaleLoaded, initializeI18n } from '../src/i18n';

const rootElement = document.getElementById('reminder-root');
if (!rootElement) throw new Error('DailyOS desktop reminder root is missing');

void ensureLocaleLoaded().then(() => {
  initializeI18n('app.reminderTitle');
  createRoot(rootElement).render(
    <MotionConfig reducedMotion="user">
      <DesktopReminderApp />
    </MotionConfig>,
  );
});
