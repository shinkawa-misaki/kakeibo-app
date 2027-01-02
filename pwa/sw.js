// アプリのファイルを端末に入れておき、通信できないときも開けるようにする。家計簿のデータはここでは扱わない
// VERSION と FILES は build_app.py が入れる
const VERSION = "__VERSION__", FILES = ["__FILES__"];
const APP = "kakeibo-app-" + VERSION, RATES = "kakeibo-rates";

self.addEventListener("install", e => e.waitUntil(
  caches.has(APP).then(had => caches.open(APP).then(c => Promise.allSettled(FILES.map(async f => {
    // ?v= は、配信のキャッシュに残っている 1 つ前の版のファイルを受け取らないため。入れるときの名前には付けない
    const r = await fetch(`${f}?v=${VERSION}`, { cache: "reload" });
    if (!r.ok) throw new Error(`${f} を取れません（${r.status}）`);
    await c.put(f, r);
  }))).then(async all => {
    const bad = all.find(x => x.status === "rejected");
    if (!bad) return;
    if (!had) await caches.delete(APP); // 途中まで入れたものを残さない（端末の空きを使い続けないように）。前の版に戻すときは、今使っているものなので消さない
    throw bad.reason;
  }))));
self.addEventListener("activate", e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith("kakeibo-app-") && k !== APP) await caches.delete(k);
  await self.clients.claim();
})()));
// 画面の「更新する」が押されたら、新しい版に切り替える
self.addEventListener("message", e => { if (e.data === "update") self.skipWaiting(); });

// 税率は新しいものを取りにいく。取れない・断られた・3 秒待っても来ないときは、端末にある前のものを使う（遅れて届いたら、次に使うために残す）
const WAIT = 3000;
async function rates(e) {
  const cache = await caches.open(RATES), old = await cache.match("rates.json");
  const fresh = fetch(e.request).then(async r => {
    if (r.ok) await cache.put("rates.json", r.clone()).catch(() => {}); // 残せなくても、取れたものは使う
    return r;
  });
  if (!old) return fresh;
  e.waitUntil(fresh.catch(() => {}));
  return Promise.race([fresh.then(r => r.ok ? r : old, () => old), new Promise(res => setTimeout(res, WAIT, old))]);
}
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url), scope = new URL(self.registration.scope);
  if (e.request.method !== "GET" || url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return;
  const path = url.pathname.slice(scope.pathname.length);
  if (path === "rates.json") return e.respondWith(rates(e));
  const key = e.request.mode === "navigate" ? "./" : e.request;
  e.respondWith((async () => await (await caches.open(APP)).match(key, { ignoreSearch: true }) || fetch(e.request))());
});
