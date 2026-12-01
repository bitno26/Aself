// Offline support for the attendance tracker: caches the static files only.
// Entries live in the page's own storage (localStorage), so they are never touched here.
const VERSION = '1.2.0';
const REVISION = `${VERSION}-r9`;
const CACHE = `attendance-${REVISION}`;
const PAGE = 'index.html';
const SHELL = [PAGE, `style.css?v=${REVISION}`, `script.js?v=${REVISION}`];
const INSTALL_ASSETS = [
    'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png'
];

async function prepareApp() {
    const cache = await caches.open(CACHE);
    const fromNetwork = path => new Request(new URL(path, self.location.href), { cache: 'reload' });
    await cache.addAll(SHELL.map(fromNetwork));
    // A missing icon or manifest must not prevent the app from updating.
    await Promise.allSettled(INSTALL_ASSETS.map(path => cache.add(fromNetwork(path))));
    await self.skipWaiting();
}

self.addEventListener('install', e => {
    e.waitUntil(prepareApp());
});

self.addEventListener('activate', e => {
    e.waitUntil(
        caches.keys()
            .then(keys => Promise.all(keys.filter(k => k.startsWith('attendance-') && k !== CACHE).map(k => caches.delete(k))))
            .then(() => self.clients.claim())
    );
});

self.addEventListener('fetch', e => {
    const req = e.request;
    if (req.method !== 'GET') return;
    const url = new URL(req.url);
    if (url.origin !== self.location.origin) return;

    // Revalidate the document when the installed app is opened with a connection.
    if (req.mode === 'navigate') {
        e.respondWith(fetch(req, { cache: 'no-cache' }).catch(async () => {
            const cache = await caches.open(CACHE);
            return await cache.match(PAGE) || Response.error();
        }));
        return;
    }
    // Everything else: network first so updates arrive immediately, the cached copy when offline
    e.respondWith(
        fetch(req).then(res => {
            if (res.ok || res.type === 'opaque') {
                const copy = res.clone();
                caches.open(CACHE).then(c => c.put(req, copy));
            }
            return res;
        }).catch(() => caches.match(req).then(hit => hit || Response.error()))
    );
});
