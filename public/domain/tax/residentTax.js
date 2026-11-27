// 住民税（地方税）の規則: 基礎控除・生命保険料控除・自治体の設定
// 所得割の税率・均等割・指定都市かどうかは自治体の設定（tax.resident）で持つ。

export function basicRT(total) { return total > 25000000 ? 0 : total > 24500000 ? 150000 : total > 24000000 ? 290000 : 430000; }

// 生命保険料控除（新制度・住民税）。区分ごと
export function lifeRT(p) { p = p || 0; return Math.ceil(p <= 12000 ? p : p <= 32000 ? p / 2 + 6000 : p <= 56000 ? p / 4 + 14000 : 28000); }

// その年度に使う自治体の設定（from 年度以降に適用される行のうち最後のもの）
export function residentSetting(list, fiscal) {
  let s = list[0];
  for (let i = 0; i < list.length; i++) if (fiscal >= list[i].from) s = list[i];
  return s;
}
