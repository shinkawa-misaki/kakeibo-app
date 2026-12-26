// 税率・控除の金額の自動取得: 取れた値を計算に入れ、取った日・読めなかった項目を画面に見せる
import { setFetchedRates } from "../domain/tax/personalDeductions.js";
import { setFetchedIncomeTax } from "../domain/tax/incomeTax.js";
import { setFetchedDisability } from "../domain/tax/disability.js";
import { setFetchedPayroll } from "../domain/payroll/payrollTables.js";
import { setFetchedStandard } from "../domain/tax/municipalities.js";

export function createDeductionRates(api) {
  let info = {};
  const apply = r => {
    info = r || {};
    const items = info.items || {};
    setFetchedRates(items); setFetchedIncomeTax(items); setFetchedDisability(items.disability); setFetchedStandard(items.resident);
    setFetchedPayroll(info.payroll);
  };
  return {
    get info() { return info; },
    // 起動時。取れていなくても家計簿は組み込みの値で動く
    async load() { try { apply(await api.load()); } catch { apply({}); } },
    async refresh() { apply(await api.refresh()); },
    // 自治体を選んだとき: 今年の分がまだ取れていなければ、全部の税率を取る
    async ensureThisYear() { apply(await api.ensureThisYear()); },
  };
}
