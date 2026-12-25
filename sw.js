/**
 * 中文科功課 Web App — Service Worker
 * 策略：同源靜態資源採 Network-First（4 秒逾時回退快取）；外部網址（含 Apps Script）一律直接走網絡。
 * ⚠️ 每次更新前端檔案時，必須同步修改此處的 SW_VERSION，與 config.js 的 APP_VERSION 保持一致。
 */
const SW_VERSION = "v1.0.6";
const CACHE_NAME = "chiapp-static-" + SW_VERSION;
const NETWORK_TIMEOUT_MS = 4000;

const SHELL_ASSETS = [
  "./",
  "index.html",
  "styles.css",
  "config.js",
  "app.js",
  "data/formats.js",
  "vendor/jspdf.umd.min.js",
  "manifest.json",
  "icons/icon.svg",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "icons/apple-touch-icon-180.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.allSettled(
          SHELL_ASSETS.map((url) =>
            cache.add(new Request(url, { cache: "reload" }))
          )
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith("chiapp-static-") && key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

function fetchAndCache(request) {
  return fetch(request).then((response) => {
    if (response && response.status === 200 && response.type === "basic") {
      const clone = response.clone();
      caches.open(CACHE_NAME).then((cache) => cache.put(request, clone)).catch(() => {});
    }
    return response;
  });
}

function networkFirstWithTimeout(request) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const networkPromise = fetchAndCache(request);

    const timer = setTimeout(() => {
      if (settled) return;
      caches
        .match(request, { ignoreSearch: request.mode === "navigate" })
        .then((cached) => {
          if (cached && !settled) {
            settled = true;
            resolve(cached);
          }
        })
        .catch(() => {});
    }, NETWORK_TIMEOUT_MS);

    networkPromise
      .then((response) => {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          resolve(response);
        }
      })
      .catch((err) => {
        clearTimeout(timer);
        if (settled) return;
        caches
          .match(request, { ignoreSearch: request.mode === "navigate" })
          .then((cached) => {
            if (cached) {
              settled = true;
              resolve(cached);
            } else if (request.mode === "navigate") {
              return caches.match("index.html").then((fallback) => {
                if (fallback) {
                  settled = true;
                  resolve(fallback);
                } else {
                  reject(err);
                }
              });
            } else {
              reject(err);
            }
          })
          .catch(() => reject(err));
      });
  });
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  // 嚴格繞過所有跨網域請求（含 Google Apps Script、googleusercontent、外部網站）
  if (url.origin !== self.location.origin) return;
  if (
    url.hostname === "script.google.com" ||
    url.hostname.endsWith(".googleusercontent.com")
  ) {
    return;
  }

  event.respondWith(networkFirstWithTimeout(req));
});

self.addEventListener("message", (event) => {
  if (!event.data) return;
  if (event.data.type === "GET_VERSION") {
    const reply = { type: "VERSION", version: SW_VERSION };
    if (event.ports && event.ports[0]) {
      event.ports[0].postMessage(reply);
    } else if (event.source) {
      event.source.postMessage(reply);
    }
  } else if (event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});
