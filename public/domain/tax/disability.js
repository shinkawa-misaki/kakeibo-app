// 本人の障害者控除（所得税法 79条・地方税法 34条）
//   一般の障害者: 所得税 27万円 / 住民税 26万円
//   特別障害者:   所得税 40万円 / 住民税 30万円
// 住民税の調整控除では、所得税との人的控除の差（一般 1万円・特別 10万円）を基礎控除の差 5万円に足す。
import { allValues, valueAt } from "../shared/fetchedValues.js";
export const DISABILITY_KINDS = ["", "一般", "特別"];

const TABLE = {
  "一般": { it: 270000, rt: 260000, diff: 10000 },
  "特別": { it: 400000, rt: 300000, diff: 100000 },
};

// 国税庁から取った所得税の額（from の年分から使う。null なら組み込みの値だけ）
let F = null;
export function setFetchedDisability(v) { F = allValues(v).filter(x => x.from >= 2000 && x.general > 0 && x.special > 0); }

// kind: "" / "一般" / "特別"（それ以外は控除なし）
export function disabilityDeduction(kind, year = 0) {
  const t = TABLE[kind];
  if (!t) return { it: 0, rt: 0, diff: 0 };
  const f = valueAt(F, year);
  return f ? { ...t, it: kind === "特別" ? f.special : f.general } : t;
}
