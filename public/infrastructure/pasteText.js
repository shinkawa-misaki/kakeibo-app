// 銀行・カードの Web 画面などからコピーした明細のテキストを読む（外のデータ形式 → 明細の形）
// 1 行 1 件、タブ（無ければカンマ）区切り。列の推測は CSV の取り込みと同じ（bankCsv.js）なので、
// 見出しをいっしょにコピーしても、見出しが無くても読める。日付の無い行（途中の見出し・合計など）は飛ばす
import { parseCSV, parseDate, guessMapping, toTransactions } from "./bankCsv.js";

export function parsePastedText(text){
  const rows = parseCSV(text, text.includes("\t") ? "\t" : ",");
  const dated = r => r.some(c => parseDate(c));
  const first = rows.findIndex(dated);
  if (first < 0) return [];
  // 最初の明細の直前の行（見出しかもしれない）と、日付のある行だけで列を推測する
  const use = [...rows.slice(Math.max(0, first - 1), first), ...rows.slice(first).filter(dated)];
  return toTransactions(use, guessMapping(use));
}
