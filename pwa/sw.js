// アプリのファイルを端末に入れておき、通信できないときも開けるようにする。家計簿のデータはここでは扱わない
// VERSION と FILES は build_app.py が入れる
const VERSION = "__VERSION__", FILES = ["__FILES__"];
const APP = "kakeibo-app-" + VERSION, RATES = "kakeibo-rates";

self.addEventListener("install", e => e.waitUntil(
  caches.open(APP).then(c => c.addAll(FILES.map(f => new Request(f, { cache: "reload" }))))));
self.addEventListener("activate", e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith("kakeibo-app-") && k !== APP) await caches.delete(k);
  await self.clients.claim();
})()));
// 画面の「更新する」が押されたら、新しい版に切り替える
self.addEventListener("message", e => { if (e.data === "update") self.skipWaiting(); });

async function rates(req) {
  const cache = await caches.open(RATES);
  try {
    const r = await fetch(req);
    if (r.ok) await cache.put("rates.json", r.clone());
    return r;
  } catch (err) { const old = await cache.match("rates.json"); if (old) return old; throw err; }
}
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url), scope = new URL(self.registration.scope);
  if (e.request.method !== "GET" || url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return;
  const path = url.pathname.slice(scope.pathname.length);
  if (path.startsWith("api/")) return;
  if (path === "rates.json") return e.respondWith(rates(e.request));
  const key = e.request.mode === "navigate" ? "./" : e.request;
  e.respondWith((async () => await (await caches.open(APP)).match(key, { ignoreSearch: true }) || fetch(e.request))());
});
