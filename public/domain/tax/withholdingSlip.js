// 給与所得の源泉徴収票（受給者交付用）を、PDF の文字と位置から読み取る
// 会社や給与ソフトで大きさ・位置が少し違うので、見出しの位置を探し、その見出しの欄の中にある数字を読む
import { nz } from "../shared/rounding.js";
import { kyuyoShotoku } from "./incomeTax.js";

const ZEN = /[^\x20-\x7e]/;
// 1 文字ずつに分ける。全角は半角の倍の幅とみなす
function chars(items) {
  const out = [];
  for (const { s, x, y, w } of items) {
    const list = [...s], wt = list.map(c => ZEN.test(c) ? 2 : 1), unit = w / wt.reduce((a, b) => a + b, 0);
    let at = x;
    list.forEach((c, i) => { const x1 = at + wt[i] * unit; for (const n of c.normalize("NFKC")) if (n.trim()) out.push({ c: n, x0: at, x1, y, cx: (at + x1) / 2 }); at = x1; });
  }
  return out;
}
// 同じ高さの文字を、左から並べた行にする
function lines(cs) {
  const out = [];
  for (const c of [...cs].sort((a, b) => a.y - b.y)) {
    const l = out.at(-1);
    if (l && c.y - l.y <= 1.5) l.cs.push(c); else out.push({ y: c.y, cs: [c] });
  }
  for (const l of out) { l.cs.sort((a, b) => a.x0 - b.x0); l.text = l.cs.map(c => c.c).join(""); }
  return out;
}
// 見出しを探す。[{ x0, x1, y, cx }]
function find(ls, word) {
  const out = [];
  for (const l of ls) for (let i = l.text.indexOf(word); i >= 0; i = l.text.indexOf(word, i + 1)) {
    const cs = l.cs.slice(i, i + word.length);
    out.push({ x0: cs[0].x0, x1: cs.at(-1).x1, y: l.y, cx: (cs[0].x0 + cs.at(-1).x1) / 2 });
  }
  return out;
}

const YES = /[○◯〇●◎✓✔レ*1有]/;

// gap: 1 つの金額とみなす字間（文字の幅の何倍まで）
function readForm(all, head, gap) {
  const { pay, income, ded, tax } = head, u = (tax.cx - pay.cx) / 235.7; // 国税庁の様式（A5）を 1 とした大きさ
  const L = pay.cx - 126 * u, R = tax.cx + 37 * u;
  const cs = all.filter(c => c.cx > L - 3 * u && c.cx < R + 3 * u && c.y > pay.y - 95 * u && c.y < pay.y + 510 * u), ls = lines(cs);
  const below = (word, y0, y1) => find(ls, word).find(p => p.y > y0 && p.y < y1);
  const inBox = (x0, x1, y0, y1, re) => cs.filter(c => c.cx > x0 && c.cx < x1 && c.y > y0 && c.y < y1 && re.test(c.c));
  // 欄の中の数字。上の段に内書きがあるときは、いちばん下の段。
  // 続いている数字は 1 つの塊として、真ん中がどの欄にあるかで決める（欄の境目の見当が少し外れても、桁を切り落とさない）
  const number = (x0, x1, y0, y1, join = gap) => {
    const rows = lines(inBox(L, R, y0, y1, /[\d,]/)).map(l => {
      const runs = [];
      for (const c of l.cs) {
        const r = runs.at(-1);
        if (r && c.x0 - r.x1 < join * Math.max(c.x1 - c.x0, r.w)) { r.s += c.c; r.x1 = c.x1; } else runs.push({ s: c.c, x0: c.x0, x1: c.x1, w: c.x1 - c.x0 });
      }
      return runs.filter(r => (r.x0 + r.x1) / 2 > x0 && (r.x0 + r.x1) / 2 < x1).map(r => r.s.replaceAll(",", "")).filter(Boolean);
    }).filter(r => r.length);
    const r = rows.at(-1);
    // 分けて書いた数字は、3 桁ごとか 1 桁ごとのときだけつなぐ
    if (!r || !(r.slice(1).every(x => x.length === 3) || r.every(x => x.length === 1)) || r.join("").length > 10) return null;
    return Number(r.join(""));
  };
  // 横に並んだ見出しの下の金額。欄の境目は、隣の見出しとの真ん中
  const amounts = (heads, y0, y1) => heads.map((h, i) => h && number(
    i ? (heads[i - 1].cx + h.cx) / 2 : L, i < heads.length - 1 ? (h.cx + heads[i + 1].cx) / 2 : R, y0, y1));
  const out = { warnings: [] };
  const first = pay.cx - (income.cx - pay.cx) / 2; // 種別との境目
  [out.salary, out.income, out.dedTotal, out.withheld] = [number(first, (pay.cx + income.cx) / 2, pay.y + 4 * u, pay.y + 27 * u),
    ...amounts([pay, income, ded, tax], pay.y + 4 * u, pay.y + 27 * u).slice(1)];

  const title = cs.filter(c => c.y < pay.y - 45 * u).sort((a, b) => a.y - b.y), heading = find(ls, "源泉徴収票")[0];
  const y = lines(title.map(c => heading && Math.abs(c.y - heading.y) < 6 * u ? { ...c, y: heading.y } : c)).map(l => l.text.match(/(令和|平成)(元|\d{1,2})年分/)).find(Boolean);
  out.year = y ? (y[1] === "令和" ? 2018 : 1988) + (y[2] === "元" ? 1 : Number(y[2])) : null;

  // 社会保険料・生命保険料・地震保険料・住宅ローン控除の行（特定親族特別控除は 2025年分から）
  const social = below("社会保険料等の金額", pay.y + 40 * u, pay.y + 130 * u);
  if (!social) return out;
  const at = w => below(w, social.y - 4 * u, social.y + 4 * u);
  const heads = [["special", at("特定親族特別控除の額")], ["social", social], ["lifeDed", at("生命保険料の控除額")], ["quake", at("地震保険料の控除額")], ["loan", at("住宅借入金等特別控除の額")]].filter(h => h[1]);
  amounts(heads.map(h => h[1]), social.y + 4 * u, social.y + 28 * u).forEach((v, i) => { out[heads[i][0]] = v; });
  // 特定親族特別控除の無い様式では、社会保険料の欄がいちばん左

  // 配偶者・扶養の行。人数の欄の右端には「人」「従人」と書いてある
  const top = pay.y + 40 * u, marks = [];
  for (const l of lines(cs.filter(c => c.y > top && c.y < social.y - 12 * u))) {
    const m = [...l.text.matchAll(/従人|人/g)].map(m => ({ kind: m[0], x1: l.cs[m.index + m[0].length - 1].x1, y: l.y }));
    if (m.filter(k => k.kind === "従人").length >= 3) { marks.push(...m); break; }
  }
  if (marks.length) {
    const y0 = marks[0].y - 2 * u, y1 = social.y - 7 * u, pairs = [];
    let left = Math.max(L, ...inBox(L, marks[0].x1 - 8 * u, y0, y0 + 5 * u, /円/).map(c => c.x1)), rest = [];
    marks.forEach((m, i) => {
      if (m.kind === "人") {
        const cell = [left, m.x1 + 1];
        if (marks[i + 1]?.kind === "従人") pairs.push(cell); else rest.push(cell);
      }
      left = m.x1 + 1;
    });
    const n = (cell, a = 0, b = 1) => cell ? number(cell[0] + (cell[1] - cell[0]) * a, cell[0] + (cell[1] - cell[0]) * b, y0, y1, 0.3) || 0 : 0; // 隣の欄の人数とつながらないように、すき間があれば別の数にする
    const old = pairs[1], live = n(old, 0, 0.45);
    Object.assign(out, { depSpecific: n(pairs[0]), depParent: live, depElderly: Math.max(0, n(old, 0.45) - live), depGeneral: n(pairs[2]) });
    if (rest.length >= 3 && n(rest[1]) + n(rest[2])) out.warnings.push("家族の障害者控除（人数は読み取れましたが、「その他の所得控除」に手で入れてください）");
    // 有・従有・老人の丸印、配偶者（特別）控除の額
    const has = below("従有", top, social.y), elder = find(ls, "老人").find(p => p.y > top && p.y < y0 && p.cx < pay.cx);
    const amount = has && number(has.x1 + 30 * u, (marks[0].x1 - 15 * u), y0, y1) || 0;
    const mark = x => inBox(x - 9 * u, x + 9 * u, (has?.y ?? y0) + 2 * u, y1, YES).length > 0;
    if (has) {
      const spouse = mark(has.cx - 18.5 * u) || amount > 0;
      out.spouse = !spouse ? "" : elder && mark(elder.cx) ? "老人" : "一般";
    }
  }
  // 生命保険料の内訳。見出しの右の枠に金額
  const y2 = social.y + 60 * u, y3 = social.y + 100 * u, parts = [["lifeGeneral", "新生命保険料"], ["oldLife", "旧生命保険料"], ["lifeKaigo", "介護医療"], ["lifePension", "新個人年金"], ["oldPension", "旧個人年金"]].map(([k, w]) => [k, below(w, y2, y3)]);
  parts.forEach(([k, p], i) => { if (p) out[k] = number(p.x1, parts[i + 1]?.[1]?.x0 ?? R, p.y - 9 * u, p.y + 13 * u); });
  const sp = below("合計所得", y3, y3 + 80 * u), kokumin = below("国民年金保険", y3, y3 + 80 * u);
  if (sp) out.spouseIncome = number(sp.x1, kokumin?.x0 ?? sp.x1 + 45 * u, sp.y - 16 * u, sp.y + 14 * u);

  // いちばん下の、本人についての丸印（縦書きの見出しの下）
  const self = below("本人が障害者", pay.y + 330 * u, pay.y + 460 * u);
  if (self) {
    const col = (c, x0, x1) => cs.filter(k => k.c === c && k.y > self.y - 3 * u && k.y < self.y + 14 * u && k.cx > x0 && k.cx < x1).sort((a, b) => a.cx - b.cx)[0]?.cx;
    const under = x => x !== undefined && inBox(x - 7 * u, x + 7 * u, self.y + 31 * u, self.y + 50 * u, YES).length > 0;
    out.disability = under(col("特", self.x0 - 9 * u, self.cx)) ? "特別" : under(col("そ", self.cx - 3 * u, self.x1 + 9 * u)) ? "一般" : "";
    out.single = under(col("寡", self.x1, R)) ? "寡婦" : under(col("ひ", self.x1, R)) ? "ひとり親" : "";
    out.student = under(col("勤", self.x1, R)) ? "該当" : "";
  }
  // 検算: 給与所得控除後の金額は、支払金額から決まる（所得金額調整控除で 25万円まで少なくなる）
  if (out.salary && out.income && out.year) {
    const d = kyuyoShotoku(out.salary, out.year, false) - out.income;
    if (d < -1000 || d > 251000) out.warnings.unshift("支払金額と「給与所得控除後の金額」が合いません。読み違えているかもしれないので、金額を源泉徴収票と見比べてください");
  }
  if (out.loan) out.warnings.push("住宅ローン控除（このアプリの税額計算には入りません）");
  if (out.oldLife || out.oldPension) out.warnings.push("旧制度の生命保険料・個人年金保険料（このアプリは新制度だけを計算します）");
  return out;
}

// 枠と見出しが画像で、値だけが文字の票（給与ソフトの一部）のために、国税庁の様式（2025年分から・A5 の幅 420）の見出しの位置を持っておく。[見出し, x, y, 幅]
const LABELS = [["令和", 108.7, 17.8, 24.7], ["年分", 149.9, 17.8, 24.6], ["源泉徴収票", 261.1, 17.8, 68.4],
  ["支払金額", 119.8, 97.7, 48.8], ["給与所得控除後の", 192.8, 95, 50.9], ["所得控除の額の合計額", 272.9, 97.7, 60.7], ["源泉徴収税額", 357.1, 97.7, 45.8],
  ["老人", 60.1, 145.2, 11.3], ["従有", 42.6, 156.7, 9.8], ["円", 132.4, 155, 4.9],
  ...[154.2, 209.9, 248.2, 286.4, 328.2, 366.5, 387.3, 411.7].map(x => ["人", x, 155, 4.9]), ...[164.5, 220.2, 258.5, 296.8].map(x => ["従人", x, 155, 9.8]),
  ["特定親族特別控除の額", 33.5, 184.6, 56.2], ["社会保険料等の金額", 120.6, 184.6, 50.5], ["生命保険料の控除額", 201.6, 184.6, 50.5], ["地震保険料の控除額", 278.1, 184.6, 50.5], ["住宅借入金等特別控除の額", 346.3, 184.6, 67.5],
  ["新生命保険料", 52.4, 267.6, 29.5], ["旧生命保険料", 122.2, 267.6, 29.5], ["介護医療", 200.4, 267.6, 19.7], ["新個人年金", 277.1, 267.6, 24.6], ["旧個人年金", 350.2, 267.6, 24.6],
  ["国民年金保険", 274.6, 319.7, 29.5], ["合計所得", 206.4, 333.4, 19.7],
  ["本人が障害者", 117.2, 483, 29.3], ["寡", 156.1, 483, 4.9], ["ひ", 173.6, 483, 4.9], ["勤", 191, 483, 4.9], ["特", 119.8, 492.5, 4.9], ["そ", 138.2, 492.5, 4.5]];
// 画像の見出しは見えないので、位置の合う当てはめ方を試し、検算が合ったものだけを使う（欄を取り違えて読まないように）
//   検算: 給与所得控除後の金額が支払金額から決まる額と合い、所得控除の合計が社会保険料・生命保険料などの合計より少なくない
function readOnImage(items) {
  const size = (items.width || 420) / 420;
  for (const dx of [-5.5, 0]) {
    const labels = LABELS.map(([s, x, y, w]) => ({ s, x: (x + dx) * size, y: y * size, w: w * size }));
    const f = readLabeled([...items, ...labels], 0.8)[0];
    if (!f?.salary || !f.income || f.dedTotal === null || f.withheld === null || !f.social || !(f.year >= 2025)) continue;
    const d = kyuyoShotoku(f.salary, f.year, false) - f.income, parts = f.social + (f.lifeDed || 0) + (f.quake || 0) + (f.special || 0);
    if (d >= -1000 && d <= 251000 && f.dedTotal >= parts) return f;
  }
  return null;
}

// 1 ページにある票を読む。同じ紙に 2 枚分あるときは、それぞれ
function readLabeled(items, gap = 1.4) {
  const all = chars(items), ls = lines(all), W = ["支払金額", "所得控除の額の合計額", "源泉徴収税額"].map(w => find(ls, w)), inc = find(ls, "給与所得控除後の"), found = [];
  for (const pay of W[0]) {
    const right = (list, from, dy) => list.filter(p => Math.abs(p.y - pay.y) < dy && p.x0 > from.x1).sort((a, b) => a.x0 - b.x0)[0];
    const ded = right(W[1], pay, 6), tax = ded && right(W[2], ded, 6), income = right(inc, pay, 12);
    if (tax && income && income.cx < ded.cx) found.push(readForm(all, { pay, income, ded, tax }, gap));
  }
  return found;
}

// pages: readPdf の返り値。読めなければ理由つきの Error
export function readSlip(pages) {
  if (!pages.some(p => p.length)) throw new Error("この PDF には文字が入っていません（紙をスキャンした画像など）。会社や給与ソフトから受け取った、文字の入った PDF を選んでください");
  let found = pages.flatMap(p => readLabeled(p));
  if (!found.length) found = pages.map(readOnImage).filter(Boolean);
  const score = f => ["year", "salary", "withheld", "social"].filter(k => f[k] !== null && f[k] !== undefined).length;
  const best = found.sort((a, b) => score(b) - score(a))[0];
  if (!best) throw new Error("給与所得の源泉徴収票の形が見つかりませんでした（退職所得・公的年金の源泉徴収票や、確定申告書は読めません。枠や見出しが画像の票は、様式の位置が合わないと読めないことがあります）");
  if (best.salary === null) throw new Error("支払金額を読めませんでした（金額が画像になっているか、様式が違う PDF です）");
  return best;
}

// 読み取った値を、税金タブのその年の入力（data-path の最後の名前）に直す
export function slipToInputs(slip, current = {}) {
  const out = {}, put = (k, v) => { if (v !== null && v !== undefined) out[k] = v; };
  for (const k of ["salary", "social", "withheld", "lifeGeneral", "lifeKaigo", "lifePension", "quake", "spouse", "disability", "student"]) put(k, slip[k]);
  if (slip.spouse) put("spouseIncome", slip.spouseIncome);
  for (const k of ["depGeneral", "depSpecific", "depElderly", "depParent"]) if (slip[k] !== undefined) out[k] = slip[k] ? String(Math.min(5, slip[k])) : "";
  // 母か父かは源泉徴収票に無い。前に選んであればそのまま
  put("single", slip.single !== "ひとり親" ? slip.single : /^ひとり親/.test(current.single || "") ? current.single : "ひとり親（母）");
  if (slip.special) put("relative", slip.special);
  return out;
}
export const sameInput = (a, b) => (typeof b === "string" ? (a ?? "") === b : (nz(a) ?? 0) === b);
