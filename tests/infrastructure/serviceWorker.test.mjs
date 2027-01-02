// インストールした版のファイルと税率の受け渡し（pwa/sw.js）:  node tests/infrastructure/serviceWorker.test.mjs
// Service Worker の環境は最小の偽物。通信はしない
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { spec, ROOT } from "../lib/spec.mjs";

const { describe, it, eq, rejects, done } = spec("infrastructure/serviceWorker");
const CODE = readFileSync(ROOT + "/pwa/sw.js", "utf8").replace('"__VERSION__"', '"v2"').replace('["__FILES__"]', '["./", "ui/main.js"]');

function worker(fetch, { putFails = false } = {}) {
  const stores = new Map(), on = {}, timers = [], key = k => typeof k === "string" ? k : k.url;
  const caches = {
    open: async n => { if (!stores.has(n)) stores.set(n, new Map()); const s = stores.get(n);
      return { put: async (k, r) => { if (putFails) throw new Error("QuotaExceededError"); s.set(key(k), await r.text()); }, match: async k => s.has(key(k)) ? new Response(s.get(key(k))) : undefined }; },
    keys: async () => [...stores.keys()], delete: async n => stores.delete(n), has: async n => stores.has(n),
  };
  const self = { addEventListener: (t, f) => { on[t] = f; }, registration: { scope: "https://x.test/app/" }, clients: { claim() {} }, skipWaiting() {} };
  runInNewContext(CODE, { self, caches, fetch, URL, Response, Promise, Error, setTimeout: (f, ms, ...a) => { timers.push(() => f(...a)); } });
  const fire = (type, e = {}) => { let p; on[type]({ ...e, waitUntil: x => { p ??= x; }, respondWith: x => { p = x; } }); return p; };
  return { stores, timers, install: () => fire("install"), rates: async () => (await fire("fetch", { request: { method: "GET", mode: "cors", url: "https://x.test/app/rates.json" } })).text() };
}
const cached = async w => { w.stores.set("kakeibo-rates", new Map([["rates.json", "old"]])); return w; };

describe("インストール", () => {
  it("版を付けた住所から取り、もとの名前で端末に入れる", async () => {
    const urls = [], w = worker(async u => { urls.push(u); return new Response("code " + u); }); await w.install();
    eq([urls, [...w.stores.get("kakeibo-app-v2").keys()]], [["./?v=v2", "ui/main.js?v=v2"], ["./", "ui/main.js"]]);
  });
  it("1 つでも取れなければ、新しい版にせず、途中まで入れたものも残さない", async () => {
    const w = worker(async u => new Response("", { status: u.startsWith("ui") ? 404 : 200 }));
    await rejects(w.install(), "ui/main.js を取れません（404）"); eq(w.stores.has("kakeibo-app-v2"), false);
    const used = worker(async () => new Response("", { status: 500 })); used.stores.set("kakeibo-app-v2", new Map([["./", "x"]])); // 前の版に戻すとき: 使っているものは消さない
    await rejects(used.install(), "./ を取れません（500）"); eq(used.stores.has("kakeibo-app-v2"), true);
  });
});
describe("税率（rates.json）", () => {
  it("新しいものを取って使い、残す", async () => { const w = await cached(worker(async () => new Response("new"))); eq([await w.rates(), w.stores.get("kakeibo-rates").get("rates.json")], ["new", "new"]); });
  it("断られたとき（503）・取れないときは、前のものを使う", async () => eq([await (await cached(worker(async () => new Response("x", { status: 503 })))).rates(), await (await cached(worker(async () => { throw new Error("offline"); }))).rates()], ["old", "old"]));
  it("返事が来ないときは、少し待ってから前のものを使う", async () => {
    const w = await cached(worker(() => new Promise(() => {}))), p = w.rates();
    while (!w.timers.length) await new Promise(r => setTimeout(r)); w.timers[0](); eq(await p, "old");
  });
  it("残せなくても、取れたものは使う", async () => eq(await worker(async () => new Response("new"), { putFails: true }).rates(), "new"));
});

await done();
