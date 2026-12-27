// 資産（現金・銀行口座・カードなど）と、資産の間の振替
//   資産: { id, name, balance: 基準日の終わりの残高, asOf: 基準日（空なら、入れた明細をすべて数える） }
//   明細: asset = どの資産の出入りか。transfer = 振替の相手の資産（出金なら振替先、入金なら振替元）
// 振替はお金の置き場所が変わるだけなので、支出・入金の集計には数えない
const num = v => typeof v === "number" ? v : 0;

export const isTransfer = t => !!t.transfer;
// 「どこから」「どこへ」を使えるか。振替には 2 つ要るので、資産が 2 件そろうまでは使わない
export const canRoute = assets => (assets || []).length >= 2;

// 資産ごとの残高。until（年月日）までの明細を数える。使っている資産が決まっていない明細は数えない
export function assetBalance(a, transactions, until) {
  let v = num(a.balance);
  for (const t of transactions) {
    if ((a.asOf && t.date <= a.asOf) || t.date > until) continue;
    const move = num(t.deposit) - num(t.amount);
    if (t.asset === a.id) v += move;
    else if (t.transfer === a.id) v -= move;
  }
  return v;
}

export const newAsset = (id, asOf) => ({ id, name: "新しい資産", asOf });
// 明細で使っている件数（使っている資産は消せない）
export const assetUses = (transactions, id) => transactions.filter(t => t.asset === id || t.transfer === id).length;

const DAY = 86400000, near = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) <= 3 * DAY; // 銀行の間の振込は、休みをはさむと着くのが遅れる
// p が、振替 t の相手側の明細か（資産 A から B への振替があるとき、B の明細に出てくる同じ額の入金）
export const isOtherLeg = (t, p) => !!t.transfer && (!p.transfer || p.transfer === t.asset) && t.transfer === p.asset && t.asset !== p.asset
  && num(t.amount) === num(p.deposit) && num(t.deposit) === num(p.amount) && near(t.date, p.date);
// 明細 t を other との振替にするとき、もう入っている相手側の明細（日付が近いもの）。無ければ null
export function findOtherLeg(transactions, t, other) {
  const gap = p => Math.abs(Date.parse(p.date) - Date.parse(t.date));
  return transactions.filter(p => p !== t && isOtherLeg({ ...t, transfer: other }, p)).sort((a, b) => gap(a) - gap(b))[0] || null;
}

// お金が出ていく明細か（入金のほうが多ければ、入ってくる明細）
export const isOutgoing = t => num(t.amount) >= num(t.deposit);
// どこからどこへ動いたか。支出は to が、収入は from が空になる
export const routeOf = t => isOutgoing(t) ? { from: t.asset || "", to: t.transfer || "" } : { from: t.transfer || "", to: t.asset || "" };
// 振替を、どこからどこへの組ごとに合計する（額の大きい順）
export function transferRoutes(list) {
  const m = new Map();
  for (const t of list.filter(isTransfer)) {
    const { from, to } = routeOf(t), k = JSON.stringify([from, to]), v = m.get(k) || { from, to, amount: 0, count: 0 };
    v.amount += Math.abs(num(t.amount) - num(t.deposit)); v.count++; m.set(k, v);
  }
  return [...m.values()].sort((a, b) => b.amount - a.amount);
}
