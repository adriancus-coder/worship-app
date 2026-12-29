'use strict';

/* global self, caches, URL */
// Replaces the old app's service worker on phones that installed it or kept pages offline:
// takes over at once, drops the saved pages, brings the open pages to "Ne-am mutat", then
// removes itself (and with it the phone's push subscription to the old address).
// The projector and the operator console are left alone: they never change on their own.

const KEEP = /^\/(screen|operator)(\/|$)/;

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) if (name.startsWith('wa-')) await caches.delete(name);
    await self.clients.claim();
    for (const client of await self.clients.matchAll({ type: 'window' })) {
      if (KEEP.test(new URL(client.url).pathname)) continue;
      // not awaited: a navigation waits for this activation to end
      if ('navigate' in client) client.navigate(client.url).catch(() => {});
    }
    await self.registration.unregister();
  })());
});
