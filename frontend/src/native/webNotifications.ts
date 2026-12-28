export function webTaskReminderPermission(): NotificationPermission | 'unsupported' {
  return typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;
}

export async function requestWebTaskReminderPermission(): Promise<NotificationPermission | 'unsupported'> {
  return webTaskReminderPermission() === 'unsupported' ? 'unsupported' : Notification.requestPermission();
}

export async function deliverWebTaskReminder(id: string, title: string, body: string): Promise<boolean> {
  if (webTaskReminderPermission() !== 'granted') return false;
  const options: NotificationOptions = { body, tag: `dailyos-task-${id}` };
  const registration = await navigator.serviceWorker?.getRegistration().catch(() => undefined);
  if (registration?.active) {
    try {
      await registration.showNotification(title, options);
      return true;
    } catch {
      // Fall through to direct Notification construction if showNotification fails.
    }
  }
  try {
    const notification = new Notification(title, options);
    notification.onclick = () => { window.focus(); notification.close(); };
    return true;
  } catch {
    return false;
  }
}
