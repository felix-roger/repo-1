/** Stands in for pwa.js in the browser preview, which has no offline support. */
export const isStandalone = () => false;
export const needsInstall = () => false;
export const isOfflineReady = async () => false;
export const registerServiceWorker = async () => {};
