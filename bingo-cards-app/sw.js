'use strict';

const CACHE_NAME = 'selam-bingo-cards-v3';
const APP_ASSETS = [
  '/bingo-cards-app/',
  '/bingo-cards-app/index.html',
  '/bingo-cards-app/app.css',
  '/bingo-cards-app/app.js',
  '/bingo-cards-app/manifest.json',
  '/bingo-cards-app/icon.svg'
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(APP_ASSETS)));
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(
    keys.filter(key => key.startsWith('selam-bingo-cards-') && key !== CACHE_NAME)
      .map(key => caches.delete(key))
  )));
  self.clients.claim();
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(caches.match(request).then(cached =>
    cached || fetch(request).then(response => {
      if (response.ok && new URL(request.url).pathname.startsWith('/bingo-cards-app/')) {
        const copy = response.clone();
        caches.open(CACHE_NAME).then(cache => cache.put(request, copy));
      }
      return response;
    })
  ));
});
