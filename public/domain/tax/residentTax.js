// 住民税（地方税）の規則: 基礎控除・生命保険料控除・自治体の設定
// 所得割の税率・均等割・指定都市かどうかは自治体の設定（tax.resident）で持つ。

export function basicRT(total) { return total > 25000000 ? 0 : total > 24500000 ? 150000 : total > 24000000 ? 290000 : 430000; }

// 生命保険料控除（新制度・住民税）。区分ごと
export function lifeRT(p) { p = p || 0; return Math.ceil(p <= 12000 ? p : p <= 32000 ? p / 2 + 6000 : p <= 56000 ? p / 4 + 14000 : 28000); }

// その年度に使う自治体の設定の行番号（from 年度以降に適用される行のうち最後のもの。どれも先なら最初の行）
export function residentSettingIndex(list, fiscal) {
  let k = 0;
  for (let i = 0; i < list.length; i++) if (fiscal >= list[i].from) k = i;
  return k;
}
export function residentSetting(list, fiscal) { return list[residentSettingIndex(list, fiscal)]; }

// 自治体を選んで入れた設定（auto）を、fiscal 年度の自治体の税率 v に合わせる。変えたら true
// 前の年度からの設定なら、前の年度の税額が変わらないよう fiscal 年度からの行を足す。手で直した設定（auto でない）には触れない
export function syncResidentSetting(list, fiscal, presetOf) {
  let rs = residentSetting(list, fiscal);
  if (!rs?.auto || !rs.city || rs.from > fiscal) return false;
  const v = presetOf(rs.pref, rs.city, fiscal);
  if (!v || Object.keys(v).every(k => rs[k] === v[k])) return false;
  if (rs.from < fiscal) rs = list[addResidentSettingFrom(list, fiscal)];
  Object.assign(rs, v);
  return true;
}

// fiscal 年度から使う設定を足す（その年度に使っていた設定を写す）。from の順に並べておく
export function addResidentSettingFrom(list, fiscal) {
  const base = residentSetting(list, fiscal);
  const at = list.findIndex(s => s.from > fiscal);
  const row = {...base, from: fiscal};
  if (at < 0) list.push(row); else list.splice(at, 0, row);
  return list.indexOf(row);
}
