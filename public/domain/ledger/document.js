// 家計簿の文書（data.json と同じ形）の全体にかかわるルール
import { equal } from "../shared/equal.js";
import { standardResidentSetting } from "../tax/municipalities.js";
import { alignDefaultGroups } from "./cashflow.js";
import { ALREADY_COUNTED } from "./transaction.js";

const LISTS = [["labels"], ["transactions"], ["overview", "incomes"], ["overview", "expenses"], ["budget", "items"],
  ["fixed", "months"], ["fixed", "items"], ["salary", "rows"], ["tax", "resident"]];
const OBJECTS = [["salary", "settings"], ["tax", "years"], ["ref"], ["fixed", "refunds"], ["fixed", "halfAdjust"]];
const at = (o, path) => path.reduce((v, k) => v?.[k], o);

// 家計簿のデータとして開ける形か
export const isLedger = d => LISTS.every(p => Array.isArray(at(d, p)))
  && OBJECTS.every(p => { const v = at(d, p); return v && typeof v === "object" && !Array.isArray(v); });

// 開ける形でも、画面が前提にしている中身の足りない家計簿（手で直した data.json など）を補う。補ったら true
//   収支の行の金額の欄（values）が無ければ空にする。
//   住民税の自治体設定が 1 行も無ければ、標準の税率の行を足す。2023 年度までは均等割の内訳が違う（復興特別税）ので、その年度までの行と、
//   2024 年度から今の年度の標準の行の 2 つ。自治体を選んでいない行なので、年 1 回の自動更新の対象ではない（税金タブで自治体を選ぶと入れ替わる）
export function repairLedger(d, year) {
  let changed = false;
  for (const r of [...d.overview.incomes, ...d.overview.expenses]) if (!r.values || typeof r.values !== "object") { r.values = {}; changed = true; }
  // 収支タブの分類はラベルから選ぶので、前の雛形の分類をラベルにそろえる。1 回だけ（あとで前の分類に戻した行は、そのままにする）
  if (Array.isArray(d.labels) && !d.migrations?.includes("groups")) { alignDefaultGroups(d, ALREADY_COUNTED); (d.migrations ||= []).push("groups"); changed = true; }
  if (!d.tax.resident.length) { d.tax.resident.push({ from: 2000, ...standardResidentSetting(2023) }, { from: 2024, ...standardResidentSetting(Math.max(year, 2024)) }); changed = true; }
  return changed;
}

// 雛形（blank.json）から、今日始める空の家計簿を作る
export function newLedger(blank, now) {
  const doc = structuredClone(blank), y = now.getFullYear();
  doc.overview.year = y;
  doc.fixed.months = [`${y}-${String(now.getMonth() + 1).padStart(2, "0")}`];
  doc.tax.years = {[y]: {}};
  return doc;
}

// 初期設定の画面を最初に出すか。setup は空の家計簿だけに付いていて、設定を終えると消える。もう使い始めていれば出さない
export const needsSetup = d => !!d.setup && !d.transactions.length && !d.salary.rows.length;

// 同じ家計簿か。収支タブで見ている年は数えない（年を切り替えただけで、バックアップを増やさない）
const shared = d => ({...d, overview: {...d.overview, year: 0}});
export const sameLedger = (a, b) => equal(shared(a), shared(b));
