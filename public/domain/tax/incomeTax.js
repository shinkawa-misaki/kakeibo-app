// 所得税（国税）の規則: 給与所得控除・基礎控除・生命保険料控除・税率表
// 令和2年分〜。令和7年分（基礎控除の特例・給与所得控除65万円）、
// 令和8・9年分（基礎控除 104万/67万/62万、給与所得控除の最低保障 74万円）を反映。
import { floor, f100 } from "../shared/rounding.js";
import { allValues, valueAt } from "../shared/fetchedValues.js";

// 国税庁から取った値（server.py の deduction_rates.json の items）。それぞれ from の年分から使い、前の年分は組み込みの値のまま
let F = {};
const ok = {
  bracket: v => v.rows?.length >= 5 && v.rows.every(r => r.length === 3),
  basic: v => v.years?.length > 0 && v.years.every(([y, rows]) => y > 2000 && rows.length > 0),
  salaryMin: v => Object.values(v.years || {}).length > 0,
  life: v => v.rows?.length === 3 && v.max > 0 && v.total > 0,
  quake: v => v.value > 0,
};
// null なら組み込みの値に戻す
export function setFetchedIncomeTax(items) {
  F = {};
  for (const k of Object.keys(ok)) { const list = allValues(items?.[k]).filter(v => v.from >= 2000 && ok[k](v)); if (list.length) F[k] = list; }
}
const fetched = (k, year) => valueAt(F[k], year);

// 最低保障額だけを引く範囲と、その上の、4,000円刻みの式どおりにならない所 [この額未満, 給与所得控除後の金額]
//   65万・69万: 所得税法 別表第五（令和7年分・現行）、74万: 国税庁タックスアンサー No.1410（注2）
const LOW = {
  650000: [[1900000]],
  690000: [[2026000], [2028000, 1336000], [2032000, 1338000], [2036000, 1342000]],
  740000: [[2191000], [2193000, 1451000], [2196000, 1453000], [2200000, 1456000]],
};
// 給与所得控除後の金額。resident = true なら住民税の最低保障額で計算する
export function kyuyoShotoku(x, year, resident) {
  if (!x || x <= 0) return 0;
  let min = year <= 2024 ? 550000 : year === 2025 ? 650000 : (year <= 2027 && !resident) ? 740000 : 690000;
  // 所得税の最低保障額だけを取った値にする（住民税は組み込みの値）
  if (!resident) min = fetchedMin(year) ?? min;
  if (x < min + 1000) return 0; // 別表第五: 最低保障額＋1,000円未満は 0
  const low = LOW[min]?.find(([to]) => x < to);
  if (low) return low[1] ?? floor(x - min);
  let tier;
  // 2024年分まで: 別表第五の 162.5万円前後は式どおりにならない（162.4万〜162.8万は 1,074,000 など）
  if (year <= 2024 && x >= 1619000 && x < 1628000)
    return x < 1620000 ? 1069000 : x < 1622000 ? 1070000 : x < 1624000 ? 1072000 : 1074000;
  if (x < 6600000) {
    const A = floor(x / 4000) * 4000;
    tier = x < 1800000 ? A * 0.6 + 100000 : x < 3600000 ? A * 0.7 - 80000 : A * 0.8 - 440000;
  } else if (x < 8500000) tier = floor(x * 0.9) - 1100000;
  else tier = x - 1950000;
  return Math.max(0, floor(Math.min(x - min, tier)));
}

function fetchedMin(year) {
  const s = fetched("salaryMin", year);
  return s ? s.years[year] ?? (s.onward && year >= s.onward[0] ? s.onward[1] : null) : null;
}

// 基礎控除（所得税）。total は合計所得金額
export function basicIT(year, total) {
  const b = fetched("basic", year)?.years.filter(([y]) => year >= y).at(-1);
  if (b) return (b[1].find(r => total <= r[0]) || [0, 0])[1];
  if (total > 25000000) return 0;
  if (total > 24500000) return 160000;
  if (total > 24000000) return 320000;
  if (year <= 2024) return 480000;
  if (total > 23500000) return 480000;
  if (year === 2025) return total <= 1320000 ? 950000 : total <= 3360000 ? 880000 : total <= 4890000 ? 680000 : total <= 6550000 ? 630000 : 580000;
  if (year <= 2027) return total <= 4890000 ? 1040000 : total <= 6550000 ? 670000 : 620000;
  return total <= 1320000 ? 990000 : 620000;
}

// 生命保険料控除（新制度・所得税）。区分ごと
export function lifeIT(p, year = 0) {
  p = p || 0;
  const v = fetched("life", year);
  if (v) { const r = v.rows.find(r => p <= r[0]); return Math.ceil(r ? p * r[1] + r[2] : v.max); }
  return Math.ceil(p <= 20000 ? p : p <= 40000 ? p / 2 + 10000 : p <= 80000 ? p / 4 + 20000 : 40000);
}
export const lifeMaxIT = year => fetched("life", year)?.total ?? 120000; // 3 区分の合計の上限
export const quakeMaxIT = year => fetched("quake", year)?.value ?? 50000; // 地震保険料控除の上限

// 税率表 [課税所得の上限, 税率%, 控除額]
const BR = [[1949000, 5, 0], [3299000, 10, 97500], [6949000, 20, 427500], [8999000, 23, 636000],
            [17999000, 33, 1536000], [39999000, 40, 2796000], [Infinity, 45, 4796000]];
export function bracket(t, year = 0) { return (fetched("bracket", year)?.rows || BR).find(r => r[0] === null || t <= r[0]); }

// 所得税額（復興特別所得税込み、100円未満切り捨て）
export function incomeTax(taxable, year = 0) {
  if (taxable <= 0) return 0;
  const b = bracket(taxable, year);
  return f100(floor(taxable * b[1] / 100 - b[2]) * 1.021);
}
