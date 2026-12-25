// 家計簿のデータを、この端末のブラウザの中（IndexedDB）だけに読み書きするリポジトリ
//   main     doc（家計簿）・sync（同期の相手と、前に同期した内容）・info（最後に直した時刻・書き出した時刻）
//   backups  直前の版（10 分に 1 つまで、最新 30 個。読み込みや同期の開始で入れ替わるときは必ず）
//   yearly   年末の 1 年分（古くなっても消さない）
import { isLedger, newLedger } from "../domain/ledger/document.js";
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
    const out = await work(s => t.objectStore(s));
    await finished;
    return out;
  }
  const get = (store, key) => tx("readonly", s => done(s(store).get(key)));

  async function keepPrevious(s, force) {
    const old = await done(s("main").get("doc"));
    if (!old) return;
    const keys = await done(s("backups").getAllKeys()), t = now().getTime();
    if (!force && keys.length && t - keys.at(-1) < GAP && t >= keys.at(-1)) return;
    s("backups").put(old, Math.max(t, (keys.at(-1) || 0) + 1));
    for (const k of keys.slice(0, Math.max(0, keys.length + 1 - KEEP))) s("backups").delete(k);
  }
  async function write(doc, { sync, force, edited } = {}) {
    const copy = structuredClone(doc), syncCopy = sync === undefined ? undefined : structuredClone(sync);
    const { year, rewrite } = yearToArchive(now());
    await tx("readwrite", async s => {
      await keepPrevious(s, force);
      s("main").put(copy, "doc");
      if (syncCopy === null) s("main").delete("sync"); else if (syncCopy) s("main").put(syncCopy, "sync");
      if (edited) s("main").put({...await done(s("main").get("info")), editedAt: now().getTime()}, "info");
      if ((rewrite || !await done(s("yearly").getKey(year))) && hasYear(copy, year)) s("yearly").put(extractYear(copy, year), year);
    });
  }

  return {
    async load() {
      const doc = await get("main", "doc");
      if (doc) { await write(doc); return doc; } // 開いたときにも、前の年のバックアップを確かめる
      const blank = newLedger(await loadBlank(), now());
      await write(blank);
      return blank;
    },
    save: doc => write(doc, { edited: true }),
    // 同期で届いた内容と、同期の状態をいっしょに書く（片方だけ残って、届いた変更を打ち消さないように）
    saveSynced: (doc, sync) => write(doc, { sync }),
    // 家計簿を丸ごと入れ替える（今の内容はバックアップに残す）。sync に null を渡すと同期の状態を消す
    replace(doc, sync) {
      if (!isLedger(doc)) throw new Error("家計簿のデータではありません");
      return write(doc, { sync, force: true, edited: true });
    },
    loadSync: () => get("main", "sync"),
    clearSync: () => tx("readwrite", s => { s("main").delete("sync"); }),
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
