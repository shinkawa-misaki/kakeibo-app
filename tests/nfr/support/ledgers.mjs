// 非機能のテストで使う架空の家計簿
//   currentLedger: 今の形（server.py の blank_document と同じ欄）に、少しだけ中身を入れたもの
//   legacyLedger:  前の版の形（資産が無い・健康保険の種類が無い・ラベル「計上済」・setup が無い など）
import { fixture } from "../../lib/spec.mjs";

const ref = () => structuredClone(fixture("fixture.json").ref);
const slots = (year, v) => Object.fromEntries(Array.from({ length: 12 }, (_, m) => {
  const ym = `${year}-${String(m + 1).padStart(2, "0")}`, next = m === 11 ? `${year + 1}-01` : `${year}-${String(m + 2).padStart(2, "0")}`;
  return [[`${ym}-27`, v], [`${next}-10`, Math.round(v / 3)]];
}).flat());

export function currentLedger() {
  return {
    version: 1,
    labels: ["食費", "外食費", "光熱費", "日用品"],
    overview: { year: 2026,
      incomes: [{ id: "in1", name: "給与", account: "", asset: "as2", values: slots(2026, 300000) }],
      expenses: [{ id: "ex1", group: "住居", name: "家賃", budget: 90000, asset: "as2", values: slots(2026, 90000) },
        { id: "ex2", group: "水道光熱", name: "電気", budget: 8000, asset: "as2", values: slots(2026, 7000) }] },
    transactions: [
      { id: "t1", date: "2026-03-01", amount: 1200, deposit: 0, description: "セブンイレブン", balance: null, memo: "", label: "食費", asset: "as1" },
      { id: "t2", date: "2026-03-02", amount: 3400, deposit: 0, description: "ＡＭＡＺＯＮ．ＣＯ．ＪＰ", balance: null, memo: "", label: "日用品", asset: "as2" },
      { id: "t3", date: "2026-03-05", amount: 0, deposit: 300000, description: "給与", balance: null, memo: "", label: "", asset: "as2" },
      { id: "t4", date: "2026-03-07", amount: 900, deposit: 0, description: "セブンイレブン", balance: null, memo: "", label: "", asset: "as1" },
    ],
    assets: [{ id: "as1", name: "現金", kind: "cash", asOf: "", balance: 10000 }, { id: "as2", name: "銀行口座", kind: "bank", asOf: "", balance: 500000 }],
    budget: { pattern: "normal", items: [{ id: "b1", name: "食費", normal: 40000, labels: ["食費"] }, { id: "b2", name: "日用品", normal: 8000 }], useAverage: false },
    fixed: { months: ["2026-01", "2026-02", "2026-03"], items: [{ id: "f1", name: "電気", share: "half", values: { "2026-01": 8000, "2026-02": 9000, "2026-03": 7000 } }],
      refunds: { "2026-02": 3000 }, halfAdjust: {}, startBalance: 1000 },
    salary: { settings: { healthKind: "協会けんぽ", healthPref: "東京都", healthRate: 4.925, pensionRate: 9.15, employRate: 0.5, dependents: 0, bonusTaxRate: 20.42, childRate: 0.115, childFrom: "2026-05" },
      rows: Array.from({ length: 12 }, (_, m) => ({ id: `s${m + 1}`, ym: `2026-${String(m + 1).padStart(2, "0")}`, kind: "給与", gross: 350000, commute: 10000, note: "見込み" }))
        .concat([{ id: "bn1", ym: "2026-06", kind: "賞与", gross: 500000 }]) },
    tax: { years: { 2026: {} }, resident: [{ from: 2024, pref: "東京都", city: "新宿区", cityRate: 6, prefRate: 4, designated: false, flatCity: 3000, flatPref: 1000 }] },
    ref: ref(),
  };
}

// 前の版で作った家計簿。README と domain に書いてある移行の対象をそろえる
//   - assets が無い（資産の前の版。収入の行は文字の口座 account だけ）
//   - salary.settings に healthKind が無い（前の版の手入力の料率だけ）
//   - ラベル「計上済」（いまの「振替」）が、ラベルの一覧・明細・予算の項目にある
//   - setup が無い（初期設定の前の版）、version も無い
//   - 予算に useAverage・pattern が無い、固定費に startBalance が無い
export function legacyLedger() {
  return {
    labels: ["食費", "計上済", "光熱費"],
    overview: { year: 2025,
      incomes: [{ id: "in1", name: "給与", account: "三井住友", values: slots(2025, 280000) }],
      expenses: [{ id: "ex1", group: "住居", name: "家賃", budget: 80000, values: slots(2025, 80000) }] },
    transactions: [
      { id: "t1", date: "2025-11-01", amount: 1500, deposit: 0, description: "スーパー", balance: null, memo: "", label: "食費" },
      { id: "t2", date: "2025-11-03", amount: 80000, deposit: 0, description: "家賃", balance: null, memo: "", label: "計上済" },
      { id: "t3", date: "2025-11-04", amount: 700, deposit: 0, description: "スーパー", balance: null, memo: "" },
    ],
    budget: { items: [{ id: "b1", name: "食費", normal: 40000, saving: 36000, labels: ["食費"] }, { id: "b2", name: "家賃", normal: 80000, labels: ["計上済"] }] },
    fixed: { months: ["2025-11"], items: [{ id: "f1", name: "ガス", share: "half", values: { "2025-11": 5000 } }], refunds: {}, halfAdjust: {} },
    salary: { settings: { healthRate: 5.0, pensionRate: 9.15, employRate: 0.6, dependents: 0 },
      rows: [{ id: "s1", ym: "2025-10", kind: "給与", gross: 300000 }, { id: "s2", ym: "2025-11", kind: "給与", gross: 300000 }, { id: "s3", ym: "2025-12", kind: "給与", gross: 300000 }] },
    tax: { years: { 2025: {} }, resident: [{ from: 2024, cityRate: 6, prefRate: 4, designated: false, flatCity: 3500, flatPref: 1500 }] },
    ref: ref(),
  };
}
