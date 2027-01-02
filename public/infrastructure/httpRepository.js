// 家計簿のデータ（1 つの JSON 文書）をローカルサーバ（server.py）から読み書きするリポジトリ
// 保存には、もとにした版（ETag）を付ける。別のタブが先に書いていたら、サーバが断る（409）ので、相手の入力を消さない
const CLIENT = Math.random().toString(36).slice(2); // このタブの印。自分の保存が重なったときは、版が古くても断らない
let version = null;
export const httpRepository = {
  async load() {
    const r = await fetch("/api/data");
    version = r.headers.get("ETag");
    return r.json();
  },
  async save(doc) {
    const r = await fetch("/api/data", {method: "PUT", body: JSON.stringify(doc),
      headers: {"Content-Type": "application/json", ...(version ? {"If-Match": version, "X-Kakeibo-Client": CLIENT} : {})}});
    if (r.status === 409) throw new Error("別のタブで家計簿が変わっています。このタブの変更は保存できないので、画面を読み込み直してから入れ直してください");
    if (!r.ok) throw new Error(await r.text());
    version = r.headers.get("ETag") || version;
  },
};
