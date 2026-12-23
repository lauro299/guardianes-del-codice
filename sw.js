// Service worker for the web Player: offline play after the first visit, and deploys picked up on the next launch.
// Generated into the distribution by `:webApp:generatePrecache`, which replaces d7cea9742f3a (a hash of every file),
// so each deploy changes this file and the browser installs the new version.
const BUILD_ID = "d7cea9742f3a";
const CACHE_PREFIX = "codice-";
const CACHE = CACHE_PREFIX + BUILD_ID;
const MANIFEST = "precache.json";
const OFFICIAL_ORIGIN = "https://lauro299.github.io";
const OFFICIAL_PATH_PREFIX = "/guardianes-del-codice/";

function isAllowedOrigin() {
    return self.location.origin === OFFICIAL_ORIGIN &&
        self.location.pathname.startsWith(OFFICIAL_PATH_PREFIX);
}

const scoped = (path) => new URL(path, self.registration.scope).href;
const INDEX_URLS = new Set([scoped("./"), scoped("index.html")]);

/** `{ url -> hash }` of the build this worker belongs to, from precache.json. */
let precached = null;

async function loadManifest(cache) {
    if (precached) return precached;
    let response = cache ? await cache.match(scoped(MANIFEST)) : undefined;
    if (!response) response = await fetch(scoped(MANIFEST) + "?v=" + BUILD_ID, { cache: "no-store" });
    const manifest = await response.clone().json();
    precached = new Map(manifest.files.map((file) => [scoped(file.url), file.hash]));
    return precached;
}

/** The previous build's cache and its hashes, so unchanged files are copied instead of downloaded again. */
async function previousBuild() {
    const names = (await caches.keys()).filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE);
    for (const name of names.reverse()) {
        const cache = await caches.open(name);
        const manifest = await cache.match(scoped(MANIFEST));
        if (manifest) {
            const files = (await manifest.json()).files;
            return { cache, hashes: new Map(files.map((file) => [scoped(file.url), file.hash])) };
        }
    }
    return null;
}

self.addEventListener("install", (event) => {
    if (!isAllowedOrigin()) return;
    event.waitUntil((async () => {
        const cache = await caches.open(CACHE);
        const manifestResponse = await fetch(scoped(MANIFEST) + "?v=" + BUILD_ID, { cache: "no-store" });
        if (!manifestResponse.ok) throw new Error("precache.json: HTTP " + manifestResponse.status);
        const manifest = await manifestResponse.clone().json();
        const previous = await previousBuild();
        for (const file of manifest.files) {
            const url = scoped(file.url);
            const reused = previous && previous.hashes.get(url) === file.hash ? await previous.cache.match(url) : null;
            if (reused) {
                await cache.put(url, reused);
                continue;
            }
            const response = await fetch(url, { cache: "no-cache" });
            if (!response.ok) throw new Error(file.url + ": HTTP " + response.status);
            await cache.put(url, response);
        }
        // Stored last: a cache with its manifest is a complete build.
        await cache.put(scoped(MANIFEST), manifestResponse);
    })());
});

self.addEventListener("activate", (event) => {
    event.waitUntil((async () => {
        const names = await caches.keys();
        await Promise.all(names
            .filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE)
            .map((name) => caches.delete(name)));
        await self.clients.claim();
    })());
});

// The page asks a waiting worker to take over when the child accepts the update on the hub.
self.addEventListener("message", (event) => {
    if (event.data === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("fetch", (event) => {
    if (!isAllowedOrigin()) return;
    const request = event.request;
    if (request.method !== "GET") return;
    const url = new URL(request.url);
    url.search = "";
    const key = url.href;

    if (request.mode === "navigate" || INDEX_URLS.has(key)) {
        event.respondWith(networkFirst(request, scoped("index.html")));
        return;
    }
    event.respondWith((async () => {
        const cache = await caches.open(CACHE);
        const hashes = await loadManifest(cache).catch(() => new Map());
        if (!hashes.has(key)) return fetch(request);
        const cached = await cache.match(key);
        if (!cached) return fetch(request);
        const range = request.headers.get("range");
        return range ? rangeResponse(cached, range) : cached;
    })());
});

async function networkFirst(request, fallbackUrl) {
    try {
        const response = await fetch(request);
        if (response.ok) {
            const cache = await caches.open(CACHE);
            await cache.put(fallbackUrl, response.clone());
        }
        return response;
    } catch (error) {
        const cached = await caches.match(fallbackUrl);
        if (cached) return cached;
        throw error;
    }
}

/** Audio and video ask for byte ranges; Safari needs a 206 answer, which a cached 200 isn't. */
async function rangeResponse(response, rangeHeader) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
    const body = await response.blob();
    if (!match) return response;
    const size = body.size;
    let start = match[1] === "" ? size - Number(match[2]) : Number(match[1]);
    let end = match[1] !== "" && match[2] !== "" ? Number(match[2]) : size - 1;
    start = Math.max(0, start);
    end = Math.min(end, size - 1);
    if (start > end) {
        return new Response(null, { status: 416, headers: { "Content-Range": "bytes */" + size } });
    }
    const headers = new Headers(response.headers);
    headers.set("Content-Range", "bytes " + start + "-" + end + "/" + size);
    headers.set("Content-Length", String(end - start + 1));
    return new Response(body.slice(start, end + 1), { status: 206, statusText: "Partial Content", headers });
}
