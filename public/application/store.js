// 家計簿のデータ（1 つの文書）を持ち、変更のたびに少し待ってからリポジトリへ保存する
export function createStore(repository, { onStatus = () => {} } = {}) {
  let doc = null, saveTimer = null, dirty = false;
  const listeners = [];

  async function save() {
    try {
      await repository.save(doc);
      dirty = false;
      onStatus("保存済み " + new Date().toLocaleTimeString("ja-JP", {hour: "2-digit", minute: "2-digit"}));
    } catch (e) { onStatus("保存に失敗: " + e.message); }
  }

  return {
    get doc() { return doc; },
    async load() { doc = await repository.load(); onStatus("保存済み"); },
    // 変更を確定する（500ms 後に保存）。rerender なら購読者（画面）に知らせる
    commit(rerender = true) {
      dirty = true;
      onStatus("未保存…");
      clearTimeout(saveTimer);
      saveTimer = setTimeout(save, 500);
      if (rerender) listeners.forEach(f => f());
    },
    subscribe(f) { listeners.push(f); },
    // ページを閉じる前に、未保存の変更があれば保存する
    flush() { if (saveTimer && dirty) save(); },
  };
}
