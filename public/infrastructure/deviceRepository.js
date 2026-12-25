// 家計簿のデータを、この端末のブラウザの中（IndexedDB）だけに読み書きするリポジトリ
//   main     doc（家計簿）・sync（同期の相手と、前に同期した内容）・info（最後に直した時刻・書き出した時刻）
//            yearlyDraft（年末の 1 年分のうち、まだ同期を確かめずに作った年）
//   backups  直前の版（10 分に 1 つまで、最新 30 個。読み込みや同期の開始で入れ替わるときは必ず）
//   yearly   年末の 1 年分（古くなっても消さない）
import { isLedger, newLedger, sameLedger } from "../domain/ledger/document.js";
import { extractYear, hasYear, yearToArchive } from "../domain/ledger/yearArchive.js";

const KEEP = 30, GAP = 10 * 60 * 1000;
const done = req => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });

export function createDeviceRepository({ name = "kakeibo", loadBlank, now = () => new Date() }) {
  let opened = null;
  const open = () => opened ??= new Promise((res, rej) => {
    const q = indexedDB.open(name, 1);
    q.onupgradeneeded = () => { for (const s of ["main", "backups", "yearly"]) q.result.createObjectStore(s); };
    q.onsuccess = () => res(q.result);
    q.onerror = () => { opened = null; rej(q.error); };
  });
  // 1 つのトランザクションで読み書きする。途中で失敗したら何も書かれない
  async function tx(mode, work) {
    const db = await open(), t = db.transaction(["main", "backups", "yearly"], mode);
    const finished = new Promise((res, rej) => { t.oncomplete = res; t.onabort = t.onerror = () => rej(t.error || new Error("保存できませんでした")); });
    finished.catch(() => {});
    let out;
    try { out = await work(s => t.objectStore(s)); }
    catch (e) { try { t.abort(); } catch { /* すでに終わっている */ } throw e; }
    await finished;
    return out;
  }
  const get = (store, key) => tx("readonly", s => done(s(store).get(key)));

  async function keepPrevious(s, next, force) {
    const old = await done(s("main").get("doc"));
    if (!old || sameLedger(old, next)) return; // 変わらない保存で、役に立つバックアップを押し出さない
    const keys = await done(s("backups").getAllKeys()), t = now().getTime();
    if (!force && keys.length && t - keys.at(-1) < GAP && t >= keys.at(-1)) return;
    s("backups").put(old, Math.max(t, (keys.at(-1) || 0) + 1));
    for (const k of keys.slice(0, Math.max(0, keys.length + 1 - KEEP))) s("backups").delete(k);
  }
  // 年末の 1 年分。同期している端末では、ほかの端末の入力がまだ届いていないことがあるので下書きの印を付け、
  // 年が明けて最初に同期できたとき（confirmed）に、そろった内容で書き直す
  async function archive(s, doc, synced, confirmed) {
    const { year, rewrite } = yearToArchive(now()), draft = await done(s("main").get("yearlyDraft")) === year;
    if (!rewrite && await done(s("yearly").getKey(year)) && !(draft && confirmed)) return;
    if (!hasYear(doc, year)) return;
    s("yearly").put(extractYear(doc, year), year);
    if (synced && (rewrite || !confirmed)) s("main").put(year, "yearlyDraft"); else s("main").delete("yearlyDraft");
  }
  // stamp は、最後に直した時刻を前の値から決める関数
  async function write(doc, { sync, force, stamp } = {}) {
    const copy = structuredClone(doc), syncCopy = sync === undefined ? undefined : structuredClone(sync);
    await tx("readwrite", async s => {
      await keepPrevious(s, copy, force);
      s("main").put(copy, "doc");
      if (syncCopy === null) s("main").delete("sync"); else if (syncCopy) s("main").put(syncCopy, "sync");
      if (stamp) { const info = await done(s("main").get("info")) || {}; s("main").put({...info, editedAt: stamp(info.editedAt || 0)}, "info"); }
      await archive(s, copy, sync === undefined ? !!await done(s("main").getKey("sync")) : !!sync, !!sync);
    });
  }

  const edit = before => Math.max(now().getTime(), before + 1); // 端末の時計がずれていても、受け取った変更より後にする

  return {
    async load() {
      const doc = await get("main", "doc");
      if (doc) { await write(doc); return doc; } // 開いたときにも、前の年のバックアップを確かめる
      const blank = newLedger(await loadBlank(), now());
      await write(blank);
      return blank;
    },
    save: (doc, { edited = true } = {}) => write(doc, { stamp: edited ? edit : undefined }),
    // 同期で届いた内容と、同期の状態をいっしょに書く（片方だけ残って、届いた変更を打ち消さないように）
    // at は、届いた内容が最後に直された時刻。まとめた内容はそれより古くない
    saveSynced: (doc, sync, at = 0) => write(doc, { sync, stamp: before => Math.max(before, at) }),
    // 変わりが無いと確かめたとき: 下書きだった年末の 1 年分を仕上げる
    confirmYear: doc => tx("readwrite", s => archive(s, doc, true, true)),
    // 家計簿を丸ごと入れ替える（今の内容はバックアップに残す）。sync に null を渡すと同期の状態を消す。at は、つないだ先で最後に直された時刻
    replace(doc, sync, at) {
      if (!isLedger(doc)) throw new Error("家計簿のデータではありません");
      return write(doc, { sync, force: true, stamp: at === undefined ? edit : () => at });
    },
    loadSync: () => get("main", "sync"),
    clearSync: () => tx("readwrite", s => { s("main").delete("sync"); s("main").delete("yearlyDraft"); }),
    info: async () => await get("main", "info") || {},
    markExported: () => tx("readwrite", async s => { s("main").put({...await done(s("main").get("info")), exportedAt: now().getTime()}, "info"); }),
    // バックアップの一覧（新しい順）と、その中身
    async backups() {
      const [recent, yearly] = await tx("readonly", s => Promise.all([done(s("backups").getAllKeys()), done(s("yearly").getAllKeys())]));
      return { recent: recent.reverse(), yearly: yearly.reverse() };
    },
    readBackup: (kind, key) => get(kind === "yearly" ? "yearly" : "backups", Number(key)),
  };
}
