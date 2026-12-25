// 家計簿のデータ（1 つの文書）を持ち、変更のたびに少し待ってからリポジトリへ保存する
export function createStore(repository, { onStatus = () => {}, onSaved = () => {} } = {}) {
  let doc = null, saveTimer = null, dirty = false, saving = Promise.resolve();
  const listeners = [];
  const notify = () => listeners.forEach(f => f());

  // 保存は 1 つずつ順に行う（前の保存と重なって、古い内容があとから書かれないように）
  function save() {
    clearTimeout(saveTimer);
    return saving = saving.then(async () => {
      if (!dirty) return;
      dirty = false;
      try {
        await repository.save(doc);
        onStatus("保存済み " + new Date().toLocaleTimeString("ja-JP", {hour: "2-digit", minute: "2-digit"}));
        onSaved();
      } catch (e) { dirty = true; onStatus("保存に失敗: " + e.message); }
    });
  }

  return {
    get doc() { return doc; },
    get dirty() { return dirty; },
    async load() { doc = await repository.load(); onStatus("保存済み"); },
    // 変更を確定する（500ms 後に保存）。rerender なら購読者（画面）に知らせる
    commit(rerender = true) {
      dirty = true;
      onStatus("未保存…");
      clearTimeout(saveTimer);
      saveTimer = setTimeout(save, 500);
      if (rerender) notify();
    },
    // 同期や読み込みで、文書を丸ごと入れ替える（保存は呼び出し側がする）
    replace(next) { doc = next; notify(); },
    subscribe(f) { listeners.push(f); },
    // 未保存の変更があれば、待たずに保存する（ページを閉じる前など）
    flush() { return dirty ? save() : saving; },
  };
}
