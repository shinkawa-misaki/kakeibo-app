// 基本的な所得控除（障害者・保険・基礎控除のほか）: 配偶者控除・配偶者特別控除・扶養控除・寡婦／ひとり親控除・
// 勤労学生控除・医療費控除・小規模企業共済等掛金控除（iDeCo など）
// 所得税は「年分」（その年の所得）、住民税は「年度」（前年の所得に翌年度かかる）で金額や要件が変わる。
// 令和7年度改正（扶養などの所得要件 48万→58万、所得税は 2025年分・住民税は 2026年度〜）と
// 令和8年度改正（58万→62万、所得税は 2026年分・住民税は 2027年度〜、ひとり親控除の引き上げ）を反映。
// 出典: 国税庁タックスアンサー No.1191・1195・1180・1170・1171・1175・1120・1135、財務省 令和8年度税制改正の大綱、各市の住民税の案内

export const SPOUSE_KINDS = ["", "一般", "老人"];               // 老人 = その年 12/31 に 70歳以上
export const SINGLE_KINDS = ["", "寡婦", "ひとり親（母）", "ひとり親（父）"];
export const STUDENT_KINDS = ["", "該当"];

// 年（所得税は年分、住民税は年度）ごとに変わる値: [[その年から, 値], ...]
const at = (list, y) => { let v = list[0][1]; for (const [from, x] of list) if (y >= from) v = x; return v; };
// 配偶者特別控除の表: [配偶者の合計所得の上限（以下）, 本人 900万以下, 950万以下, 1000万以下]。下限は扶養の所得要件（超）
const SPECIAL_IT = [[950000, 380000, 260000, 130000], [1000000, 360000, 240000, 120000], [1050000, 310000, 210000, 110000],
  [1100000, 260000, 180000, 90000], [1150000, 210000, 140000, 70000], [1200000, 160000, 110000, 60000],
  [1250000, 110000, 80000, 40000], [1300000, 60000, 40000, 20000], [1330000, 30000, 20000, 10000]];
const SPECIAL_RT = [[950000, 330000, 220000, 110000], ...SPECIAL_IT.slice(1).map((r, i) => i === 0 ? [1000000, 330000, 220000, 110000] : r)];
// 組み込みの値。limit は扶養親族・同一生計配偶者の所得要件、studentMax は勤労学生の所得要件
const BUILT_IN = {
  it: { limit: [[2020, 480000], [2025, 580000], [2026, 620000]], studentMax: [[2020, 750000], [2025, 850000], [2026, 890000]],
        singleParent: [[2020, 350000], [2027, 380000]], widow: [[2020, 270000]], student: [[2020, 270000]],
        spouse: [[2020, { general: [380000, 260000, 130000], elderly: [480000, 320000, 160000] }]],
        dep: [[2020, { general: 380000, specific: 630000, elderly: 480000, parent: 580000 }]],
        special: [[2020, SPECIAL_IT]] },
  rt: { limit: [[2021, 480000], [2026, 580000], [2027, 620000]], studentMax: [[2021, 750000], [2026, 850000], [2027, 890000]],
        singleParent: [[2021, 300000], [2028, 330000]], widow: [[2021, 260000]], student: [[2021, 260000]],
        spouse: [[2021, { general: [330000, 220000, 110000], elderly: [380000, 260000, 130000] }]],
        dep: [[2021, { general: 330000, specific: 450000, elderly: 380000, parent: 450000 }]],
        special: [[2021, SPECIAL_RT]] },
};
let S = BUILT_IN;

// 国税庁から取った値（server.py の deduction_rates.json の items）を、所得税のその年分から差し替える。
// 住民税は所得要件（扶養・勤労学生）だけを翌年度から同じ値にする。null なら組み込みの値に戻す
export function setFetchedRates(items) {
  const put = (list, from, v) => [...list.filter(e => e[0] !== from), [from, v]].sort((a, b) => a[0] - b[0]);
  const it = { ...BUILT_IN.it }, rt = { ...BUILT_IN.rt };
  const year = v => Number.isInteger(v?.from) && v.from >= 2000 && v.from <= 2100;
  // past は、値が変わる前に取ったもの。古い方から順に入れる
  for (const [k, v] of Object.entries(items || {}).flatMap(([k, v]) => [...(v?.past || []), v].map(x => [k, x]))) {
    if (!year(v)) continue;
    if (k === "limit" || k === "studentMax" || k === "singleParent" || k === "widow" || k === "student") {
      if (!(v.value > 0)) continue;
      it[k] = put(it[k], v.from, v.value);
      if (k === "limit" || k === "studentMax") rt[k] = put(rt[k], v.from + 1, v.value);
    } else if (k === "spouse" && v.general?.length === 3 && v.elderly?.length === 3) it.spouse = put(it.spouse, v.from, { general: v.general, elderly: v.elderly });
    else if (k === "dep" && ["general", "specific", "elderly", "parent"].every(x => v[x] > 0)) it.dep = put(it.dep, v.from, v);
    else if (k === "special" && v.rows?.length === 9 && v.rows.every(r => r.length === 4)) it.special = put(it.special, v.from, v.rows);
  }
  S = { it, rt };
}

// 住民税の調整控除の「人的控除額の差」（基礎控除・障害者の差はほかで足す）
const DIFF = { spouse: { 一般: [50000, 40000, 20000], 老人: [100000, 60000, 30000] },
               dep: { general: 50000, specific: 180000, elderly: 100000, parent: 130000 },
               寡婦: 10000, "ひとり親（母）": 50000, "ひとり親（父）": 10000, student: 10000 };

const n = v => Math.max(0, Number(v) || 0);
const cnt = v => Math.max(0, Math.floor(Number(v) || 0));

// 本人の合計所得の区分（900万以下 / 950万以下 / 1000万以下）。1000万超は配偶者の控除なし（-1）
const tier = total => total <= 9000000 ? 0 : total <= 9500000 ? 1 : total <= 10000000 ? 2 : -1;

function spouseDed(kind, s, total, t, year) {
  const i = tier(total);
  if (!kind || i < 0) return 0;
  if (s <= at(S[t].limit, year)) return at(S[t].spouse, year)[kind === "老人" ? "elderly" : "general"][i];
  const row = at(S[t].special, year).find(r => s <= r[0]);
  return row ? row[i + 1] : 0;
}

// 1 年分。y は所得の年（所得税は y 年分、住民税は y+1 年度）。gIT・gRT は合計所得（給与所得）
export function personalDeductions(y, inp, gIT, gRT) {
  const fy = y + 1, kind = inp.spouse || "", s = n(inp.spouseIncome);
  const dep = { general: cnt(inp.depGeneral), specific: cnt(inp.depSpecific), elderly: cnt(inp.depElderly), parent: cnt(inp.depParent) };
  const single = inp.single || "", student = inp.student === "該当";
  const one = (t, year, total) => {
    const r = {};
    r.spouse = spouseDed(kind, s, total, t, year);
    r.dep = Object.keys(dep).reduce((a, k) => a + dep[k] * at(S[t].dep, year)[k], 0);
    const singleOk = total <= 5000000;
    r.single = !singleOk || !single ? 0 : single === "寡婦" ? at(S[t].widow, year) : at(S[t].singleParent, year);
    r.student = student && total <= at(S[t].studentMax, year) ? at(S[t].student, year) : 0;
    r.medical = Math.min(2000000, Math.max(0, n(inp.medical) - Math.min(100000, Math.floor(total * 0.05))));
    r.ideco = n(inp.ideco);
    // 特定親族特別控除（19〜22歳の親族、2025年分から）。入れるのは所得税の額（源泉徴収票の額）。
    // 住民税は親族の所得 95万以下まで 45万で、それより上は所得税と同じ額なので、所得税の額を 45万で抑えれば住民税の額になる
    r.relative = t === "it" ? n(inp.relative) : Math.min(450000, n(inp.relative));
    r.total = r.spouse + r.dep + r.single + r.student + r.medical + r.ideco + r.relative;
    return r;
  };
  const it = one("it", y, gIT), rt = one("rt", fy, gRT);
  // 調整控除の人的控除差（住民税の年度で判定）。2025年度までの配偶者特別控除（配偶者の所得 48万超 55万未満）は差がある
  let diff = 0;
  const i = tier(gRT);
  if (kind && i >= 0) {
    if (s <= at(S.rt.limit, fy)) diff += DIFF.spouse[kind === "老人" ? "老人" : "一般"][i];
    else if (fy <= 2025 && s < 500000) diff += [50000, 40000, 20000][i];
    else if (fy <= 2025 && s < 550000) diff += [30000, 20000, 10000][i];
  }
  diff += Object.keys(dep).reduce((a, k) => a + dep[k] * DIFF.dep[k], 0);
  if (rt.single) diff += DIFF[single] || 0;
  if (rt.student) diff += DIFF.student;
  // 住民税の非課税の判定に使う人数（本人＋同一生計配偶者＋扶養親族）
  const people = 1 + (kind && s <= at(S.rt.limit, fy) ? 1 : 0) + Object.values(dep).reduce((a, b) => a + b, 0);
  return { it, rt, diff, people };
}
