// 資産（現金・銀行口座・カードなど）と、資産の間の振替
//   資産: { id, name, kind: 種類（KINDS。無ければ名前から推測）, balance: 基準日の終わりの残高, asOf: 基準日（空なら、入れた明細をすべて数える） }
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
// 使っている数: 明細の件数と、収支の項目の数（使っている資産は消せない）
export const assetUses = (doc, id) => ({ tx: doc.transactions.filter(t => t.asset === id || t.transfer === id).length,
  rows: [...doc.overview.incomes, ...doc.overview.expenses].filter(r => rowAsset(r, doc.assets || []) === id).length });

// 資産の種類。現金と銀行口座は、1 件ずつ必ず要る
export const KINDS = { cash: "現金", bank: "銀行口座", card: "クレジットカード", emoney: "電子マネー", saving: "貯金・投資", other: "その他" };
export const REQUIRED_KINDS = ["cash", "bank"];
const GUESS = [["card", /カード|クレジット/], ["cash", /現金|財布/], ["emoney", /電子マネー|Suica|PASMO|PayPay(?!銀行)|スイカ|パスモ/i], ["saving", /貯金|投資|証券|NISA|iDeCo/i], ["bank", /銀行|口座|バンク|信用金庫|信金|信用組合|労働金庫|ろうきん|農協/]];
export const guessKind = name => GUESS.find(([, re]) => re.test(name || ""))?.[0] || "other";
export const kindOf = a => KINDS[a.kind] ? a.kind : guessKind(a.name);
// 種類をまだ書いていない資産で、名前から種類が決まったもの（「その他」以外）はその種類。書いておけば、名前を変えても種類が変わらない
export const settledKind = a => !KINDS[a.kind] && guessKind(a.name) !== "other" ? guessKind(a.name) : "";
const named = a => !!(a.name || "").trim(); // 名前の無い資産は、登録したうちに数えない
// 足りない種類
export const missingKinds = assets => REQUIRED_KINDS.filter(k => !(assets || []).some(a => kindOf(a) === k && named(a)));
// その種類の最後の 1 件で、消したり種類を変えたりできない資産か（ほかに同じ種類の、名前のある資産が無い）
// 種類を変えられない資産: 一番上の現金と、一番上の銀行口座（どちらも必ず要るので、種類は固定にする）
export const fixedKind = (assets, a) => REQUIRED_KINDS.includes(kindOf(a)) && assets.find(x => kindOf(x) === kindOf(a)) === a;
export const isLastRequired = (assets, a) => REQUIRED_KINDS.includes(kindOf(a)) && !assets.some(x => x !== a && kindOf(x) === kindOf(a) && named(x));

// 収支の項目（収入の入る先・支出の支払い元）の資産。前に文字で入れた口座は、同じ名前の資産があればそれとみなす
export const rowAsset = (r, assets) => r.asset || assets.find(a => r.account && a.name === r.account)?.id || "";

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
