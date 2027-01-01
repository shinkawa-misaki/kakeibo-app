// 支出の分類を選ぶ欄。分類は、設定したラベル（「振替」を除く）から選ぶ
//   ラベルに無い分類が入っている行（前に手で入れた分類）は、その名前を残して選べるようにする
import { app } from "../app.js";
import { esc } from "../format.js";
import { ALREADY_COUNTED } from "../../domain/ledger/transaction.js";

export const groupLabels = () => (app.store.doc.labels || []).filter(l => l !== ALREADY_COUNTED);
export function groupOptions(value) {
  const v = (value || "").trim(), labels = groupLabels(), old = v && !labels.includes(v);
  return `<option value="" ${v ? "" : "selected"}>未設定</option>${old ? `<option value="${esc(v)}" selected>${esc(v)}（ラベルに無い）</option>` : ""}`
    + labels.map(l => `<option value="${esc(l)}" ${l === v ? "selected" : ""}>${esc(l)}</option>`).join("");
}
// data-path の select（main.js がまとめて家計簿に書く）
export const groupSelect = (path, value, label = "分類") => `<select class="c" data-path="${esc(path)}" aria-label="${esc(label)}">${groupOptions(value)}</select>`;
