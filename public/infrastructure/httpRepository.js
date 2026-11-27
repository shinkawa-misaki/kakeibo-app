// 家計簿のデータ（1 つの JSON 文書）をローカルサーバ（server.py）から読み書きするリポジトリ
export const httpRepository = {
  async load() {
    return (await fetch("/api/data")).json();
  },
  async save(doc) {
    const r = await fetch("/api/data", {method: "PUT", headers: {"Content-Type": "application/json"}, body: JSON.stringify(doc)});
    if (!r.ok) throw new Error(await r.text());
  },
};
