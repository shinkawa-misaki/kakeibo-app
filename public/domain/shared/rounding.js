// 端数処理（税・社会保険の規則で共通に使う）

// 小数の誤差（2500×0.2 = 499.99… など）で 1 円ずれないよう、わずかに足してから切り捨てる
export const floor = x => Math.floor(x + 1e-6);
export const f100 = x => floor(x / 100) * 100;
export const f1000 = x => floor(x / 1000) * 1000;
// 社会保険料の端数: 50銭以下切り捨て、50銭超は切り上げ
export const rhd = x => { const i = floor(x); return x - i > 0.5 + 1e-9 ? i + 1 : i; };
// 空欄（null・""・数字でない）は null、それ以外は数値
export const nz = v => v === null || v === undefined || v === "" || isNaN(v) ? null : Number(v);
// 空欄なら既定値
export const pick = (v, d) => { const n = nz(v); return n === null ? d : n; };
