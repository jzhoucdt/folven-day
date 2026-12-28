export function registerServiceWorkerWhenLoaded(options: {
  swUrl: string;
  getLocale: () => string;
  onError?: (error: unknown) => void;
}): void {
  if (!('serviceWorker' in navigator)) return;

  const register = () => {
    void navigator.serviceWorker
      .register(options.swUrl)
      .then(async () => {
        const registration = await navigator.serviceWorker.ready;
        registration.active?.postMessage({ type: 'cache-locale', locale: options.getLocale() });
      })
      .catch((error: unknown) => {
        options.onError?.(error);
      });
  };

  if (document.readyState === 'complete') {
    register();
  } else {
    window.addEventListener('load', register, { once: true });
  }
}
