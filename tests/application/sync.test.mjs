// 端末どうしの同期の流れ（application/sync.js）:  node tests/application/sync.test.mjs
// 置き場（syncRoom）・リポジトリ・store は偽物（メモリの中）。通信はしない
import { spec } from "../lib/spec.mjs";
import { createSync } from "../../public/application/sync.js";

const { describe, it, eq, ok, rejects, done } = spec("application/sync");

const led = (o = {}) => ({ labels: [], transactions: [], overview: { year: 2026, incomes: [], expenses: [] }, budget: { items: [] }, fixed: { months: [], items: [], refunds: {}, halfAdjust: {} }, salary: { settings: {}, rows: [] }, tax: { years: {}, resident: [] }, ref: {}, ...o });

// 共有の置き場の偽物（版つき）。pushes に送った中身を残す
const newPlace = () => {
  const p = { server: null, removed: 0, pushes: [] };
  Object.assign(p, {
    pull: async rev => p.server && p.server.rev > rev ? structuredClone(p.server) : null,
    push: async (rev, value) => { p.pushes.push([rev, structuredClone(value)]); if ((p.server?.rev || 0) !== rev) return null; p.server = { rev: rev + 1, value: structuredClone(value) }; return rev + 1; },
    remove: async () => { p.removed++; },
  });
  return p;
};
// 端末の偽物: 文書・リポジトリ・同期
const device = (place, opt = {}) => {
  const d = { doc: led({ ref: { x: 0, y: 0 } }), info: {}, status: [], saved: [], cleared: 0, stored: opt.stored ?? null };
  d.repo = { info: async () => d.info, saveSynced: async (doc, s, at = 0) => { d.saved.push(structuredClone(s)); d.info.editedAt = Math.max(d.info.editedAt || 0, at); }, replace: async (doc, s, at) => { d.replaced = [structuredClone(doc), structuredClone(s), at]; d.info.editedAt = at; }, confirmYear: async () => { d.confirmed = (d.confirmed || 0) + 1; }, clearSync: async () => { d.cleared++; }, loadSync: async () => d.stored };
  d.sync = createSync({ store: { get doc() { return d.doc; }, dirty: false, flush: async () => {}, replace: n => { d.doc = n; } }, repository: d.repo, openRoom: async code => { d.opened = code; return d.room || place; }, newCode: () => "c", canApply: () => !d.busy, onStatus: (m, ok) => d.status.push([m, ok]) });
  d.edit = (k, v, t) => { d.doc.ref[k] = v; d.info.editedAt = t; };
  return d;
};

describe("3 台での同期", () => {
  it("3 台でも、後から直した値が残る", async () => {
    const place = newPlace(), [a, b, c] = [device(place), device(place), device(place)];
    await a.sync.start(); await b.sync.join("c"); await c.sync.join("c");
    b.edit("y", 1, 10); c.edit("x", 50, 11); a.edit("x", 60, 12);
    await a.sync.now(); await b.sync.now(); await c.sync.now(); await a.sync.now();
    try { eq([a, c].map(d => [d.doc.ref.x, d.doc.ref.y]), [[60, 1], [60, 1]]); }
    finally { for (const d of [a, b, c]) await d.sync.stop(false); }
  });
});

describe("同期を始める（start）", () => {
  it("始めるのに失敗したら、置き場を消す", async () => {
    const place = newPlace(), f = device(place); f.room = { ...place, push: async () => { throw new Error("返事なし"); } };
    eq([await f.sync.start().catch(e => e.message), place.removed, f.sync.active], ["返事なし", 1, false]);
  });
  it("始めると、新しいコードを返し、この端末の家計簿を版 0 から最後に直した時刻と一緒に送る", async () => {
    const place = newPlace(), a = device(place); a.info.editedAt = 123;
    const code = await a.sync.start();
    try {
      eq([code, a.sync.active, a.sync.code, place.pushes[0][0], place.pushes[0][1].at, place.pushes[0][1].doc.ref], ["c", true, "c", 0, 123, { x: 0, y: 0 }]);
      eq([a.saved.at(-1).rev, a.status.at(-1)], [1, ["同期済み", true]]);
    } finally { await a.sync.stop(false); }
  });
});

describe("つなぐ（join）", () => {
  it("つなぐと、つないだ先の内容に入れ替わる（見ている年はこの端末のまま）", async () => {
    const place = newPlace(), a = device(place), b = device(place);
    a.doc.ref.x = 5; a.doc.overview.year = 2025; a.info.editedAt = 77; await a.sync.start();
    b.doc.overview.year = 2027; await b.sync.join("c");
    try {
      eq([b.doc.ref.x, b.doc.overview.year, b.replaced[1].rev, b.replaced[2], b.sync.active, b.opened], [5, 2027, 1, 77, true, "c"]);
    } finally { await a.sync.stop(false); await b.sync.stop(false); }
  });
  it("届いたデータが家計簿の形でなければ、つながない", async () => {
    const place = newPlace(); place.server = { rev: 1, value: { at: 0, doc: { hello: 1 } } };
    const b = device(place);
    await rejects(b.sync.join("c"), "届いたデータが家計簿の形ではありません");
    eq([b.sync.active, b.doc.ref], [false, { x: 0, y: 0 }]);
  });
});

describe("同期する（now）", () => {
  it("同期していなければ何もしない", async () => { const d = device(newPlace()); await d.sync.now(); eq([d.status, d.sync.active], [[], false]); });
  it("変わりが無ければ送らず、年末の 1 年分を確かめて「同期済み」", async () => {
    const place = newPlace(), a = device(place); await a.sync.start();
    const n = place.pushes.length; await a.sync.now();
    try { eq([place.pushes.length - n, a.confirmed, a.status.at(-1)], [0, 1, ["同期済み", true]]); }
    finally { await a.sync.stop(false); }
  });
  it("入力の途中（canApply が false）なら、届いた変更を入れずに待つ", async () => {
    const place = newPlace(), a = device(place), b = device(place);
    await a.sync.start(); await b.sync.join("c");
    a.edit("x", 9, 50); await a.sync.now();
    b.busy = true; await b.sync.now();
    try { eq([b.doc.ref.x, b.status.at(-1)], [0, ["入力や操作が終わったら同期します", null]]); }
    finally { await a.sync.stop(false); await b.sync.stop(false); }
  });
  it("置き場とやりとりできなければ「同期できません」と知らせる", async () => {
    const place = newPlace(), a = device(place); await a.sync.start();
    a.room = null; place.pull = async () => { throw new Error("通信できません"); };
    await a.sync.now();
    try { eq([a.status.at(-1), a.sync.last.ok, a.sync.last.message], [["同期できません: 通信できません", false], false, "同期できません: 通信できません"]); }
    finally { await a.sync.stop(false); }
  });
});

describe("起動時に続ける（resume）", () => {
  it("前の同期の状態があれば、その置き場を開いて同期する", async () => {
    const place = newPlace(), a = device(place); await a.sync.start();
    const b = device(place, { stored: { code: "c", rev: 1, base: structuredClone(a.doc) } });
    await b.sync.resume();
    try { eq([b.sync.active, b.opened, b.status.at(-1)], [true, "c", ["同期済み", true]]); }
    finally { await a.sync.stop(false); await b.sync.stop(false); }
  });
  it("前の同期の状態が無ければ何もしない", async () => { const d = device(newPlace()); await d.sync.resume(); eq([d.sync.active, d.opened], [false, undefined]); });
});

describe("やめる（stop）", () => {
  it("この端末だけやめるなら、置き場は残し、同期の状態を消す", async () => {
    const place = newPlace(), a = device(place); await a.sync.start(); await a.sync.stop(false);
    eq([place.removed, a.cleared, a.sync.active, a.sync.code, a.status.at(-1)], [0, 1, false, undefined, ["", null]]);
  });
  it("どこでもやめるなら、置き場も消す", async () => {
    const place = newPlace(), a = device(place); await a.sync.start(); await a.sync.stop(true);
    eq([place.removed, a.sync.active], [1, false]);
  });
  it("置き場がもう無い（gone）ときは、そのままやめられる", async () => {
    const place = newPlace(), a = device(place); await a.sync.start();
    place.remove = async () => { throw Object.assign(new Error("同期は終了しています"), { kind: "gone" }); };
    await a.sync.stop(true); eq(a.sync.active, false);
  });
  it("ほかの理由で置き場を消せなければ、やめずに失敗を返す", async () => {
    const place = newPlace(), a = device(place); await a.sync.start();
    place.remove = async () => { throw Object.assign(new Error("通信できません"), { kind: "offline" }); };
    await rejects(a.sync.stop(true), "通信できません");
    ok(a.sync.active, "同期が止まってしまった");
    place.remove = async () => {}; await a.sync.stop(true);
  });
});

await done();
