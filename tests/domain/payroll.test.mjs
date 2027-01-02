// domain/payroll（給与: 料率と表・給与明細・源泉徴収・社会保険・年の計算・手取りの反映・年額の入力）の仕様:  node tests/domain/payroll.test.mjs
// 期待値は国税庁・日本年金機構・協会けんぽの規定から手計算したもの。給与の金額は tests/fixtures/fixture.json の架空データ（ref は公開されている表）
// ほかの層（application・infrastructure・ui）は読まない
import { spec, fixture } from "../lib/spec.mjs";
import * as PT from "../../public/domain/payroll/payrollTables.js";
import { INSURANCE, EMPLOYMENT, HEALTH_UNIONS, SEAMEN_RATES } from "../../public/domain/payroll/insuranceRates.js";
import { stdMonthly, pensionCap } from "../../public/domain/payroll/socialInsurance.js";
import { withholding, whTable, bonusTax } from "../../public/domain/payroll/withholding.js";
import * as ps from "../../public/domain/payroll/payslip.js";
import { computeAll } from "../../public/domain/payroll/payrollYear.js";
import { planNetPayReflection, currentValue } from "../../public/domain/payroll/netPayReflection.js";
import { annualInput, resolveInputs, FROM_PAYROLL } from "../../public/domain/payroll/annualInputs.js";

const { describe, it, eq, done } = spec("domain/payroll");
const D = fixture("fixture.json");
const { salaryRow } = ps;
const rs = { cityRate: 8, prefRate: 2, designated: true, flatCity: 3500, flatPref: 1500 };
// 年に 1 回取った値は、その確認の中だけで使い、終わったら組み込みの値に戻す
const withFetched = (p, fn) => { PT.setFetchedPayroll(p); try { return fn(); } finally { PT.setFetchedPayroll(null); } };

/* ---------- 源泉徴収 ---------- */
describe("源泉徴収（withholding）", () => {
  const W9 = D.ref.withholding2027;
  describe("月額表 甲欄（令和8年分）", () => {
    it("源泉 R8 104,999 は 0", () => eq(withholding(D.ref.withholding, 104999, 0), 0));
    it("源泉 R8 299,000 は 7,930", () => eq(withholding(D.ref.withholding, 299000, 0), 7930));
    it("源泉 800,000 扶養0（79万超は 81,890＋23.483%）", () => eq(withholding(D.ref.withholding, 800000, 0), 84238));
    it("R8 105,000 は 0 のまま", () => eq(withholding(D.ref.withholding, 104999, 0), 0));
    it("7 人を超える 1 人ごとに 1,610円を引く（0 円まで）", () => eq([withholding(D.ref.withholding, 738000, 7) - withholding(D.ref.withholding, 738000, 9), withholding(W9, 200000, 9)], [3220, 0]));
    it("扶養親族等の数が 0 未満・無いときは 0 人", () => eq([withholding(W9, 401000, -1) === withholding(W9, 401000, 0), withholding(W9, 401000, undefined) === withholding(W9, 401000, 0)], [true, true]));
    it("扶養が多いほど税額は少ない", () => eq(withholding(W9, 401000, 2) < withholding(W9, 401000, 0), true));
  });
  describe("令和9年分の月額表（2027年1月の支払分から。国税庁の表の値）", () => {
    it("R9 切替: 2026-12 は令和8年分", () => eq(whTable(D.ref, "2026-12"), D.ref.withholding));
    it("R9 切替: 2027-01 は令和9年分", () => eq(whTable(D.ref, "2027-01"), W9));
    it("R9 110,999 は 0", () => eq(withholding(W9, 110999, 0), 0));
    it("R9 111,000 は 140", () => eq(withholding(W9, 111000, 0), 140));
    it("R9 299,000 は 7,760（令和8年分は 7,930）", () => eq(withholding(W9, 299000, 0), 7760));
    it("R9 401,000 は 15,560", () => eq(withholding(W9, 401000, 0), 15560));
    it("R9 740,000 は 71,000", () => eq(withholding(W9, 740000, 0), 71000));
    // 790,000 の行 81,210 ＋ 10,000 × 23.483% = 83,558.3 → 83,558
    it("R9 800,000 は 83,558", () => eq(withholding(W9, 800000, 0), 83558));
  });
  describe("賞与の算出率の表（甲欄）", () => {
    it("賞与率 2026 前月 380,000（372〜402千円）", () => eq(bonusTax(D.ref, "2026-05", 250000, 380000, 0).rate, 12.252));
    it("賞与 2026 250,000 × 12.252%", () => eq(bonusTax(D.ref, "2026-05", 250000, 380000, 0).tax, 30630));
    it("賞与率 2026 前月 402,000 で次の段", () => eq(bonusTax(D.ref, "2026-05", 256500, 402000, 0).rate, 14.294));
    it("賞与率 2027 前月 404,999（375〜405千円）", () => eq(bonusTax(D.ref, "2027-11", 300000, 404999, 0).rate, 12.252));
    it("賞与率 2027 前月 405,000", () => eq(bonusTax(D.ref, "2027-11", 300000, 405000, 0).rate, 14.294));
    it("賞与率 2027 前月 86,999 は 0%", () => eq(bonusTax(D.ref, "2027-11", 300000, 86999, 0).rate, 0));
    it("賞与率 2027 扶養1 前月 300,000（292〜349千円）", () => eq(bonusTax(D.ref, "2027-11", 300000, 300000, 1).rate, 6.126));
    // 前月の給与が無い: 賞与の 1/6 を月額表に当てて 6 倍。600,000/6 = 100,000 → 令和9年分は 0 円
    it("賞与 前月なし 600,000 は 0", () => eq(bonusTax(D.ref, "2027-11", 600000, null, 0).tax, 0));
    // 10 倍超: 前月 100,000、賞与 1,200,000 → (月額表[300,000] − 月額表[100,000]) × 6 = 7,760 × 6
    it("賞与 10倍超は月額表で", () => eq(bonusTax(D.ref, "2027-11", 1200000, 100000, 0).tax, 7760 * 6));
    it("月額表で計算したときは、率が無く special の印が付く", () => eq(bonusTax(D.ref, "2027-11", 1200000, 100000, 0), { tax: 46560, rate: null, special: true }));
    it("社会保険料を引いた賞与が 0 以下なら 0 円", () => eq(bonusTax(D.ref, "2027-11", 0, 300000, 0), { tax: 0, rate: 0 }));
    it("算出率の表が無ければ、設定の率で計算する", () => eq([bonusTax({ ...D.ref, bonusRates: {} }, "2027-11", 100000, 300000, 0, 20.42), bonusTax({ ...D.ref, bonusRates: {} }, "2027-11", 100000, 300000, 0)], [{ tax: 20420, rate: 20.42 }, { tax: 0, rate: 0 }]));
  });
});

/* ---------- 社会保険 ---------- */
describe("社会保険（socialInsurance・salaryRow）", () => {
  const S = { healthRate: 5, pensionRate: 9.15, employRate: 0.5, dependents: 0, bonusTaxRate: 20.42, childRate: 0 };
  const a = () => salaryRow({ ym: "2026-11", kind: "給与", gross: 400000, commute: 0 }, S, D.ref);
  const b = () => salaryRow({ ym: "2026-06", kind: "賞与", gross: 300000 }, S, D.ref);
  const ch = () => salaryRow({ ym: "2026-05", kind: "給与", gross: 400000 }, { healthRate: 4.885, pensionRate: 9.15, employRate: 0.5, childRate: 0.115, childFrom: "2026-05" }, D.ref);
  describe("給与の保険料", () => {
    it("標準報酬 400,000（395,000〜425,000）", () => eq(a().std, 410000));
    it("健保 410,000×5%", () => eq(a().health, 20500));
    it("厚年 410,000×9.15%", () => eq(a().pension, 37515));
    it("雇用 400,000×0.5%", () => eq(a().employ, 2000));
    it("雇用 451,000×0.55%（2,480.5 → 切り捨て）", () => eq(salaryRow({ ym: "2026-01", kind: "給与", gross: 451000 }, { healthRate: 5, pensionRate: 9.15, employRate: 0.55, childRate: 0 }, D.ref).employ, 2480));
    it("雇用 400,199×0.5%（2,000.995 → 切り捨て）", () => eq(salaryRow({ ym: "2026-05", kind: "給与", gross: 400199 }, S, D.ref).employ, 2000));
    it("厚年は標準報酬 88,000 が下限", () => eq(salaryRow({ ym: "2026-05", kind: "給与", gross: 60000 }, Object.assign({ pensionMin: 88000 }, S), D.ref).pension, 8052));
    it("子ども・子育て支援金 410,000×0.115%（471.5 → 471）", () => eq(ch().child, 471));
    it("健保は（健保＋支援金）410,000×5% − 支援金", () => eq(ch().health, 20500 - 471));
    it("通勤手当は標準報酬と雇用保険に入り、課税の額には入らない", () => { const c = salaryRow({ ym: "2026-11", kind: "給与", gross: 380000, commute: 20000 }, S, D.ref); eq([c.std, c.employ, c.taxable], [410000, 2000, 380000 - c.social]); });
    it("入れてある控除の額は、計算せずそのまま使う（自動の印は付かない）", () => { const c = salaryRow({ ym: "2026-11", kind: "給与", gross: 400000, health: 1234, incomeTax: 0 }, S, D.ref); eq([c.health, c.auto.health, c.incomeTax, c.auto.incomeTax, c.auto.pension], [1234, undefined, 0, undefined, true]); });
  });
  describe("賞与の保険料", () => {
    it("賞与 健保", () => eq(b().health, 15000));
    it("賞与 厚年", () => eq(b().pension, 27450));
    it("賞与の標準賞与額は 1,000円未満を切り捨て、厚年は 150万が上限", () => { const c = salaryRow({ ym: "2026-06", kind: "賞与", gross: 2000999 }, S, D.ref, null, 300000); eq([c.std, c.pension], [2000000, Math.floor(1500000 * 9.15 / 100)]); });
  });
  describe("標準報酬月額・厚生年金の上限", () => {
    it("厚年の上限 2027-09 支給は 65万", () => eq(pensionCap("2027-09"), 650000));
    it("厚年の上限 2027-10 支給は 68万", () => eq(pensionCap("2027-10"), 680000));
    it("厚年の上限 2029-10 支給は 75万", () => eq(pensionCap("2029-10"), 750000));
    it("厚年の上限 2028-10 支給は 71万", () => eq([pensionCap("2028-09"), pensionCap("2028-10")], [680000, 710000]));
    it("報酬が表の最初の行より少なければ、いちばん下の等級", () => eq(stdMonthly([[58000, 0], [68000, 63000]], 1000), 58000));
    it("報酬が等級の下限ちょうどなら、その等級", () => eq(stdMonthly([[58000, 0], [68000, 63000], [78000, 73000]], 73000), 78000));
  });
});

/* ---------- 料率と表 ---------- */
describe("料率と表（payrollTables・insuranceRates）", () => {
  const KS = { healthKind: "協会けんぽ", healthPref: "東京都", healthRate: 4 };
  const rt = (ym, s) => { const r = PT.ratesFor(Object.assign({}, KS, s), ym); return [r.healthRate, r.pensionRate, r.childRate, r.employRate, r.separate].join(); };
  describe("健康保険の種類ごとの料率（支給月で決まる）", () => {
    // 料率は支給月で決まる（保険料率は 4月支給分、支援金は 5月支給分から新しい年度）
    it("協会けんぽ 東京 2026-03 は 2025年度", () => eq(rt("2026-03"), "4.955,9.15,0,0.55,true"));
    it("協会けんぽ 東京 2026-04 は 2026年度・支援金はまだ", () => eq(rt("2026-04"), "4.925,9.15,0,0.5,true"));
    it("協会けんぽ 東京 2026-05・40歳〜・建設など", () => eq(rt("2026-05", { care: "40〜64歳", employKind: "建設" }), "5.735,9.15,0.115,0.6,true"));
    it("賞与は支給した月の率: 保険料は 3月、支援金は 4月に支給した賞与から変わる", () => eq(["2026-02", "2026-03", "2026-04"].map(ym => { const q = PT.ratesFor(KS, ym, true); return [q.healthRate, q.childRate]; }), [[4.955, 0], [4.925, 0], [4.925, 0.115]]));
    it("健保組合などは手入力の料率のまま", () => eq(rt("2026-05", { healthKind: "" }), "4,9.15,0.115,0.5,false"));
    it("共済組合・その他と、まだ選んでいない家計簿も手入力の料率", () => eq([rt("2026-05", { healthKind: "共済組合・その他" }), rt("2026-05", { healthKind: undefined })].join("/"), "4,9.15,0.115,0.5,false/4,9.15,0.115,0.5,false"));
    it("一覧に無い健保組合は手入力の料率", () => eq(rt("2026-05", { healthKind: "健康保険組合", healthUnion: "どこかの健保" }), "4,9.15,0.115,0.5,false"));
    it("組み込みの健保組合は、公表されている本人負担の料率（2026年度から。介護は足す。支援金は一律）", () => eq([rt("2026-05", { healthKind: "健康保険組合", healthUnion: "日立健康保険組合" }), rt("2026-05", { healthKind: "健康保険組合", healthUnion: "日立健康保険組合", care: "40〜64歳" })].join("/"), "3.7,9.15,0.115,0.5,false/4.53,9.15,0.115,0.5,false"));
    it("組み込みの健保組合でも、料率を入れる前の年度（2026-03 支給まで）は手入力の料率", () => eq(rt("2026-03", { healthKind: "健康保険組合", healthUnion: "日立健康保険組合" }), "4,9.15,0,0.55,false"));
    it("船員保険は疾病保険料率の本人負担（年度ごとの介護）", () => eq([rt("2026-03", { healthKind: "船員保険", care: "40〜64歳" }), rt("2026-05", { healthKind: "船員保険", care: "40〜64歳" })].join("/"), "5.735,9.15,0,0.55,false/5.83,9.15,0.115,0.5,false"));
    it("組み込みの健保組合の料率は、どれも 0 より大きく 10% 未満", () => eq(Object.values(HEALTH_UNIONS).every(u => Object.values(u).every(r => r.health > 0 && r.health < 10 && r.care > 0 && r.care < 2)), true));
    it("国民健康保険・国民年金は、健康保険・厚生年金・支援金を給与から引かない（雇用保険は残る）", () => eq(rt("2026-05", { healthKind: "国民健康保険・国民年金" }), "0,0,0,0.5,true"));
    it("国民健康保険・国民年金の給与明細は、雇用保険だけ", () => { const c = salaryRow({ ym: "2026-05", kind: "給与", gross: 300000 }, PT.ratesFor({ healthKind: "国民健康保険・国民年金" }, "2026-05"), D.ref); eq([c.health, c.pension, c.child, c.employ, c.social].join(), "0,0,0,1500,1500"); });
    it("協会けんぽ 標準報酬 134,000（額表の折半額 6,599.5 → 切り捨て）", () => eq(salaryRow({ ym: "2026-05", kind: "給与", gross: 134000 }, PT.ratesFor(KS, "2026-05"), D.ref).health, 6599));
    it("自動で決まった料率には印が付き、手入力の料率には付かない", () => eq([PT.ratesFor(KS, "2026-05").auto, PT.ratesFor({ healthKind: "共済組合・その他", healthRate: 4 }, "2026-05").auto], [{ healthRate: true, pensionRate: true, childRate: true, employRate: true }, { pensionRate: true, childRate: true, employRate: true }]));
    it("組み込みの料率より前の年度（2022年度）は、協会けんぽでも手入力の料率（無い料率は 0）", () => eq(rt("2022-05", { healthKind: "協会けんぽ" }), "4,0,0,0,false"));
  });
  describe("健康保険の種類の一覧", () => {
    it("選べる種類は 5 つ", () => eq(PT.HEALTH_KINDS, ["協会けんぽ", "健康保険組合", "船員保険", "共済組合・その他", "国民健康保険・国民年金"]));
    it("知らない種類・前の版の \"\"・選んでいないものは「共済組合・その他」と同じ", () => eq([PT.healthKindOf({ healthKind: "" }), PT.healthKindOf({}), PT.healthKindOf(undefined), PT.healthKindOf({ healthKind: "船員保険" })], ["共済組合・その他", "共済組合・その他", "共済組合・その他", "船員保険"]));
    it("組み込みの健保組合の名前を選べる", () => eq([PT.unionNames().length, PT.unionNames().includes("日立健康保険組合")], [Object.keys(HEALTH_UNIONS).length, true]));
    it("組み込みの協会けんぽの料率は、どの年度も 47 都道府県", () => eq(Object.values(INSURANCE).every(v => v.health.length === 47), true));
    it("雇用保険料率・船員保険の料率は年度ごとに一般と建設など・疾病と介護を持つ", () => eq([Object.values(EMPLOYMENT).every(e => e.general < e.other), Object.values(SEAMEN_RATES).every(s => s.health > 0 && s.care > 0)], [true, true]));
  });
  describe("取った表（setFetchedPayroll）", () => {
    // 取った表は、その年度から組み込みの値より優先する。形のおかしいものは使わない
    const ins27 = { std: D.ref.stdTable.map((r, i) => i === 49 ? [1400000, r[1]] : r), care: 1.6, child: 0.24, pension: 18.3, pensionMin: 88000, health: Object.fromEntries(Array.from({ length: 47 }, (_, i) => [i === 12 ? "東京都" : "県" + i, 10])) };
    const P = { insurance: { 2027: ins27 }, employment: { 2027: { general: 0.45, other: 0.55 }, 2028: {} }, withholding: { 2028: { table: [] } }, bonus: null };
    it("取った表: 2027-04 から新しい料率", () => withFetched(P, () => eq([rt("2027-03"), rt("2027-04"), rt("2027-05")].join("/"), "4.925,9.15,0.115,0.5,true/5,9.15,0.115,0.45,true/5,9.15,0.12,0.45,true")));
    it("取った表: 標準報酬は年度の表", () => withFetched(P, () => eq([stdMonthly(PT.stdTable(D.ref, "2027-03"), 9e6), stdMonthly(PT.stdTable(D.ref, "2027-04"), 9e6)].join(), "1390000,1400000")));
    it("取った表: 空の税額表は使わない", () => withFetched(P, () => eq(PT.withholdingTable(D.ref, "2028-01") === D.ref.withholding2027, true)));
    it("取った年度の一覧は、形の正しいものだけ", () => withFetched(P, () => eq([PT.fetchedYears("insurance"), PT.fetchedYears("employment"), PT.fetchedYears("withholding")], [[2027], [2027], []])));
    it("null で取った表をやめ、組み込みの料率に戻る", () => { withFetched(P, () => {}); eq([rt("2027-04"), PT.fetchedYears("insurance")], ["4.925,9.15,0.115,0.5,true", []]); });
  });
  describe("賞与の算出率の表を選ぶ（bonusTable）", () => {
    it("支払った年の表。まだ無い年は、それより前でいちばん新しい表", () => { const y = Object.keys(D.ref.bonusRates).filter(k => /^\d{4}$/.test(k)).sort(); eq([PT.bonusTable(D.ref, `${y[0]}-06`) === D.ref.bonusRates[y[0]], PT.bonusTable(D.ref, "2099-06") === D.ref.bonusRates[y.at(-1)]], [true, true]); });
    it("表が 1 つも無ければ undefined", () => eq(PT.bonusTable({ bonusRates: {} }, "2027-06"), undefined));
  });
  describe("源泉徴収の扶養親族等の数（dependentsFor）", () => {
    const dp = (s, i, g) => { const r = PT.dependentsFor(s, i, 2026, g || 5000000); return r.n + "," + r.locked; };
    it("扶養の数: 家族の入力が無ければ設定の人数", () => eq([dp({ dependents: 2 }, {}), dp({ dependents: 0 }, {})].join("/"), "2,false/0,true"));
    it("扶養の数: 配偶者＋扶養＋障害者", () => eq(dp({ dependents: 9 }, { spouse: "一般", spouseIncome: 950000, depSpecific: "1", depParent: "1", disability: "一般" }), "4,true"));
    it("扶養の数: 2026年からは源泉控除対象親族（特定親族特別控除 41万以上）も数える", () => eq([dp({}, { relative: 630000 }), dp({}, { relative: 310000 }), PT.dependentsFor({}, { relative: 630000 }, 2025, 5000000).n].join("/"), "1,true/0,true/0"));
    it("扶養の数: 配偶者の所得 95万超・本人の所得 900万超は数えない", () => eq([dp({}, { spouse: "一般", spouseIncome: 950001 }), dp({}, { spouse: "一般" }, 12000000)].join("/"), "0,true/0,true"));
    it("扶養の数: ひとり親・勤労学生は 1 人、人数の入力は 0 未満・小数を丸める", () => eq([dp({}, { single: "寡婦", student: "該当" }), dp({ dependents: -2.5 }, {}), dp({}, { depGeneral: "2.7" })].join("/"), "2,true/0,true/2,true"));
  });
});

/* ---------- 給与明細の行 ---------- */
describe("給与明細の行（payslip）", () => {
  const rows = [{ ym: "2026-03", kind: "給与", gross: 300000 }, { ym: "2026-05", kind: "給与", gross: 310000 }, { ym: "2026-06", kind: "賞与", gross: 500000 }];
  const src = { id: "a", ym: "2026-12", kind: "給与", gross: 320000, commute: 9000, reimburse: 1500, note: "実績", health: 1, incomeTax: 2, yearEnd: 3, formulas: { reimburse: "=1000+500", health: "=1" } };
  const calc = auto => ({ std: 1, health: 2, pension: 3, employ: 4, child: 5, incomeTax: 6, residentTax: 7, yearEnd: 8, auto });
  it("次の月の給与は最後の給与の翌月・同じ額", () => eq(ps.nextSalary(rows, "sl1", 2026), { id: "sl1", ym: "2026-06", kind: "給与", gross: 310000, commute: 0, note: "見込み" }));
  it("給与が無ければその年の 1 月", () => eq(ps.nextSalary([], "sl2", 2027).ym, "2027-01"));
  it("行のコピー: 入力した額と式だけを翌月（年またぎ）に写し、控除の実績は写さない", () => eq(ps.copyToNextMonth([src], src, "b"), { id: "b", ym: "2027-01", kind: "給与", gross: 320000, commute: 9000, reimburse: 1500, note: "見込み", formulas: { reimburse: "=1000+500" } }));
  it("行のコピー: 翌月に同じ種別があれば作らない（賞与だけなら作る）・メモは写す", () => eq([ps.copyToNextMonth([src, { ym: "2027-01", kind: "給与" }], src, "b"), ps.copyToNextMonth([src, { ym: "2027-01", kind: "賞与" }], { ...src, note: "時短" }, "b").note], [null, "時短"]));
  it("✓ で計算値を書き込み実績にする", () => { const r = { ym: "2026-12", kind: "給与", note: "見込み" }; ps.confirmAsActual(r, calc({ yearEnd: true })); eq(r, { ym: "2026-12", kind: "給与", note: "実績", std: 1, health: 2, pension: 3, employ: 4, child: 5, incomeTax: 6, residentTax: 7, yearEnd: 8 }); });
  it("手入力の年末調整は残す", () => { const r2 = { ym: "2026-12", kind: "給与", yearEnd: 99 }; ps.confirmAsActual(r2, calc({})); eq(r2.yearEnd, 99); });
  it("控除の額が 1 つでも入っていれば実績のある行（0 も入っているとみなす）", () => eq([ps.hasActual({ gross: 1 }), ps.hasActual({ health: 0 }), ps.hasActual({ yearEnd: "" }), ps.hasActual({ yearEnd: -100 })], [false, true, false, true]));
  it("実績を消すと控除の額が消え、実績のメモは見込みに戻る（ほかのメモは残す）", () => { const r = { ...src }, m = { ym: "2026-12", health: 1, note: "時短" }; ps.clearActual(r); ps.clearActual(m); eq([r.health, r.incomeTax, r.yearEnd, r.note, r.gross, m.note], [undefined, undefined, undefined, "見込み", 320000, "時短"]); });
  it("新しい賞与はその年の 12月の見込み", () => eq(ps.newBonus("bn", 2027), { id: "bn", ym: "2027-12", kind: "賞与", gross: 0, commute: 0, note: "見込み" }));
  it("立替費は手取りの計算のための額で、保険料・税金の計算には入らない", () => { const S = { healthRate: 5, pensionRate: 9.15, employRate: 0.5 }; const x = salaryRow({ ym: "2026-11", kind: "給与", gross: 400000 }, S, D.ref), y = salaryRow({ ym: "2026-11", kind: "給与", gross: 400000, reimburse: 5000 }, S, D.ref); eq([y.reimburse, y.social === x.social, y.incomeTax === x.incomeTax], [5000, true, true]); });
});

/* ---------- 年の計算（computeAll） ---------- */
describe("給与明細の全体から年の計算（payrollYear）", () => {
  const R = computeAll(D);
  const byYm2 = (ym, kind) => { const r = D.salary.rows.filter(x => x.ym === ym && x.kind === kind)[0]; return R.rows[r.id]; };
  const byYm = ym => byYm2(ym, "給与");
  describe("定時決定（4〜6月の平均で 10月支給分から）", () => {
    it("定時決定 2027-01 は 2026年4〜6月（400,000）から", () => eq(byYm("2027-01").std, 410000));
    it("定時決定 2027-09 は 4月に昇給しても同じ", () => eq(byYm("2027-09").std, 410000));
    it("定時決定 2027-10 は 2027年4〜6月（500,000）から", () => eq(byYm("2027-10").std, 500000));
  });
  describe("税金タブの年額: 給与タブの値と手入力のどちらを使うか", () => {
    const yr = (months, inp) => {
      const rows = []; for (let m = 1; m <= months; m++) rows.push({ id: "p" + m, ym: "2026-" + (m < 10 ? "0" : "") + m, kind: "給与", gross: 300000, residentTax: 1000 });
      rows.push({ id: "pb", ym: "2026-06", kind: "賞与", gross: 100000 });
      const r = computeAll({ salary: { settings: D.salary.settings, rows }, ref: D.ref, tax: { years: { 2026: inp }, resident: [Object.assign({ from: 2024 }, rs)] } });
      return { salary: r.tax[2026].salary, paid: r.tax[2026].residentPaid, months: r.auto[2026].months, f: r.inputs[2026].from };
    };
    it("年額: 12 か月分そろえば、手入力があっても給与タブの額", () => { const full = yr(12, { salary: 5000000, residentPaid: 99 }); eq([full.salary, full.f.salary.locked, full.paid, full.f.residentPaid.locked].join(), [3700000, true, 12000, true].join()); });
    it("年額: 賞与は月数に数えず、そろわない年の手入力は残す", () => { const part = yr(11, { salary: 5000000 }); eq([part.months, part.salary, part.f.salary.locked, part.f.social.locked].join(), [11, 5000000, false, true].join()); });
    it("年額: そろわない年でも、手入力が無ければ給与タブの額", () => eq([yr(3, {}).salary, yr(3, {}).f.salary.locked].join(), [1000000, true].join()));
  });
  // 分からない月（2026年 1〜6月）の住民税を、2月と 6月に入れた家計簿
  const filled = () => { const DK = structuredClone(D); DK.salary.rows.forEach(r => { if (r.ym === "2026-02") r.residentTax = 9000; if (r.ym === "2026-06") r.residentTax = 20500; }); return { DK, RK: computeAll(DK) }; };
  describe("住民税: 過去のデータから出せれば表示、出せなければ入力", () => {
    const at = (R, D, ym) => { const c = R.rows[D.salary.rows.find(r => r.ym === ym && r.kind === "給与").id]; return [c.residentTax, !!c.residentUnknown, !!c.residentInput]; };
    it("前の年の所得も、同じ年度の実額も無い月は入力", () => eq(["2026-01", "2026-06", "2026-07", "2026-08", "2027-01", "2027-06"].map(m => at(R, D, m)),
      [[0, true, true], [0, true, true], [20000, false, true], [20000, false, false], [20000, false, false], [R.tax[2026].residentFirst, false, false]]));
    it("1 か月入れると、同じ年度の月は表示になる（6月は別）", () => { const { DK, RK } = filled(); eq(["2026-01", "2026-06"].map(m => at(RK, DK, m)), [[9000, false, false], [20500, false, true]]); });
    it("分からない月があれば、払った額と可処分所得を出さず（0 円として足さない）、足りない所得の年を返す", () =>
      eq([R.tax[2026].disposable, R.inputs[2026].from.residentPaid, R.tax[2026].residentNeeds], [null, { auto: null, locked: false }, [2024, 2025]]));
    it("12 か月分そろえば、払った額を表示する", () => { const { RK } = filled(); eq([RK.tax[2026].residentPaid, RK.inputs[2026].from.residentPaid.locked], [9000 * 5 + 20500 + 20000 * 6, true]); });
    const past = () => { const d = structuredClone(D); d.salary.rows = d.salary.rows.filter(r => r.ym > "2027"); Object.assign(d.tax.years, { 2024: { salary: 4000000 }, 2025: { salary: 4200000, social: 600000 }, 2026: { salary: 4500000 } }); return d; };
    it("明細が無くても、前の 2 年の所得から表示する", () => { const r = computeAll(past()); eq([r.tax[2026].residentPaid, r.inputs[2026].from.residentPaid.locked], [r.tax[2024].residentMonthly * 5 + r.tax[2025].residentFirst + r.tax[2025].residentMonthly * 6, true]); });
    it("明細の無い年に入れてある額は残す", () => { const d = past(); d.tax.years[2026].residentPaid = 111111; eq(computeAll(d).tax[2026].residentPaid, 111111); });
    it("前の年の明細が途中までなら、目安を見せて入力もできる", () => { const d = structuredClone(D); d.salary.rows = d.salary.rows.filter(r => r.ym >= "2026-10"); const r = computeAll(d); eq([at(r, d, "2027-07"), r.inputs[2027].from.residentPaid.locked], [[r.tax[2026].residentMonthly, false, true], false]); });
    it("✓ で、分からない住民税を 0 で固めない", () => { const row = { id: "x" }; ps.confirmAsActual(row, R.rows[D.salary.rows.find(r => r.ym === "2026-01").id]); eq(["residentTax" in row, row.note], [false, "実績"]); });
    it("計算で出せずに入力した住民税だけの行は、実績のある行に数えない", () => eq([ps.hasActual({ residentTax: 5 }, { residentInput: true }), ps.hasActual({ residentTax: 5 })], [false, true]));
  });
  describe("住民税: 同じ年度の実額を残りの月に引き継ぐ", () => {
    it("2027-01 の住民税は 2026年度の実額（2026-07 に入れた 20,000）", () => eq(byYm("2027-01").residentTax, 20000));
    it("2027-05 も 20,000", () => eq(byYm("2027-05").residentTax, 20000));
    it("2027-06 は 2027年度（2026年の所得から計算）の初月", () => eq(byYm("2027-06").residentTax, R.tax[2026].residentFirst));
    it("前の年の税金が分からない月は、住民税が分からない印を付ける", () => { const r = computeAll({ salary: { settings: D.salary.settings, rows: [{ id: "x", ym: "2030-03", kind: "給与", gross: 300000 }] }, ref: D.ref, tax: { years: {}, resident: [rs] } }); eq([r.rows.x.residentTax, r.rows.x.residentUnknown], [0, true]); });
  });
  describe("賞与と表の切り替え", () => {
    it("2027-07 賞与は前月（2027-06）の給与で率を引く", () => eq(byYm2("2027-07", "賞与").bonusRate, bonusTax(D.ref, "2027-07", 1, byYm("2027-06").taxable, 0).rate));
    it("2027-01 給与は令和9年分の表", () => eq(byYm("2027-01").incomeTax, withholding(D.ref.withholding2027, byYm("2027-01").taxable, 0)));
  });
  describe("手取りと可処分所得", () => {
    // 明細が 12 か月そろった年は、手取りの合計（通勤手当を除く）と一致する
    it("2026 可処分所得 = 手取りの合計 − 通勤手当（住民税が 12 か月分分かる年）", () => { const { DK, RK } = filled(); let net2026 = 0; DK.salary.rows.forEach(r => { if (r.ym.slice(0, 4) === "2026") net2026 += RK.rows[r.id].net - RK.rows[r.id].commute; }); eq(RK.tax[2026].disposable, net2026); });
    // 立替費は手取りにだけ足され、保険料・税金・ほかの月は変わらない
    it("立替費: 手取りにだけ足される", () => {
      const D2 = JSON.parse(JSON.stringify(D)), r = D2.salary.rows.find(r => r.ym === "2026-05" && r.kind === "給与"); r.reimburse = 12345;
      const R2 = computeAll(D2), diff = Object.keys(R.rows).flatMap(id => Object.keys(R.rows[id]).filter(k => JSON.stringify(R.rows[id][k]) !== JSON.stringify(R2.rows[id][k])).map(k => [id === r.id, k, R2.rows[id][k] - R.rows[id][k]]));
      eq([JSON.stringify(diff.sort()), JSON.stringify(R2.tax) === JSON.stringify(R.tax)].join(), [JSON.stringify([[true, "net", 12345], [true, "reimburse", 12345]]), true].join());
    });
    it("12月の給与で年末調整を精算し、手入力があればそれを使う", () => {
      const base = { settings: D.salary.settings, rows: [{ id: "d", ym: "2026-12", kind: "給与", gross: 300000 }, ...Array.from({ length: 11 }, (_, i) => ({ id: "m" + i, ym: `2026-${String(i + 1).padStart(2, "0")}`, kind: "給与", gross: 300000 }))] }, tax = { years: { 2026: {} }, resident: [rs] };
      const auto = computeAll({ salary: base, ref: D.ref, tax }), manual = computeAll({ salary: { ...base, rows: [{ ...base.rows[0], yearEnd: 777 }, ...base.rows.slice(1)] }, ref: D.ref, tax });
      eq([auto.rows.d.yearEnd === auto.tax[2026].yearEnd, auto.rows.d.auto.yearEnd, manual.rows.d.yearEnd, manual.rows.d.auto.yearEnd], [true, true, 777, undefined]);
    });
  });
});

/* ---------- 年の計算: そろわない年・同じ月の 2 件・自分で納める保険料 ---------- */
describe("年の計算の例外（payrollYear・annualInputs）", () => {
  const pay = (id, ym, o) => ({ id, ym, kind: "給与", gross: 400000, ...o }), ymOf = m => `2026-${String(m).padStart(2, "0")}`;
  const run = (rows, years = {}, settings = D.salary.settings, resident = [{ from: 2000, ...rs }]) => computeAll({ salary: { settings, rows }, ref: D.ref, tax: { years, resident } });
  const KK = { healthKind: "協会けんぽ", healthPref: "東京都" }, full = (o = {}) => Array.from({ length: 12 }, (_, i) => pay("p" + (i + 1), ymOf(i + 1), o));
  describe("10〜12月の明細だけの年", () => {
    const rows = [10, 11, 12].map(m => pay("p" + m, ymOf(m)));
    it("明細の合計を年額とみなした年末調整を、手取りに入れない。年額は手でも入れられる", () => { const r = run(rows), f = r.inputs[2026].from; eq([r.rows.p12.yearEnd, r.rows.p12.yearEndUnknown, f.salary.locked, f.salary.auto, r.tax[2026].salary], [0, true, false, 1200000, 1200000]); });
    it("源泉徴収票の年額を入れても精算しない（票の税額は年末調整のあとの額）。給与明細の額を入れれば使う", () => { const r = run(rows, { 2026: { salary: 4800000, social: 700000, withheld: 130000 } }); const r2 = run([...rows.slice(0, 2), pay("p12", "2026-12", { yearEnd: 5000 })]); eq([r.rows.p12.yearEnd, r.rows.p12.yearEndUnknown, r2.rows.p12.yearEnd, r2.rows.p12.yearEndUnknown], [0, true, 5000, undefined]); });
    it("同じ月の 2 件めを 0 で確定したあと、1 件めを自動計算に戻しても、1 件めで引く", () => { const r = run([pay("x", "2026-08", { gross: 50000, health: 0, pension: 0, residentTax: 0, others: ["health", "residentTax", "yearEnd"] }), pay("a", "2026-08")], {}, KK); eq([r.rows.a.health > 0, r.rows.a.pension > 0, r.rows.x.health], [true, true, 0]); });
    it("1 件めを 0 のまま確定しても（国民健康保険）・0 と書いても、2 件めの額は変わらない", () => {
      const rows = [pay("a", "2026-12"), pay("x", "2026-12", { gross: 150000 })], NH = { healthKind: "国民健康保険・国民年金" }, before = run(rows, {}, NH);
      ps.confirmAsActual(rows[0], before.rows.a); const after = run(rows, {}, NH); eq([after.rows.x.net, after.rows.a.net, "others" in rows[0]], [before.rows.x.net, before.rows.a.net, false]);
      const zero = run([...full({}).slice(0, 11), pay("a", "2026-12", { yearEnd: 0, residentTax: 0 }), pay("x", "2026-12", { gross: 50000 })], { 2025: { salary: 5000000 } }, KK); eq([zero.rows.x.yearEnd, zero.rows.x.residentTax], [0, 0]);
      ps.confirmAsActual(rows[1], after.rows.x); eq(rows[1].others, ["health", "residentTax", "yearEnd"]); ps.clearActual(rows[1]); eq("others" in rows[1], false);
    });
    it("✓ で、分からない年末調整を 0 で固めない", () => { const row = {}; ps.confirmAsActual(row, run(rows).rows.p12); eq("yearEnd" in row, false); });
    it("12月の給与がまだ無い年は、これまでどおり明細の合計で固定", () => eq(run(rows.slice(0, 2)).inputs[2026].from.salary.locked, true));
  });
  describe("同じ月の給与 2 件", () => {
    const one = run(full(), {}, KK), two = run([...full(), pay("x", "2026-12", { gross: 50000 })], {}, KK);
    it("保険料・住民税・年末調整は 1 件だけ。所得税は月の合計にかけた額との差", () => eq([two.rows.x.health, two.rows.x.pension, two.rows.x.child, two.rows.x.residentTax, two.rows.x.yearEnd, two.rows.p12.health, two.rows.p12.yearEnd === two.tax[2026].yearEnd, two.rows.p12.incomeTax + two.rows.x.incomeTax === withholding(D.ref.withholding, two.rows.p12.taxable + two.rows.x.taxable, 0)],
      [0, 0, 0, 0, 0, one.rows.p12.health, true, true]));
    it("2 件めを確定しても、1 件めの控除は変わらない", () => { const rows = [...full(), pay("x", "2026-12", { gross: 50000 })]; ps.confirmAsActual(rows[12], two.rows.x); const r = run(rows, {}, KK); eq([r.rows.p12.net, r.rows.x.net], [two.rows.p12.net, two.rows.x.net]); });
    it("住民税の実額が 2 件めにあれば、そちらで引く", () => { const r = run([...full(), pay("x", "2026-08", { gross: 50000, residentTax: 9000 })], { 2025: { salary: 5000000 } }, KK); eq([r.rows.p8.residentTax, r.rows.x.residentTax], [0, 9000]); });
    it("定時決定・賞与の率は、月の合計から", () => { const r = run([...full({ gross: 200000 }), pay("x", "2026-04", { gross: 300000 }), { id: "b", ym: "2026-05", kind: "賞与", gross: 100000 }], {}, KK); eq([r.rows.p10.std, r.rows.b.bonusRate], [300000, bonusTax(D.ref, "2026-05", 1, r.rows.p4.taxable + r.rows.x.taxable, 0).rate]); });
  });
  it("健康保険の標準賞与額は、4月〜翌3月の累計 573万まで", () => {
    const b = (id, ym, gross) => ({ id, ym, kind: "賞与", gross }), r = run([b("c", "2027-04", 1000000), b("b", "2026-12", 2000000), b("a", "2026-06", 5000000)], {}, KK);
    eq([r.rows.a.health, r.rows.b.health, r.rows.b.child, r.rows.c.health], [246250, Math.floor(730000 * 4.925 / 100), Math.floor(730000 * 0.115 / 100), 49250]);
  });
  describe("国民健康保険・国民年金", () => {
    const NH = { healthKind: "国民健康保険・国民年金" }, s = (rows, inp) => { const r = run(rows, { 2026: inp }, NH); return [r.tax[2026].social, r.inputs[2026].from.social]; };
    it("社会保険料の年額を入れられる。空なら給与から引いた雇用保険の額", () => { const a = run(full(), {}, NH).auto[2026].social; eq([s(full(), { social: 400000 }), s(full(), {})], [[400000, { auto: a, locked: false, own: true }], [a, { auto: a, locked: false, own: true }]]); });
    it("会社の保険料を引いた明細のある年は、給与タブの額のまま", () => eq(s(full({ health: 20000, pension: 30000 }), { social: 400000 })[1].locked, true));
  });
});

/* ---------- 年額の入力 ---------- */
describe("税金タブの年額の入力（annualInputs）", () => {
  it("給与タブから出る項目は、給与収入・社会保険料・源泉徴収税額", () => eq(FROM_PAYROLL, ["salary", "social", "withheld"]));
  it("自動の額があり、手入力が無いか 12 か月そろっていれば、自動の額を使う", () => eq([annualInput("", 100, false), annualInput(50, 100, true), annualInput(50, 100, false), annualInput(50, null, true), annualInput(undefined, undefined, true)],
    [{ auto: 100, locked: true }, { auto: 100, locked: true }, { auto: 100, locked: false }, { auto: null, locked: false }, { auto: null, locked: false }]));
  it("自動の額を使う項目は、計算に渡す入力から手入力を外す（元の入力は変えない）", () => {
    const inp = { salary: 5000000, social: 1, furusato: 30000 }, r = resolveInputs(inp, { salary: 3600000, social: 500000, withheld: 0, months: 11 });
    eq([r.inp, r.from.salary.locked, r.from.social.locked, r.from.withheld.locked, inp.salary], [{ salary: 5000000, social: 1, furusato: 30000 }, false, false, true, 5000000]);
  });
  it("給与タブの集計が無ければ、すべて手入力", () => eq(resolveInputs({ salary: 1 }, null).from, { salary: { auto: null, locked: false }, social: { auto: null, locked: false }, withheld: { auto: null, locked: false } }));
});

/* ---------- 手取り → 収支概要 ---------- */
describe("手取りを収支概要へ反映（netPayReflection）", () => {
  const O2 = { year: 2026, incomes: [{ name: "給与", values: { "2026-11-27": 300000 } }] };
  const srows = [{ id: "a", ym: "2026-11", kind: "給与" }, { id: "b", ym: "2026-12", kind: "給与" }, { id: "c", ym: "2026-12", kind: "賞与" }, { id: "d", ym: "2025-12", kind: "給与" }];
  const computed = { rows: { a: { net: 300000 }, b: { net: 350000 }, c: { net: 200000 }, d: { net: 1 } } };
  it("違う所だけ・賞与は翌月10日・別の年の給与は入れない", () => eq(planNetPayReflection(O2, srows, computed), [["給与", "2026-12-27", 350000], ["ボーナス", "2027-01-10", 200000]]));
  it("前の年の 12月の賞与は、その年の 1/10 の欄に入れる", () => eq(planNetPayReflection({ year: 2026, incomes: [] }, [{ id: "c", ym: "2025-12", kind: "賞与" }], { rows: { c: { net: 9 } } }), [["ボーナス", "2026-01-10", 9]]));
  it("同じ月の賞与 2 回・給与 2 件は、足し合わせて 1 つの欄に入れる", () => eq(planNetPayReflection({ year: 2026, incomes: [] }, [...srows.slice(0, 3), { id: "a", ym: "2026-12", kind: "給与" }, { id: "b", ym: "2026-12", kind: "賞与" }], computed), [["給与", "2026-11-27", 300000], ["給与", "2026-12-27", 650000], ["ボーナス", "2027-01-10", 550000]]));
  it("今の値: 行や欄が無ければ null", () => eq([currentValue(O2, "給与", "2026-11-27"), currentValue(O2, "給与", "2026-12-27"), currentValue(O2, "ボーナス", "2026-12-27")], [300000, null, null]));
});

await done();
