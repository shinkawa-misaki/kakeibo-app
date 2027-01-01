// 家計簿の文書を持ち、少し待ってから保存する（application/store.js）:  node tests/application/store.test.mjs
// リポジトリは偽物（メモリの中）
import { spec } from "../lib/spec.mjs";
import { createStore } from "../../public/application/store.js";

const { describe, it, eq, ok, done } = spec("application/store");
const tick = () => new Promise(r => setTimeout(r));
const sleep = ms => new Promise(r => setTimeout(r, ms));
// 保存を数える偽のリポジトリ。fail を立てると保存に失敗する
const repo = (first = { v: 0 }) => { const r = { saved: [], fail: null, load: async () => structuredClone(first), save: async (d, o) => { if (r.fail) throw new Error(r.fail); r.saved.push([structuredClone(d), o]); } }; return r; };

describe("保存の順番", () => {
  // 2 つの it は続けて 1 つの流れを確かめる（保存を止めておき、重ねる）
  const log = [], hold = [];
  const st = createStore({ load: async () => ({ v: 0 }), save: (d, o) => { log.push([d.v, o.edited]); return new Promise(r => hold.push(r)); } });
  it("閉じるときは、前の保存を待たずに送る", async () => {
    await st.load(); st.doc.v = 1; st.commit(); st.flush(); await tick(); st.doc.v = 2; st.commit(true, { auto: true }); st.flush({ closing: true });
    eq(log, [[1, true], [2, false]]);
  });
  it("重なったら、最後は新しい内容で終わる", async () => {
    hold.splice(0).forEach(r => r()); await tick(); hold.splice(0).forEach(r => r()); await tick();
    eq([log.at(-1), st.dirty], [[2, false], false]);
  });
});

describe("読み込み", () => {
  it("読み込むとリポジトリの文書を持ち、「保存済み」と知らせる", async () => {
    const status = [], st = createStore(repo({ v: 7 }), { onStatus: s => status.push(s) });
    eq(st.doc, null);
    await st.load();
    eq([st.doc, st.dirty, status], [{ v: 7 }, false, ["保存済み"]]);
  });
});

describe("変更の確定（commit）", () => {
  it("確定すると未保存になり、500ms 待ってから保存する", async () => {
    const r = repo(), status = [], st = createStore(r, { onStatus: s => status.push(s) });
    await st.load(); st.doc.v = 1; st.commit();
    eq([st.dirty, r.saved.length, status.at(-1)], [true, 0, "未保存…"]);
    await sleep(300); eq(r.saved.length, 0, "300ms ではまだ保存しない");
    await sleep(350);
    eq([r.saved, st.dirty], [[[{ v: 1 }, { edited: true }]], false]);
    ok(/^保存済み \d{2}:\d{2}$/.test(status.at(-1)), status.at(-1));
  });
  it("続けて確定しても、保存は最後の 1 回にまとまる", async () => {
    const r = repo(), st = createStore(r);
    await st.load();
    for (let i = 1; i <= 5; i++) { st.doc.v = i; st.commit(); await sleep(50); }
    await sleep(600);
    eq(r.saved.map(([d]) => d.v), [5]);
  });
  it("人が直した変更は edited、自動の調整（auto）だけなら edited にしない", async () => {
    const r = repo(), st = createStore(r);
    await st.load();
    st.commit(true, { auto: true }); await st.flush();
    st.commit(true, { auto: true }); st.commit(); await st.flush();
    st.commit(); st.commit(true, { auto: true }); await st.flush();
    eq(r.saved.map(([, o]) => o.edited), [false, true, true]);
  });
  it("確定すると購読者に知らせる。rerender が false なら知らせない", async () => {
    const st = createStore(repo()); let n = 0;
    st.subscribe(() => n++); await st.load();
    st.commit(); st.commit(false); await st.flush();
    eq(n, 1);
  });
});

describe("すぐに保存（flush）", () => {
  it("未保存があれば、待たずに保存する", async () => {
    const r = repo(), st = createStore(r);
    await st.load(); st.doc.v = 3; st.commit(); await st.flush();
    eq([r.saved.length, st.dirty], [1, false]);
    await sleep(550); eq(r.saved.length, 1, "あとから 2 回目の保存をしない");
  });
  it("未保存が無ければ保存しない", async () => {
    const r = repo(), st = createStore(r);
    await st.load(); await st.flush(); await st.flush({ closing: true });
    eq(r.saved.length, 0);
  });
});

describe("保存の失敗", () => {
  it("保存に失敗したら未保存のまま残し、理由を知らせ、次の保存で送り直す", async () => {
    const r = repo(), status = [], st = createStore(r, { onStatus: s => status.push(s) });
    await st.load(); st.doc.v = 1; st.commit(); r.fail = "ディスクがいっぱい";
    await st.flush();
    eq([st.dirty, status.at(-1), r.saved.length], [true, "保存に失敗: ディスクがいっぱい", 0]);
    r.fail = null; await st.flush();
    eq([st.dirty, r.saved], [false, [[{ v: 1 }, { edited: true }]]]);
  });
  it("保存できたら onSaved を呼ぶ（失敗したときは呼ばない）", async () => {
    const r = repo(); let n = 0; const st = createStore(r, { onSaved: () => n++ });
    await st.load(); r.fail = "x"; st.commit(); await st.flush(); r.fail = null; await st.flush();
    eq(n, 1);
  });
});

describe("文書の入れ替え（replace）", () => {
  it("入れ替えると購読者に知らせ、保存はしない", async () => {
    const r = repo(), st = createStore(r); let n = 0;
    st.subscribe(() => n++); await st.load();
    st.replace({ v: 9 }); await st.flush();
    eq([st.doc, n, st.dirty, r.saved.length], [{ v: 9 }, 1, false, 0]);
  });
});

await done();
