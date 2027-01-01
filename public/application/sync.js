// 端末どうしの同期: 届いた変更をまとめ、この端末の変更を送る。暗号化と通信は syncRoom、まとめ方は merge
import { isLedger, mergeLedgers, sameLedger } from "../domain/ledger/document.js";

const AFTER_EDIT = 3000, RETRY = 5000;

export function createSync({ store, repository, openRoom, newCode, canApply = () => true, onStatus = () => {} }) {
  let state = null, room = null, running = null, timer = null, last = { ok: null, message: "" };
  const report = (ok, message) => { last = { ok, message, at: Date.now() }; onStatus(message, ok); };
  const later = ms => { clearTimeout(timer); timer = setTimeout(run, ms); };
  const pack = async doc => ({ at: (await repository.info()).editedAt || 0, doc });
  const unpack = v => { if (!isLedger(v?.doc)) throw new Error("届いたデータが家計簿の形ではありません"); return v; };

  async function step() {
    const mine = state, alive = () => state === mine;
    await store.flush();
    for (let i = 0; i < 5; i++) {
      const got = await room.pull(state.rev);
      if (!alive()) return;
      if (got) {
        const { at, doc } = unpack(got.value), { editedAt = 0 } = await repository.info();
        if (!alive()) return;
        if (!canApply()) { report(null, "入力や操作が終わったら同期します"); return later(RETRY); }
        // 写しを渡す。base と同じ物を画面が書き換えると、この端末の変更に気づけなくなる
        const merged = mergeLedgers(mine.base, store.doc, structuredClone(doc), editedAt >= at);
        if (!sameLedger(merged, store.doc)) store.replace(merged);
        Object.assign(mine, { rev: got.rev, base: doc });
        await repository.saveSynced(store.doc, mine, at); // 送り直すときに、届いた変更より古い時刻を付けないように at も残す
        if (!alive()) return;
      }
      if (sameLedger(store.doc, mine.base)) { if (!got) await repository.confirmYear(store.doc); return alive() && report(true, "同期済み"); }
      const snap = structuredClone(store.doc);
      const rev = await room.push(mine.rev, await pack(snap));
      if (!alive()) return;
      if (rev === null) continue; // 先に別の端末が書いた。読み直してまとめる
      Object.assign(mine, { rev, base: snap });
      await repository.saveSynced(store.doc, mine);
      if (!alive()) return;
      if (!store.dirty) return report(true, "同期済み");
      return later(AFTER_EDIT);
    }
    later(RETRY);
  }
  function run() {
    if (!state || !room) return Promise.resolve();
    clearTimeout(timer);
    return running ??= step().catch(e => report(false, "同期できません: " + e.message)).finally(() => { running = null; });
  }

  async function begin(next, opened) { state = next; room = opened; report(true, "同期済み"); }

  return {
    get active() { return !!state; },
    get code() { return state?.code; },
    get last() { return last; },
    // 起動時: 前からの同期を続ける
    async resume() { const s = await repository.loadSync(); if (s) { room = await openRoom(s.code); state = s; await run(); } },
    now: run,
    edited() { if (state) later(AFTER_EDIT); },
    // この端末の家計簿で同期を始める。QR コードにする文字を返す
    async start() {
      await store.flush();
      const code = newCode(), opened = await openRoom(code), snap = structuredClone(store.doc);
      let next;
      try {
        next = { code, rev: await opened.push(0, await pack(snap)), base: snap };
        await repository.saveSynced(store.doc, next);
      } catch (e) { await opened.remove().catch(() => {}); throw e; } // 返事だけ届かなかった置き場を、サーバに残さない
      await begin(next, opened); later(AFTER_EDIT);
      return code;
    },
    // 読み取ったコードの家計簿につなぐ。この端末の家計簿は、つないだ先の内容に入れ替わる（前の内容はバックアップに残る）
    async join(code) {
      const opened = await openRoom(code), got = await opened.pull(0), { at, doc } = unpack(got.value);
      await store.flush();
      const next = { code, rev: got.rev, base: doc };
      const local = {...structuredClone(doc), overview: {...structuredClone(doc.overview), year: store.doc.overview.year}};
      await repository.replace(local, next, at);
      store.replace(local);
      await begin(next, opened);
    },
    // この端末の同期をやめる（家計簿は残る）。everywhere なら AWS の暗号文も消し、ほかの端末の同期も止める
    async stop(everywhere) {
      if (everywhere) { try { await room.remove(); } catch (e) { if (e.kind !== "gone") throw e; } }
      state = null; room = null; clearTimeout(timer);
      await running; // 途中の同期が、消したあとに状態を書き戻さないように
      clearTimeout(timer);
      await repository.clearSync();
      report(null, "");
    },
  };
}
