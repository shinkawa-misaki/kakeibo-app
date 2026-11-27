// 所得税（国税）の規則: 給与所得控除・基礎控除・生命保険料控除・税率表
// 令和2年分〜。令和7年分（基礎控除の特例・給与所得控除65万円）、
// 令和8・9年分（基礎控除 104万/67万/62万、給与所得控除の最低保障 74万円）を反映。
import { floor, f100 } from "../shared/rounding.js";

// 給与所得控除後の金額。resident = true なら住民税の最低保障額で計算する
export function kyuyoShotoku(x, year, resident) {
  if (!x || x <= 0) return 0;
  const min = year <= 2024 ? 550000 : year === 2025 ? 650000 : (year <= 2027 && !resident) ? 740000 : 690000;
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

// 基礎控除（所得税）。total は合計所得金額
export function basicIT(year, total) {
  if (total > 25000000) return 0;
  if (total > 24500000) return 160000;
  if (total > 24000000) return 320000;
  if (year <= 2024) return 480000;
  if (total > 23500000) return 480000;
  if (year === 2025) return total <= 1320000 ? 950000 : total <= 3360000 ? 880000 : total <= 4890000 ? 680000 : total <= 6550000 ? 630000 : 580000;
  if (year <= 2027) return total <= 4890000 ? 1040000 : total <= 6550000 ? 670000 : 620000;
  return 620000;
}

// 生命保険料控除（新制度・所得税）。区分ごと
export function lifeIT(p) { p = p || 0; return Math.ceil(p <= 20000 ? p : p <= 40000 ? p / 2 + 10000 : p <= 80000 ? p / 4 + 20000 : 40000); }

// 税率表 [課税所得の上限, 税率%, 控除額]
const BR = [[1949000, 5, 0], [3299000, 10, 97500], [6949000, 20, 427500], [8999000, 23, 636000],
            [17999000, 33, 1536000], [39999000, 40, 2796000], [Infinity, 45, 4796000]];
export function bracket(t) { for (let i = 0; i < BR.length; i++) if (t <= BR[i][0]) return BR[i]; }

// 所得税額（復興特別所得税込み、100円未満切り捨て）
export function incomeTax(taxable) {
  if (taxable <= 0) return 0;
  const b = bracket(taxable);
  return f100(floor(taxable * b[1] / 100 - b[2]) * 1.021);
}
