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
    q.onsuccess = () => {
      const db = q.result;
      db.onclose = () => { opened = null; }; // iOS などは、裏に回したアプリの接続を切ることがある。次に使うときに開き直す
      db.onversionchange = () => { opened = null; db.close(); };
      res(db);
    };
    q.onerror = () => { opened = null; rej(q.error); };
  });
  // 1 つのトランザクションで読み書きする。途中で失敗したら何も書かれない
  async function tx(mode, work) {
    const begin = async () => (await open()).transaction(["main", "backups", "yearly"], mode);
    const t = await begin().catch(e => { if (e?.name !== "InvalidStateError") throw e; opened = null; return begin(); }); // 接続が切れていたら、1 度だけ開き直す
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
    // 前に残した時刻。一覧の番号は、端末の時計が戻ると時刻より先になるので、別に覚えておく
    const last = await done(s("main").get("backupAt")) ?? keys.at(-1);
    if (!force && keys.length && t - last < GAP && t >= last) return;
    s("backups").put(old, Math.max(t, (keys.at(-1) || 0) + 1));
    s("main").put(t, "backupAt");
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
    const run = yearly => tx("readwrite", async s => {
      await keepPrevious(s, copy, force);
      s("main").put(copy, "doc");
      if (stamp) { const info = await done(s("main").get("info")) || {}; s("main").put({...info, editedAt: stamp(info.editedAt || 0)}, "info"); }
      if (yearly) await archive(s, copy);
    });
    // 年末の 1 年分が作れなくても、家計簿そのものは保存する（丸ごとの入れ替えは、壊れた中身を受け取らないように、失敗させる）
    try { await run(true); } catch (e) { if (force) throw e; await run(false); console.warn("年末の 1 年分を残せませんでした", e); }
  }

  const edit = before => Math.max(now().getTime(), before + 1); // 端末の時計が戻っても、前に直した時刻より後にする

  let warning = "";
  return {
    get warning() { return warning; }, // 開けたが、開いたときの書き込みに失敗していれば、その理由（無ければ空）
    async load() {
      warning = "";
      // 念のため、前の版の同期の鍵（sync）と年末の下書きの印（yearlyDraft）が残っていれば消す（同期は無くなった）
      await tx("readwrite", s => { s("main").delete("sync"); s("main").delete("yearlyDraft"); }).catch(() => {}); // 消せなくても開く
      const doc = await get("main", "doc");
      if (doc) { // 開いたときにも、前の年のバックアップを確かめる。書けなくても（空きが無いなど）、家計簿は開いて書き出せるようにする
        try { await write(doc); } catch (e) { warning = e?.message || String(e); }
        return doc;
      }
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
