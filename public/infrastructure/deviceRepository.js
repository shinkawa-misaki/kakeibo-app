// 家計簿のデータを、この端末のブラウザの中（IndexedDB）だけに読み書きするリポジトリ
//   main     doc（家計簿）・info（最後に直した時刻・書き出した時刻）
//   backups  直前の版（10 分に 1 つまで、最新 30 個。ファイルの読み込みなどで入れ替わるときは必ず）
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
  // 年末の 1 年分。12月31日の間は書き直し、年が明けたら、まだ無いときだけ作る
  async function archive(s, doc) {
    const { year, rewrite } = yearToArchive(now());
    if (!rewrite && await done(s("yearly").getKey(year))) return;
    if (!hasYear(doc, year)) return;
    s("yearly").put(extractYear(doc, year), year);
  }
  // stamp は、最後に直した時刻を前の値から決める関数
  async function write(doc, { force, stamp } = {}) {
    const copy = structuredClone(doc);
    await tx("readwrite", async s => {
      await keepPrevious(s, copy, force);
      s("main").put(copy, "doc");
      if (stamp) { const info = await done(s("main").get("info")) || {}; s("main").put({...info, editedAt: stamp(info.editedAt || 0)}, "info"); }
      await archive(s, copy);
    });
  }

  const edit = before => Math.max(now().getTime(), before + 1); // 端末の時計が戻っても、前に直した時刻より後にする

  return {
    async load() {
      // 念のため、前の版の同期の鍵（sync）と年末の下書きの印（yearlyDraft）が残っていれば消す（同期は無くなった）
      await tx("readwrite", s => { s("main").delete("sync"); s("main").delete("yearlyDraft"); });
      const doc = await get("main", "doc");
      if (doc) { await write(doc); return doc; } // 開いたときにも、前の年のバックアップを確かめる
      const blank = newLedger(await loadBlank(), now());
      await write(blank);
      return blank;
    },
    save: (doc, { edited = true } = {}) => write(doc, { stamp: edited ? edit : undefined }),
    // 家計簿を丸ごと入れ替える（今の内容はバックアップに残す）
    replace(doc) {
      if (!isLedger(doc)) throw new Error("家計簿のデータではありません");
      return write(doc, { force: true, stamp: edit });
    },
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
