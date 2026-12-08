"use strict";
// Increment for EVERY release that changes any app-shell file.
const CACHE = "fitness-android-v10";
const ASSETS = ["./", "./index.html", "./program.js", "./insights.js", "./migration.js", "./manifest.json", "./icon-192.png", "./icon-512.png","./icon-maskable.png"];
const SCOPE = new URL(self.registration.scope);
const INDEX = new URL("./index.html", SCOPE).href;
const ASSET_URLS = new Set(ASSETS.map(asset => new URL(asset, SCOPE).href));

self.addEventListener("install", event => {
  // Do not activate an incomplete release or reuse the browser HTTP cache.
  event.waitUntil(caches.open(CACHE).then(cache =>
    cache.addAll([...ASSET_URLS].map(url => new Request(url, {cache: "reload"})))
  ));
  // No skipWaiting: an open workout stays on its current release.
});

self.addEventListener("activate", event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys
    .filter(key => key.startsWith("fitness-android-") && key !== CACHE)
    .map(key => caches.delete(key)))));
  // Do not claim an already-open, uncontrolled page mid-session.
});

self.addEventListener("fetch", event => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (url.origin !== SCOPE.origin || !url.pathname.startsWith(SCOPE.pathname)) return;
  // HTML and scripts come from the same installed version, online or offline.
  const key = event.request.mode === "navigate" ? INDEX : url.href;
  if (!ASSET_URLS.has(key)) return;
  event.respondWith(caches.open(CACHE).then(async cache => {
    const response = await cache.match(key);
    return response || fetch(event.request);
  }));
});
