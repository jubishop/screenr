// The web app installed an offline worker from this address. Browsers that
// kept it check here for a newer one, so this one takes over, intercepts
// nothing, and removes itself: docs/website.md#offline-worker
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) =>
  event.waitUntil(self.registration.unregister()),
);
