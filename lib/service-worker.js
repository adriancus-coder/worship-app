'use strict';

/* global self, caches, fetch, URL, Response */
// Service worker template, served as /sw.js by routes/pwa.js with CONFIG filled in:
//   { version, precache: [static urls], offline: '/offline' }
//
// Static files: cache-first, precached on install, in a cache named after the version (a new
//   deploy = a new cache; old ones are deleted when the new worker activates). Scripts and
//   styles carry the version in their URL (?v=): a page of a newer deploy, loaded while this
//   worker is still in charge, finds its files in the new worker's cache or on the network.
// Pages (navigations): network-first with a 4 s timeout, then the cached copy of that page,
//   then /offline. Pages are kept in their own cache, which logout clears.
// Never touched: other origins, anything but GET, Range requests, /api/* (files, logos and
//   data included), /socket.io/*, /auth/* (the church account sign-in), /sw.js. The
//   manifest is network-first.
// A new worker waits until a page asks it to take over ({ type: 'SKIP_WAITING' }, public/pwa.js).

const CONFIG = /* __CONFIG__ */ { version: 'dev', precache: [], offline: '/offline' };
const STATIC_CACHE = `wa-static-${CONFIG.version}`;
const PAGES_CACHE = 'wa-pages';
const PAGE_TIMEOUT_MS = 4000;
const PRECACHED = new Set(CONFIG.precache.map((url) => url.split('?')[0]));

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(STATIC_CACHE).then((cache) => cache.addAll([...CONFIG.precache, CONFIG.offline])));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith('wa-static-') && name !== STATIC_CACHE) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  const type = event.data && event.data.type;
  if (type === 'SKIP_WAITING') self.skipWaiting();
  else if (type === 'CLEAR_PAGES') event.waitUntil(caches.delete(PAGES_CACHE));
  else if (type === 'VERSION' && event.ports[0]) event.ports[0].postMessage({ version: CONFIG.version });
});

function skipped(request, url) {
  return request.method !== 'GET'
    || url.origin !== self.location.origin
    || request.headers.has('range')
    || url.pathname.startsWith('/api/')
    || url.pathname.startsWith('/socket.io/')
    || url.pathname.startsWith('/auth/') // the church account sign-in: redirects to and from cont.*
    || url.pathname === '/sw.js';
}

function timeout(ms) {
  return new Promise((resolve, reject) => setTimeout(() => reject(new Error('timeout')), ms));
}

async function page(request) {
  const cache = await caches.open(PAGES_CACHE);
  const network = fetch(request).then((response) => {
    // Only a page as such: not a redirect (e.g. to /login), not an error.
    if (response.ok && !response.redirected && response.type === 'basic') cache.put(request, response.clone());
    return response;
  });
  try {
    return await Promise.race([network, timeout(PAGE_TIMEOUT_MS)]);
  } catch (err) {
    network.catch(() => {}); // a late answer still refreshes the cache
    return (await cache.match(request)) || (await caches.match(CONFIG.offline, { cacheName: STATIC_CACHE }))
      || new Response('Offline', { status: 503, headers: { 'Content-Type': 'text/plain' } });
  }
}

async function cacheFirst(request) {
  const cached = (await caches.match(request, { cacheName: STATIC_CACHE })) || (await caches.match(request));
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) (await caches.open(STATIC_CACHE)).put(request, response.clone());
  return response;
}

async function networkFirst(request) {
  try {
    const response = await fetch(request);
    if (response.ok) (await caches.open(STATIC_CACHE)).put(request, response.clone());
    return response;
  } catch (err) {
    const cached = await caches.match(request, { cacheName: STATIC_CACHE });
    if (cached) return cached;
    throw err;
  }
}

// Web push (lib/push.js): a small JSON { title, body, url, tag, id }; a tap marks the in-app
// notification read and opens (or focuses) the page.
self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (err) { data = { body: event.data ? event.data.text() : '' }; }
  const title = data.title || 'Worship';
  event.waitUntil(self.registration.showNotification(title, {
    body: data.body || '', tag: data.tag || 'worship', data: { url: data.url || '/app', id: data.id || null }, icon: '/icons/icon-192.png', badge: '/icons/icon-192.png', renotify: Boolean(data.tag),
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || '/app', self.location.origin).href;
  const id = event.notification.data && event.notification.data.id;
  event.waitUntil((async () => {
    if (id) {
      await fetch('/api/notifications/read', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: [id] }) }).catch(() => {});
    }
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const same = clients.find((c) => c.url === url) || clients[0];
    if (same) {
      await same.focus();
      if (same.url !== url) {
        // the page goes to the notification's link: through navigate() where it exists,
        // else the page is told to (public/pwa.js; Safari has no WindowClient.navigate)
        let moved = false;
        if ('navigate' in same) moved = await same.navigate(url).then(() => true).catch(() => false);
        if (!moved) same.postMessage({ type: 'OPEN', url });
      }
      return;
    }
    await self.clients.openWindow(url);
  })());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (skipped(request, url)) return;
  if (request.mode === 'navigate') event.respondWith(page(request));
  else if (url.pathname === '/manifest.webmanifest') event.respondWith(networkFirst(request));
  else if (PRECACHED.has(url.pathname)) event.respondWith(cacheFirst(request));
});
