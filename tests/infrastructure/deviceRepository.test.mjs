// 端末の中（IndexedDB）だけに読み書きするリポジトリ（infrastructure/deviceRepository.js）:  node tests/infrastructure/deviceRepository.test.mjs
// IndexedDB は node で動く最小の偽物（下の fakeIndexedDB）。時刻は now を渡して決める（今日の日付に左右されない）
import { spec } from "../lib/spec.mjs";
import { createDeviceRepository } from "../../public/infrastructure/deviceRepository.js";

const { describe, it, eq, ok, rejects, done } = spec("infrastructure/deviceRepository");

/* ---------- IndexedDB の最小の偽物: 1 つのトランザクションの書き込みは、終わったときにまとめて反映する（abort なら捨てる） ---------- */
function fakeIndexedDB() {
  const dbs = new Map(), self = { failKey: null, last: null, opens: 0 }; // failKey のキーへの put は、その場で例外（写せない値のときと同じ）
  const order = (a, b) => (typeof a === typeof b ? (a < b ? -1 : a > b ? 1 : 0) : typeof a === "number" ? -1 : 1);
  const request = () => ({ onsuccess: null, onerror: null, result: undefined, error: null });
  function transaction(data) {
    const failKey = () => self.failKey;
    const stage = new Map([...data].map(([k, v]) => [k, new Map(v)]));
    let pending = 0, finished = false;
    const t = { oncomplete: null, onabort: null, onerror: null, error: null };
    const check = () => setTimeout(() => {
      if (finished || pending) return;
      finished = true; for (const [k, v] of stage) data.set(k, v); t.oncomplete?.();
    });
    const run = fn => { if (finished) throw new Error("TransactionInactiveError"); const q = request(); pending++; queueMicrotask(() => { q.result = fn(); pending--; q.onsuccess?.(); check(); }); return q; };
    t.objectStore = name => {
      const s = stage.get(name);
      return {
        get: k => run(() => structuredClone(s.get(k))),
        getKey: k => run(() => s.has(k) ? k : undefined),
        getAllKeys: () => run(() => [...s.keys()].sort(order)),
        put: (v, k) => { if (k === failKey()) throw new Error("DataCloneError"); return run(() => { s.set(k, structuredClone(v)); return k; }); },
        delete: k => run(() => { s.delete(k); }),
      };
    };
    t.abort = () => { if (finished) throw new Error("InvalidStateError"); finished = true; t.onabort?.(); };
    check();
    return t;
  }
  return Object.assign(self, {
    dbs,
    open(name) {
      const q = request();
      setTimeout(() => {
        let data = dbs.get(name);
        const db = { dead: false, createObjectStore: s => data.set(s, new Map()), transaction: () => { if (db.dead) throw Object.assign(new Error("InvalidStateError"), { name: "InvalidStateError" }); return transaction(data); } };
        self.last = db; self.opens++;
        q.result = db;
        if (!data) { data = new Map(); dbs.set(name, data); q.onupgradeneeded?.(); }
        q.onsuccess?.();
      });
      return q;
    },
  });
}

const led = (o = {}) => ({ labels: [], transactions: [], overview: { year: 2026, incomes: [], expenses: [] }, budget: { items: [] }, fixed: { months: [], items: [], refunds: {}, halfAdjust: {} }, salary: { settings: {}, rows: [] }, tax: { years: {}, resident: [] }, ref: {}, ...o });
// 時計を動かせる端末
const device = (start = new Date(2026, 5, 15, 12, 0)) => {
  globalThis.indexedDB = fakeIndexedDB();
  const clock = { t: start.getTime() };
  const repo = createDeviceRepository({ loadBlank: async () => led({ setup: {} }), now: () => new Date(clock.t) });
  return { repo, clock, idb: globalThis.indexedDB, later: min => { clock.t += min * 60000; } };
};
const withTx = (n, date = "2026-03-01") => led({ transactions: Array.from({ length: n }, (_, i) => ({ id: "t" + i, date, amount: i + 1 })) });

describe("読み込み", () => {
  it("初めて開くと、雛形から今日の年・月の空の家計簿を作って保存する", async () => {
    const { repo } = device();
    const doc = await repo.load();
    eq([doc.overview.year, doc.fixed.months, doc.tax.years, doc.setup], [2026, ["2026-06"], { 2026: {} }, {}]);
    eq((await repo.load()).fixed.months, ["2026-06"], "2 回目は保存した文書を返す");
  });
  it("保存した文書を読み込む", async () => { const { repo } = device(); await repo.save(withTx(2)); eq((await repo.load()).transactions.length, 2); });
});

describe("保存と、最後に直した時刻", () => {
  it("人が直した保存は、最後に直した時刻を今にする", async () => {
    const d = device(); await d.repo.save(withTx(1));
    eq((await d.repo.info()).editedAt, d.clock.t);
  });
  it("人が直したのではない保存（edited: false）は、時刻を変えない", async () => {
    const d = device(); await d.repo.save(withTx(1)); const t = d.clock.t; d.later(5);
    await d.repo.save(withTx(2), { edited: false });
    eq((await d.repo.info()).editedAt, t);
  });
  it("端末の時計が戻っても、最後に直した時刻は前より後にする", async () => {
    const d = device(); await d.repo.save(withTx(1)); const first = d.clock.t;
    d.later(-60); await d.repo.save(withTx(2));
    eq((await d.repo.info()).editedAt, first + 1);
  });
  it("何も入っていなければ info は空", async () => { const { repo } = device(); eq(await repo.info(), {}); });
  it("書き出した時刻を残す", async () => { const d = device(); await d.repo.save(withTx(1)); await d.repo.markExported(); eq((await d.repo.info()).exportedAt, d.clock.t); });
  it("保存した文書は写しなので、あとで元を書き換えても変わらない", async () => {
    const { repo } = device(), doc = withTx(1); await repo.save(doc); doc.transactions.push({ id: "x" });
    eq((await repo.load()).transactions.length, 1);
  });
});

describe("直前の版のバックアップ", () => {
  it("内容が変わる保存で、前の版をバックアップに残す", async () => {
    const d = device(); await d.repo.save(withTx(1)); await d.repo.save(withTx(2));
    const { recent } = await d.repo.backups();
    eq([recent.length, (await d.repo.readBackup("recent", recent[0])).transactions.length], [1, 1]);
  });
  it("変わらない保存ではバックアップを作らない", async () => {
    const d = device(); await d.repo.save(withTx(1)); await d.repo.save(withTx(1));
    eq((await d.repo.backups()).recent.length, 0);
  });
  it("見ている年が違うだけなら、変わらないとみなす", async () => {
    const d = device(); await d.repo.save(withTx(1)); const other = withTx(1); other.overview.year = 2020; await d.repo.save(other);
    eq((await d.repo.backups()).recent.length, 0);
  });
  it("10 分に 1 つまで。10 分たてば次を残す", async () => {
    const d = device();
    for (let i = 1; i <= 4; i++) { await d.repo.save(withTx(i)); d.later(3); }
    const a = (await d.repo.backups()).recent.length;
    d.later(10); await d.repo.save(withTx(9));
    eq([a, (await d.repo.backups()).recent.length], [1, 2]);
  });
  it("最新の 30 個だけ残し、一覧は新しい順", async () => {
    const d = device();
    for (let i = 1; i <= 35; i++) { await d.repo.save(withTx(i)); d.later(11); }
    const { recent } = await d.repo.backups();
    eq([recent.length, recent[0] > recent.at(-1), (await d.repo.readBackup("recent", recent[0])).transactions.length], [30, true, 34]);
  });
  it("丸ごと入れ替えるときは、10 分たっていなくても必ず残す", async () => {
    const d = device(); await d.repo.save(withTx(1)); await d.repo.save(withTx(2));
    await d.repo.replace(withTx(3));
    eq((await d.repo.backups()).recent.length, 2);
  });
});

describe("丸ごと入れ替える（replace）", () => {
  it("家計簿の形でなければ入れ替えない", async () => { const { repo } = device(); let msg = ""; try { repo.replace({}); } catch (e) { msg = e.message; } eq(msg, "家計簿のデータではありません"); });
  it("入れ替えると、最後に直した時刻を今にする", async () => {
    const d = device(); await d.repo.replace(withTx(1));
    eq([(await d.repo.info()).editedAt, (await d.repo.load()).transactions.length], [d.clock.t, 1]);
  });
});

describe("前の版の同期の名残", () => {
  it("開いたときに、同期の鍵（sync）と年末の下書きの印（yearlyDraft）が残っていれば消す（家計簿は残る）", async () => {
    const d = device(); await d.repo.save(withTx(1));
    const main = d.idb.dbs.get("kakeibo").get("main");
    main.set("sync", { code: "kakeibo-sync:1:x", rev: 3 }); main.set("yearlyDraft", 2026);
    const doc = await d.repo.load(), left = d.idb.dbs.get("kakeibo").get("main");
    eq([left.has("sync"), left.has("yearlyDraft"), doc.transactions.length], [false, false, 1]);
  });
});

describe("年末の 1 年分", () => {
  const year2026 = () => withTx(2, "2026-05-01");
  it("12/31 に保存すると、その年の 1 年分を残す", async () => {
    const d = device(new Date(2026, 11, 31, 10)); await d.repo.save(year2026());
    const { yearly } = await d.repo.backups();
    eq([yearly, (await d.repo.readBackup("yearly", 2026)).overview.year], [[2026], 2026]);
  });
  it("その年の記録が無ければ残さない", async () => { const d = device(new Date(2026, 11, 31, 10)); await d.repo.save(withTx(1, "2025-05-01")); eq((await d.repo.backups()).yearly, []); });
  it("年が明けてから開いても、前の年の分がまだ無ければ残す", async () => { const d = device(new Date(2027, 0, 1, 9)); await d.repo.save(year2026()); eq((await d.repo.backups()).yearly, [2026]); });
  it("年が明けたあとは、もう残した 1 年分を書き直さない", async () => {
    const d = device(new Date(2026, 11, 31, 10)); await d.repo.save(year2026());
    d.later(24 * 60); await d.repo.save(withTx(5, "2026-05-01"));
    eq((await d.repo.readBackup("yearly", 2026)).transactions.length, 2);
  });
});

describe("失敗したときは何も書かない", () => {
  it("トランザクションの途中で失敗したら、それまでの書き込みも残らない", async () => {
    const d = device(); await d.repo.save(withTx(1));
    d.idb.failKey = "info"; // 文書とバックアップを書いたあと、最後に直した時刻を書くところで失敗させる
    await rejects(d.repo.save(withTx(2)), "DataCloneError");
    d.idb.failKey = null;
    eq([(await d.repo.load()).transactions.length, (await d.repo.backups()).recent.length], [1, 0]);
  });
});

describe("端末の都合で失敗したとき", () => {
  it("裏にいる間に接続が切られても、開き直して保存する（知らせがあっても無くても）", async () => {
    const d = device(); await d.repo.save(withTx(1));
    d.idb.last.dead = true; await d.repo.save(withTx(2));
    d.idb.last.dead = true; d.idb.last.onclose(); await d.repo.save(withTx(3));
    eq([(await d.repo.load()).transactions.length, d.idb.opens], [3, 3]);
  });
  it("開いたときの書き込みに失敗しても、保存してある家計簿は開き、理由を warning に残す", async () => {
    const d = device(); await d.repo.save(withTx(2));
    d.idb.failKey = "doc"; const doc = await d.repo.load();
    eq([doc.transactions.length, d.repo.warning], [2, "DataCloneError"]);
    d.idb.failKey = null; await d.repo.load(); eq(d.repo.warning, "");
  });
  it("年末の 1 年分が作れなくても、家計簿は保存する", async () => {
    const d = device(new Date(2026, 11, 31, 10)), warn = console.warn; console.warn = () => {}; d.idb.failKey = 2026;
    await d.repo.save(withTx(2, "2026-05-01")); d.idb.failKey = null; console.warn = warn;
    eq([d.idb.dbs.get("kakeibo").get("main").get("doc").transactions.length, (await d.repo.backups()).yearly], [2, []]);
  });
  it("進んでいた時計が直ったあとも、バックアップは 10 分に 1 つまで", async () => {
    const d = device(); d.later(60 * 24 * 30); await d.repo.save(withTx(1)); await d.repo.save(withTx(2));
    d.later(-60 * 24 * 30);
    for (let i = 3; i <= 8; i++) { await d.repo.save(withTx(i)); d.later(1); }
    const a = (await d.repo.backups()).recent.length; d.later(10); await d.repo.save(withTx(20));
    eq([a, (await d.repo.backups()).recent.length], [2, 3]);
  });
});

await done();
