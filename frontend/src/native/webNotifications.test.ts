import { afterEach, describe, expect, it, vi } from 'vitest';
import { deliverWebTaskReminder } from './webNotifications';

describe('deliverWebTaskReminder', () => {
  const originalServiceWorker = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker');

  afterEach(() => {
    vi.unstubAllGlobals();
    if (originalServiceWorker) {
      Object.defineProperty(navigator, 'serviceWorker', originalServiceWorker);
    } else {
      delete (navigator as { serviceWorker?: unknown }).serviceWorker;
    }
  });

  function stubServiceWorker(getRegistration: () => Promise<unknown>) {
    Object.defineProperty(navigator, 'serviceWorker', {
      value: { getRegistration },
      configurable: true,
    });
  }

  it('returns false when notification permission is not granted', async () => {
    vi.stubGlobal('Notification', Object.assign(vi.fn(), { permission: 'denied' }));
    await expect(deliverWebTaskReminder('t1', 'Title', 'Body')).resolves.toBe(false);
  });

  it('prefers registration.showNotification when an active service worker exists', async () => {
    const showNotification = vi.fn().mockResolvedValue(undefined);
    const NotificationCtor = vi.fn();
    vi.stubGlobal('Notification', Object.assign(NotificationCtor, { permission: 'granted' }));
    stubServiceWorker(vi.fn().mockResolvedValue({ active: {}, showNotification }));

    const result = await deliverWebTaskReminder('t1', 'Task title', 'Due now');
    expect(result).toBe(true);
    expect(showNotification).toHaveBeenCalledWith('Task title', {
      body: 'Due now',
      tag: 'dailyos-task-t1',
    });
    expect(NotificationCtor).not.toHaveBeenCalled();
  });

  it('constructs Notification directly when no active service worker exists', async () => {
    const close = vi.fn();
    const instances: Array<{ title: string; options: NotificationOptions; onclick: (() => void) | null; close: () => void }> = [];
    class FakeNotification {
      static permission: NotificationPermission = 'granted';
      onclick: (() => void) | null = null;
      close = close;
      constructor(public title: string, public options: NotificationOptions) {
        instances.push(this);
      }
    }
    vi.stubGlobal('Notification', FakeNotification);
    stubServiceWorker(vi.fn().mockResolvedValue(undefined));

    const result = await deliverWebTaskReminder('t2', 'Reminder', 'Check task');
    expect(result).toBe(true);
    expect(instances).toHaveLength(1);
    expect(instances[0]!.title).toBe('Reminder');
    expect(instances[0]!.options).toEqual({ body: 'Check task', tag: 'dailyos-task-t2' });
    expect(typeof instances[0]!.onclick).toBe('function');
  });

  it('returns false without throwing when new Notification throws on Android WebViews', async () => {
    class ThrowingNotification {
      static permission: NotificationPermission = 'granted';
      constructor() {
        throw new TypeError('Illegal constructor. Use ServiceWorkerRegistration.showNotification() instead.');
      }
    }
    vi.stubGlobal('Notification', ThrowingNotification);
    stubServiceWorker(vi.fn().mockResolvedValue(undefined));

    await expect(deliverWebTaskReminder('t3', 'Reminder', 'Body')).resolves.toBe(false);
  });
});
