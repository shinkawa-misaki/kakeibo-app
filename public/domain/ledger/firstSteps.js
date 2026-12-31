// 使い始めの人に見せる「はじめにやること」。家計簿の中身から、済んだかどうかを決める
//   tab は、その作業をする画面（押すとそのタブへ移る）
const filled = rows => (rows || []).some(r => Object.values(r.values || {}).some(v => Number(v)));

export const FIRST_STEPS = [
  { id: "tx", tab: "tx", icon: "🧾", name: "銀行やカードの明細を取り込む", how: "明細タブの「銀行・カードのCSVファイルを取り込む」から入れられます。", done: d => d.transactions.length > 0 },
  { id: "label", tab: "tx", icon: "🏷️", name: "明細にラベルを付ける", how: "食費・光熱費などのラベルを付けると、予算と比べられます。一度付けると、次からは自動で付きます。", done: d => d.transactions.some(t => t.label) },
  { id: "salary", tab: "salary", icon: "💴", name: "給与明細を入れる", how: "給与タブに手取りを入れると、収支の表へ反映できます。", done: d => d.salary.rows.length > 0 },
  { id: "overview", tab: "overview", icon: "🏠", name: "収支の表に今月の金額を入れる", how: "収入と支出の欄に金額を入れると、月の収支差が出ます。欄では 1200+300 のような計算もできます。", done: d => filled(d.overview.incomes) || filled(d.overview.expenses) },
];

// 各項目と済んだかどうか。すべて済んだら allDone
export function firstSteps(doc) {
  const steps = FIRST_STEPS.map(s => ({ ...s, ok: !!s.done(doc) }));
  return { steps, count: steps.filter(s => s.ok).length, allDone: steps.every(s => s.ok) };
}
