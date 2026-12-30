// Service Worker cho Shenhe Translate PWA
const CACHE_NAME = 'shenhe-translate-v8';

const STATIC_ASSETS = [
    './',
    './index.html',
    './style.css',
    './script.js',
    './features.js',
    './image-translator.js',
    './doc-translator.js',
    './pwa.js',
    './manifest.json',
    './assets/shenhe-avatar.jpg',
    './assets/icon-192.png',
    './assets/icon-512.png',
    './assets/apple-touch-icon.png',
    './assets/favicon-32.png'
];

const OPTIONAL_CDN_ASSETS = [
    'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css',
    'https://fonts.googleapis.com/css2?family=Cinzel:wght@500;700&family=Inter:wght@300;400;500;600;700&display=swap'
];

const SKIP_HOSTS = [
    'translate.googleapis.com',
    'translate.google.com',
    'api.mymemory.translated.net',
    'tessdata.projectnaptha.com',
    'cdn.jsdelivr.net'
];

function shouldSkipRequest(request) {
    if (request.method !== 'GET') return true;
    try {
        const url = new URL(request.url);
        if (url.protocol !== 'http:' && url.protocol !== 'https:') return true;
        return SKIP_HOSTS.some((host) => url.hostname === host || url.hostname.endsWith('.' + host));
    } catch {
        return true;
    }
}

// Install: cache file local bắt buộc, CDN là tùy chọn (không làm hỏng cài đặt SW nếu 1 CDN lỗi)
self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE_NAME)
            .then(async (cache) => {
                await cache.addAll(STATIC_ASSETS);
                await Promise.allSettled(
                    OPTIONAL_CDN_ASSETS.map((assetUrl) => cache.add(assetUrl))
                );
            })
            .then(() => self.skipWaiting())
    );
});

// Activate: dọn sạch cache cũ
self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys()
            .then((cacheNames) =>
                Promise.all(
                    cacheNames
                        .filter((name) => name !== CACHE_NAME)
                        .map((name) => caches.delete(name))
                )
            )
            .then(() => self.clients.claim())
    );
});

// Fetch: Network-First cho HTML/CSS/JS nội bộ (tránh kẹt bản cũ), Stale-While-Revalidate cho ảnh/font/CDN
self.addEventListener('fetch', (event) => {
    if (shouldSkipRequest(event.request)) return;

    const url = new URL(event.request.url);
    const isSameOrigin = url.origin === self.location.origin;
    const isCodeAsset = isSameOrigin && (
        event.request.mode === 'navigate' ||
        url.pathname.endsWith('.html') ||
        url.pathname.endsWith('.css') ||
        url.pathname.endsWith('.js') ||
        url.pathname.endsWith('/') ||
        url.pathname.endsWith('manifest.json')
    );

    if (isCodeAsset) {
        event.respondWith(
            fetch(event.request)
                .then((response) => {
                    if (response && response.ok) {
                        const copy = response.clone();
                        caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
                    }
                    return response;
                })
                .catch(async () => {
                    const cached = await caches.match(event.request);
                    if (cached) return cached;
                    if (event.request.mode === 'navigate') {
                        return caches.match('./index.html');
                    }
                    return new Response('Offline', { status: 503, statusText: 'Offline' });
                })
        );
        return;
    }

    // Stale-While-Revalidate cho ảnh, font, stylesheet ngoài
    event.respondWith(
        caches.match(event.request).then((cachedResponse) => {
            const networkFetch = fetch(event.request)
                .then((response) => {
                    if (response && (response.ok || response.type === 'opaque')) {
                        const copy = response.clone();
                        caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
                    }
                    return response;
                })
                .catch(() => cachedResponse);

            return cachedResponse || networkFetch;
        })
    );
});

self.addEventListener('message', (event) => {
    if (event.data && event.data.type === 'SKIP_WAITING') {
        self.skipWaiting();
    }
});
