/** Service worker registration, updates and install hints. */

export const isStandalone = () => (
  navigator.standalone === true || matchMedia('(display-mode: standalone)').matches
);

/** True only in Safari on iPhone when the app is not running from the Home Screen. */
export const needsInstall = () => /iPhone|iPod/.test(navigator.userAgent) && !isStandalone();

export async function isOfflineReady() {
  if (!('serviceWorker' in navigator)) return false;
  const registration = await navigator.serviceWorker.getRegistration();
  return Boolean(registration?.active);
}

/**
 * Registers the service worker. A new version installs in the background and
 * waits; it takes over only when the player agrees or after the app is closed,
 * so code never changes in the middle of a game. Saved data is not touched.
 */
export async function registerServiceWorker({ onUpdateReady }) {
  if (!('serviceWorker' in navigator)) return;
  const { serviceWorker } = navigator;

  let accepted = false;
  serviceWorker.addEventListener('controllerchange', () => {
    if (accepted) location.reload();
  });

  const registration = await serviceWorker.register('./service-worker.js', { updateViaCache: 'none' });
  const offer = () => {
    const { waiting } = registration;
    if (!waiting || !serviceWorker.controller) return;
    onUpdateReady(() => {
      accepted = true;
      waiting.postMessage('activate-update');
    });
  };
  offer();
  registration.addEventListener('updatefound', () => {
    const worker = registration.installing;
    worker?.addEventListener('statechange', () => { if (worker.state === 'installed') offer(); });
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && navigator.onLine) registration.update().catch(() => {});
  });
}
