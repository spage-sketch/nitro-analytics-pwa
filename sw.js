'use strict';

const CACHE_PREFIX = 'nitro-pwa-';
const CACHE_STATIC = CACHE_PREFIX + 'static-v11.0.3';
const APP_BASE = new URL('./', self.registration.scope);
const APP_ROOT = new URL('./', APP_BASE);
const SHELL_URL = new URL('index.html', APP_BASE);
const STATIC_URLS = [
  'index.html',
  'sw.js',
  'manifest.json',
  'nitro-icon.svg',
  'styles.css',
  'horizon.svg',
  'app.js',
  'analytics.js',
  'storage.js',
  'anilist.js',
  'recommendations.js',
  'dashboard.js',
  'vendor/chart.umd.js',
  'vendor/papaparse.min.js'
].map(path => new URL(path, APP_BASE).href);

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const staticCache = await caches.open(CACHE_STATIC);
    await staticCache.addAll(STATIC_URLS.map(url=>new Request(url,{cache:'reload'})));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keep = new Set([CACHE_STATIC]);
    const oldAppCaches = (await caches.keys()).filter(name =>
      name.startsWith(CACHE_PREFIX) && !keep.has(name)
    );
    await Promise.all(oldAppCaches.map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') {
    if (new URL(request.url).hostname === 'graphql.anilist.co') {
      event.respondWith(fetch(request).catch(() => new Response(
        JSON.stringify({error: 'AniList API nije dostupan offline.'}),
        {status: 503, headers: {'Content-Type': 'application/json'}}
      )));
    }
    return;
  }

  const url = new URL(request.url);
  const isInApp = url.origin === APP_BASE.origin && url.pathname.startsWith(APP_BASE.pathname);
  if (!isInApp || (!STATIC_URLS.includes(url.href) && request.mode !== 'navigate')) return;

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        if (response.ok) {
          const cache = await caches.open(CACHE_STATIC);
          await cache.put(request, response.clone());
        }
        return response;
      } catch (_) {
        const cache = await caches.open(CACHE_STATIC);
        return await cache.match(request)
          || await cache.match(APP_ROOT)
          || await cache.match(SHELL_URL)
          || new Response('Aplikacija nije dostupna offline.', {
            status: 503,
            headers: {'Content-Type': 'text/plain; charset=utf-8'}
          });
      }
    })());
    return;
  }

  event.respondWith((async () => {
    try {
      const response = await fetch(request);
      if (response.ok) {
        const cache = await caches.open(CACHE_STATIC);
        await cache.put(request, response.clone());
      }
      return response;
    } catch (_) {
      const cached = await caches.match(request, {cacheName: CACHE_STATIC});
      return cached || Response.error();
    }
  })());
});
