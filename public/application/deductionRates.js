// 控除の金額の自動取得: 取れた値を計算に入れ、取った日・読めなかった項目を画面に見せる
import { setFetchedRates } from "../domain/tax/personalDeductions.js";

export function createDeductionRates(api) {
  let info = {};
  const apply = r => { info = r || {}; setFetchedRates(info.items); };
  return {
    get info() { return info; },
    // 起動時。取れていなくても家計簿は組み込みの値で動く
    async load() { try { apply(await api.load()); } catch { apply({}); } },
    async refresh() { apply(await api.refresh()); },
  };
}
