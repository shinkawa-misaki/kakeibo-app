// 明細（銀行・カードの入出金 1 件）
import { ymOf } from "../shared/calendar.js";
import { isTransfer, isOtherLeg } from "./assets.js";

export const UNLABELED = "未分類";
export const ALREADY_COUNTED = "振替"; // 収支タブに入れてある支払い（変動費の集計から外す）。資産から資産への ⇄ 振替とは別
const OLD_ALREADY_COUNTED = "計上済"; // 前の名前
// 前の名前「計上済」を「振替」にそろえる（明細・ラベルの一覧・予算の項目）。変えたら true
export function renameAlreadyCounted(doc) {
  let changed = false;
  for (const t of doc.transactions) if (t.label === OLD_ALREADY_COUNTED) { t.label = ALREADY_COUNTED; changed = true; }
  const ls = doc.labels, at = ls.indexOf(OLD_ALREADY_COUNTED);
  if (at >= 0) { if (ls.includes(ALREADY_COUNTED)) ls.splice(at, 1); else ls[at] = ALREADY_COUNTED; changed = true; }
  for (const it of doc.budget?.items || []) {
    if (!it.labels?.includes(OLD_ALREADY_COUNTED)) continue;
    it.labels = [...new Set(it.labels.map(l => l === OLD_ALREADY_COUNTED ? ALREADY_COUNTED : l))]; changed = true;
  }
  return changed;
}
// 明細に付けられるラベル: ラベルの一覧だけ。「振替」は集計に使う決まったラベルなので、一覧に無くても選べる
export const labelChoices = labels => labels.includes(ALREADY_COUNTED) ? labels : [...labels, ALREADY_COUNTED];

// 内容の表記ゆれをそろえる（全角・半角、先頭の「V123456」、空白の連続、大文字小文字）
export const normalizeDescription = s => String(s || "").normalize("NFKC").replace(/^V\d{6}\s*/, "").replace(/\s+/g, " ").trim().toUpperCase();

// カード払いの明細の先頭にある「V123456」の番号（同じ買い物なら、カードの明細でも銀行の明細でも同じ番号）
export const cardRef = s => (String(s || "").normalize("NFKC").match(/^V(\d{6})/) || [])[1] || "";

// 支払い方法などを表すだけの語（前後にあってもラベルの推測には使わない）
const NOISE = new Set(["ID", "NFC", "NF", "AP", "QP", "PENDING", "HELP", "UBER.COM"]);

// ラベルの推測に使う内容のキー: 表記ゆれに加えて、記号（. / * ( ) ● など）、毎回変わる 4 桁以上の数字、
// 末尾の支払い方法（／ｉＤ、／ＮＦＣ など）を消す。カードの明細（AMAZON CO JP）と銀行の明細（ＡＭＡＺＯＮ．ＣＯ．ＪＰ）が同じキーになる
// 同じ内容を何度も比べるので、作ったキーを覚えておく（明細がすべて違う内容でも足りるよう、上限は 5 万件）
const keyCache = new Map(), KEY_CACHE_MAX = 50000;
export const labelKey = s => {
  const src = String(s || "");
  let k = keyCache.get(src);
  if (k === undefined) { k = makeLabelKey(src); if (keyCache.size >= KEY_CACHE_MAX) keyCache.clear(); keyCache.set(src, k); }
  return k;
};
const makeLabelKey = s => {
  const w = normalizeDescription(s).replace(/\d{4,}/g, " ").replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(" ").filter(Boolean);
  while (w.length > 1 && NOISE.has(w.at(-1))) w.pop();
  while (w.length > 1 && NOISE.has(w[0])) w.shift();
  return w.join(" ");
};

// 出金か入金か（同じ相手でも向きが違えばラベルも違うことが多い）
const direction = t => Number(t.deposit || 0) > 0 && !Number(t.amount || 0) ? "in" : "out";

// 先頭から同じ文字が、短いほうの 6 割以上（4 文字以上）続けば似た内容とみなす
const similar = (a, b) => {
  const n = Math.min(a.length, b.length); if (n < 4) return false;
  let i = 0; while (i < n && a[i] === b[i]) i++;
  return i >= 4 && i >= n * 0.6;
};

// 過去の明細からラベルを推測する
//   0. カードの番号と金額が同じ明細 → 1. 内容のキーが同じ明細 → 2. 先頭がよく似た内容の明細、の順に探し、一番多いラベル（同数なら新しい日付のもの）
//   出金・入金の向きが同じ明細を優先し、無ければ向きを問わない
// 第 2 引数は内容の文字列か、{ description, amount, deposit } の明細
// labels を渡すと、そのラベルを付けた明細だけを材料にする（一覧から消したラベルを推測で出さない）
// 1 件だけの推測（内容の欄に打つたびなど）は、索引を作らずに 1 回なめる
export function guessLabel(transactions, p, labels) {
  if (!labelKey(typeof p === "string" ? p : p?.description)) return "";
  const all = usable(transactions, labels).map(t => ({ t, key: labelKey(t.description) }));
  return guessFrom({
    byRef: ref => all.filter(m => cardRef(m.t.description) === ref),
    byKey: key => all.filter(m => m.key === key),
    byHead: head => all.filter(m => m.key.slice(0, 4) === head),
  }, p);
}
// 同じ明細の一覧から何度も推測するとき（取り込む明細のすべて・自動の振り分け）は、索引を 1 回だけ作るこちらを使う
//   索引は作ったときの明細の内容で引くので、明細やラベルを変えたら作り直す
export function labelGuesser(transactions, labels) {
  const byKey = new Map(), byHead = new Map(), byRef = new Map();
  const add = (map, k, m) => { const l = map.get(k); if (l) l.push(m); else map.set(k, [m]); };
  for (const t of usable(transactions, labels)) {
    const m = { t, key: labelKey(t.description) }, ref = cardRef(t.description);
    add(byKey, m.key, m); if (m.key.length >= 4) add(byHead, m.key.slice(0, 4), m); if (ref) add(byRef, ref, m);
  }
  // byHead: similar は先頭 4 文字が同じでないと似ていないので、先頭 4 文字が同じ明細だけを探せばよい
  const material = { byRef: r => byRef.get(r) || [], byKey: k => byKey.get(k) || [], byHead: h => byHead.get(h) || [] };
  return p => guessFrom(material, p);
}
// 推測の材料にする明細: ラベルがあり、振替でなく、labels を渡したならそのラベルのもの
const usable = (transactions, labels) => transactions.filter(t => t.label && !isTransfer(t) && (!labels || labels.includes(t.label)));

function guessFrom(material, p) {
  const q = typeof p === "string" ? { description: p } : p;
  const key = labelKey(q.description); if (!key) return "";
  const others = list => list.filter(m => m.t !== p);
  const dir = typeof p === "string" ? null : direction(q);
  // 0. 同じカードの番号・同じ金額の明細（カードの明細と銀行の明細の両方にある買い物）
  const ref = cardRef(q.description);
  if (ref && typeof p !== "string") {
    const same = others(material.byRef(ref)).find(({ t }) => Number(t.amount || 0) === Number(q.amount || 0) && Number(t.deposit || 0) === Number(q.deposit || 0));
    if (same) return same.t.label;
  }
  const vote = list => {
    const c = {};
    for (const t of list) { const v = c[t.label] || (c[t.label] = { n: 0, last: "" }); v.n++; if (String(t.date) > v.last) v.last = String(t.date); }
    return Object.entries(c).sort((a, b) => b[1].n - a[1].n || (a[1].last < b[1].last ? 1 : -1))[0]?.[0] || "";
  };
  const exact = () => others(material.byKey(key)), alike = () => others(material.byHead(key.slice(0, 4))).filter(m => similar(m.key, key));
  for (const find of [exact, alike]) {
    const hit = find().map(m => m.t); if (!hit.length) continue;
    const same = dir ? hit.filter(t => direction(t) === dir) : hit;
    return vote(same.length ? same : hit);
  }
  return "";
}

// 明細にラベルを付け、内容のキーと出金・入金の向きが同じでラベルの無い明細にも同じラベルを付ける
// 付けた明細（自分を除く）の数を返す。すでにラベルのある明細は変えない
export function applyLabel(transactions, target, label) {
  target.label = label;
  if (!label) return 0;
  const key = labelKey(target.description), dir = direction(target);
  if (!key) return 0;
  let n = 0;
  for (const t of transactions) if (t !== target && !t.label && !isTransfer(t) && labelKey(t.description) === key && direction(t) === dir) { t.label = label; n++; }
  return n;
}

// 同じ明細か: 日付・出金・入金が同じで、内容も同じもの
//   カードの番号（V123456）が両方にあれば、内容ではなく番号で比べる（銀行の明細はカードの明細と書き方が違う。
//   同じ日に同じ店・同じ金額の別の買い物は番号が違う）。番号が同じか「折半」のメモがあれば、半分の金額でも同じとみなす
export function sameTransaction(t, p) {
  if (t.date !== p.date || Number(t.deposit || 0) !== Number(p.deposit || 0)) return false;
  const ta = Number(t.amount || 0), pa = Number(p.amount || 0);
  const half = ta * 2 === pa || pa * 2 === ta;
  const rt = cardRef(t.description), rp = cardRef(p.description);
  if (rt && rp) return rt === rp && (ta === pa || half);
  if (t.asset && p.asset && t.asset !== p.asset) return false; // 別の口座の明細
  const halved = x => /折半/.test(x.memo || "");
  if (!(ta === pa || (half && (halved(t) || halved(p))))) return false;
  return normalizeDescription(t.description) === normalizeDescription(p.description);
}

// 同じ明細がもうあるか。振替は 1 件で両方の資産を動かすので、相手側の明細も「もうある」とみなす
export function isDuplicate(transactions, p) { return transactions.some(t => sameTransaction(t, p) || isOtherLeg(t, p)); }

// まとめて取り込む明細 list のうち、もう入っているものの集まり（Set）
//   振替 1 件に対する相手側の明細は 1 件だけ。同じ額のほかの入金・出金まで、もうあるとみなさない
//   日付の近いものから組にし、あぶれた明細は、先に組んだ振替を別の明細へ譲ってもらえないか試す（同じ額の振替が続くときに、片方の相手側が残らないように）
export function importDuplicates(transactions, list) {
  const out = new Set(list.filter(p => transactions.some(t => sameTransaction(t, p)))), owner = new Map();
  const transfers = transactions.filter(isTransfer), gap = (t, p) => Math.abs(Date.parse(t.date) - Date.parse(p.date));
  const near = new Map(list.filter(p => !out.has(p)).map(p => [p, transfers.filter(t => isOtherLeg(t, p)).sort((a, b) => gap(a, p) - gap(b, p))]));
  const pair = (p, seen) => near.get(p).some(t => {
    if (seen.has(t)) return false;
    seen.add(t);
    if (owner.has(t) && !pair(owner.get(t), seen)) return false;
    owner.set(t, p); return true;
  });
  [...near.keys()].filter(p => near.get(p).length).sort((a, b) => gap(near.get(a)[0], a) - gap(near.get(b)[0], b)).forEach(p => pair(p, new Set()));
  owner.forEach(p => out.add(p));
  return out;
}

// 取り込み済みの明細のうち、二重に入っている組（前に入れたほうを残す）。[{ keep, drop }] を返す
//   同じ明細は日付も同じなので、日付ごとに前の明細を覚えておき、その中だけを比べる
export function findDuplicates(transactions) {
  const out = [], used = new Set(), byDate = new Map();
  for (const p of transactions) {
    if (used.has(p)) continue;
    const before = byDate.get(p.date) || [];
    const keep = before.find(t => !used.has(t) && t !== p && sameTransaction(t, p));
    if (keep) { out.push({ keep, drop: p }); used.add(p); }
    before.push(p); byDate.set(p.date, before);
  }
  return out;
}

// ラベルの無い明細に、過去の明細からラベルを推測して付ける。付けた件数を返す
//   推測はすべて今あるラベルだけから行う（推測で付けたラベルを、次の推測の材料にして連鎖させない）
export function autoLabel(transactions, labels) {
  const guess = labelGuesser(transactions, labels);
  const guesses = transactions.filter(t => !t.label && !isTransfer(t)).map(t => [t, guess(t)]).filter(([, g]) => g);
  for (const [t, g] of guesses) t.label = g;
  return guesses.length;
}


// 取り込む明細のうち、同じ日で 1 つ前の行か、間に 1 件はさんだ 2 つ前の行とまったく同じもの
// （日付・出金・入金・内容。ラベルと残高は見ない）を重複として除く
// 例: A, A → 2 つ目の A を除く / A, B, A → 3 つ目の A を除く。3 件以上離れた行は別の取引とみなして残す
export function dropAdjacentDuplicates(list) {
  const same = (a, b) => a.date === b.date && Number(a.amount || 0) === Number(b.amount || 0) && Number(a.deposit || 0) === Number(b.deposit || 0)
    && normalizeDescription(a.description) === normalizeDescription(b.description);
  const kept = [], dropped = [];
  list.forEach((p, i) => ((i >= 1 && same(list[i - 1], p)) || (i >= 2 && same(list[i - 2], p)) ? dropped : kept).push(p));
  return { kept, dropped };
}

// ラベルごとの出金の合計（振替は支出ではないので数えない）
export function labelTotals(list) {
  const m = {};
  for (const t of list) { if (isTransfer(t)) continue; const l = t.label || UNLABELED; m[l] = (m[l] || 0) + (Number(t.amount) || 0); }
  return m;
}

// 明細のある月（新しい順）
export const transactionMonths = transactions => [...new Set(transactions.map(t => ymOf(t.date)))].sort().reverse();

export function newTransaction(id, { date, amount = 0, deposit = 0, description = "", balance = null, label = "", memo = "", formulas, asset, transfer }) {
  return { id, date, amount, deposit, description, balance, memo, label, ...(formulas ? { formulas } : {}), ...(asset ? { asset } : {}), ...(asset && transfer ? { transfer } : {}) };
}
