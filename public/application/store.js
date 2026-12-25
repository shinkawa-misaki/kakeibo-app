// 家計簿のデータ（1 つの文書）を持ち、変更のたびに少し待ってからリポジトリへ保存する
export function createStore(repository, { onStatus = () => {}, onSaved = () => {} } = {}) {
  let doc = null, saveTimer = null, dirty = false, edited = false, sending = 0, saving = Promise.resolve();
  const listeners = [];
  const notify = () => listeners.forEach(f => f());

  async function send() {
    const mine = edited;
    dirty = edited = false; sending++;
    try {
      await repository.save(doc, { edited: mine });
      onStatus("保存済み " + new Date().toLocaleTimeString("ja-JP", {hour: "2-digit", minute: "2-digit"}));
      onSaved();
    } catch (e) { dirty = true; edited ||= mine; onStatus("保存に失敗: " + e.message); }
    finally { sending--; }
  }
  // 保存は 1 つずつ順に行う（前の保存と重なって、古い内容があとから書かれないように）
  function save() {
    clearTimeout(saveTimer);
    return saving = saving.then(() => dirty ? send() : undefined);
  }
  // ページが閉じられそうなとき: 前の保存を待つと送れないまま閉じられるので、すぐに送る。
  // 前の保存と重なったときは、ページが残っていれば最後にもう一度保存して、新しい内容で終わらせる
  function saveNow() {
    clearTimeout(saveTimer);
    const overlap = sending > 0, now = send();
    return saving = Promise.all([saving, now]).then(() => overlap ? send() : undefined);
  }

  return {
    get doc() { return doc; },
    get dirty() { return dirty; },
    async load() { doc = await repository.load(); onStatus("保存済み"); },
    // 変更を確定する（500ms 後に保存）。rerender なら購読者（画面）に知らせる
    // auto は、人が家計簿を直したのではない変更（見る年の切り替え・起動時の自動の調整）。同期で「最後に直した端末」に数えない
    commit(rerender = true, { auto = false } = {}) {
      dirty = true; edited ||= !auto;
      onStatus("未保存…");
      clearTimeout(saveTimer);
      saveTimer = setTimeout(save, 500);
      if (rerender) notify();
    },
    // 同期や読み込みで、文書を丸ごと入れ替える（保存は呼び出し側がする）
    replace(next) { doc = next; notify(); },
    subscribe(f) { listeners.push(f); },
    // 未保存の変更があれば、待たずに保存する。closing はページが閉じられそうなとき
    flush({ closing = false } = {}) { return !dirty ? saving : closing ? saveNow() : save(); },
  };
}
