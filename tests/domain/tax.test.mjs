// domain/tax（税金: 所得税・住民税・年の税額・可処分所得・障害者控除・家族などの控除・自治体・源泉徴収票の読み取り）の仕様:  node tests/domain/tax.test.mjs
// 期待値は国税庁・地方税法の規定から手計算したもの。slip-items.json は、国税庁の様式に架空の値を入れた PDF から取り出した文字と位置 [文字, x, y, 幅]
// ほかの層（application・infrastructure・ui）は読まない
import { spec, fixture } from "../lib/spec.mjs";
import * as IT from "../../public/domain/tax/incomeTax.js";
import * as RT from "../../public/domain/tax/residentTax.js";
import { taxYear, residentExempt } from "../../public/domain/tax/annualTax.js";
import { residentPaidInYear, disposableIncome } from "../../public/domain/tax/disposableIncome.js";
import { disabilityDeduction, setFetchedDisability, DISABILITY_KINDS } from "../../public/domain/tax/disability.js";
import { personalDeductions, setFetchedRates } from "../../public/domain/tax/personalDeductions.js";
import * as M from "../../public/domain/tax/municipalities.js";
import * as MD from "../../public/domain/tax/municipalityData.js";
import { MUNICIPALITIES as ML } from "../../public/domain/tax/municipalityList.js";
import * as S from "../../public/domain/tax/withholdingSlip.js";

const { describe, it, eq, done } = spec("domain/tax");
const C = { ...IT, ...RT, taxYear, residentPaidInYear, disposableIncome, disabilityDeduction, personalDeductions };
const J = x => JSON.stringify(x);
// 取った値は、その確認の中だけで使い、終わったら組み込みの値に戻す
const using = (set, v, fn) => { set(v); try { return fn(); } finally { set(null); } };
const rs = { cityRate: 8, prefRate: 2, designated: true, flatCity: 3500, flatPref: 1500 };

/* ---------- 所得税 ---------- */
describe("所得税（incomeTax）", () => {
  describe("給与所得控除後の金額（所得税法 別表第五の 4,000円刻みを含む）", () => {
    it("給与所得 2024 1,618,000", () => eq(C.kyuyoShotoku(1618000, 2024), 1068000));
    it("給与所得 2024 1,625,000（別表第五）", () => eq(C.kyuyoShotoku(1625000, 2024), 1074000));
    it("給与所得 2024 1,628,000", () => eq(C.kyuyoShotoku(1628000, 2024), 1076800));
    it("給与所得 2024 1,800,000", () => eq(C.kyuyoShotoku(1800000, 2024), 1180000));
    it("給与所得 2024 3,600,000", () => eq(C.kyuyoShotoku(3600000, 2024), 2440000));
    it("給与所得 2024 6,600,000", () => eq(C.kyuyoShotoku(6600000, 2024), 4840000));
    it("給与所得 2024 8,500,000", () => eq(C.kyuyoShotoku(8500000, 2024), 6550000));
    it("給与所得 2024 10,000,000", () => eq(C.kyuyoShotoku(10000000, 2024), 8050000));
    it("給与所得 2025 1,900,000（最低65万）", () => eq(C.kyuyoShotoku(1900000, 2025), 1250000));
    it("給与所得 2026 1,000,000（最低74万）", () => eq(C.kyuyoShotoku(1000000, 2026), 260000));
    it("給与所得 2026 2,200,000（74万と30%+8万が一致）", () => eq(C.kyuyoShotoku(2200000, 2026), 1460000));
    it("給与所得 2026 5,000,000", () => eq(C.kyuyoShotoku(5000000, 2026), 3560000));
    it("給与所得 2025 6,000,000", () => eq(C.kyuyoShotoku(6000000, 2025), 4360000));
    it("給与が 0・空・マイナスなら 0", () => eq([C.kyuyoShotoku(0, 2026), C.kyuyoShotoku(null, 2026), C.kyuyoShotoku(-1, 2026)], [0, 0, 0]));
    it("最低保障額だけを引く範囲は 4,000円刻みにしない（2025年 190万・2026年 219.1万・住民税 202.6万まで）", () => eq([C.kyuyoShotoku(1899999, 2025), C.kyuyoShotoku(2190999, 2026), C.kyuyoShotoku(2025999, 2026, true)], [1249999, 1450999, 1335999]));
    it("その上の、式どおりにならない所（国税庁 No.1410・別表第五）", () => eq([2191000, 2193000, 2199999].map(x => C.kyuyoShotoku(x, 2026)).concat([2026000, 2031999, 2032000, 2036000].map(x => C.kyuyoShotoku(x, 2026, true))), [1451000, 1453000, 1456000, 1336000, 1338000, 1342000, 1345200]));
    it("最低保障額より少ない給与は 0", () => eq(C.kyuyoShotoku(700000, 2026), 0));
    it("住民税の最低保障額は 2026年分から 69万", () => eq([C.kyuyoShotoku(1000000, 2026, true), C.kyuyoShotoku(1000000, 2025, true)], [310000, 350000]));
  });
  describe("基礎控除（所得税）", () => {
    it("基礎控除 2024", () => eq(C.basicIT(2024, 4000000), 480000));
    it("基礎控除 2025 132万以下", () => eq(C.basicIT(2025, 1000000), 950000));
    it("基礎控除 2025 336万以下", () => eq(C.basicIT(2025, 3000000), 880000));
    it("基礎控除 2025 489万以下", () => eq(C.basicIT(2025, 4360000), 680000));
    it("基礎控除 2025 655万以下", () => eq(C.basicIT(2025, 6000000), 630000));
    it("基礎控除 2025 655万超", () => eq(C.basicIT(2025, 7000000), 580000));
    it("基礎控除 2026 489万以下", () => eq(C.basicIT(2026, 3560000), 1040000));
    it("基礎控除 2026 655万以下", () => eq(C.basicIT(2026, 5000000), 670000));
    it("基礎控除 2026 655万超", () => eq(C.basicIT(2026, 7000000), 620000));
    it("基礎控除 2028 132万以下は 99万", () => eq(C.basicIT(2028, 1000000) + "," + C.basicIT(2028, 2000000), "990000,620000"));
    it("合計所得 2,350万超は 48万、2,400万超から段階的に減り、2,500万超は 0", () => eq([23500001, 24000001, 24500001, 25000001].map(t => C.basicIT(2026, t)), [480000, 320000, 160000, 0]));
    it("境目の額ちょうどは下の段（以下）", () => eq([C.basicIT(2025, 1320000), C.basicIT(2026, 4890000), C.basicIT(2026, 6550000)], [950000, 1040000, 670000]));
  });
  describe("生命保険料控除（新制度）", () => {
    it("生保 所得税 2万", () => eq(C.lifeIT(20000), 20000));
    it("生保 所得税 3万", () => eq(C.lifeIT(30000), 25000));
    it("生保 所得税 6万", () => eq(C.lifeIT(60000), 35000));
    it("生保 所得税 10万", () => eq(C.lifeIT(100000), 40000));
    it("生保 住民税 1.2万", () => eq(C.lifeRT(12000), 12000));
    it("生保 住民税 2万", () => eq(C.lifeRT(20000), 16000));
    it("生保 住民税 4万", () => eq(C.lifeRT(40000), 24000));
    it("生保 住民税 6万", () => eq(C.lifeRT(60000), 28000));
    it("保険料が空なら 0、上限は所得税 4万・住民税 2.8万", () => eq([C.lifeIT(undefined), C.lifeRT(""), C.lifeIT(1e7), C.lifeRT(1e7)], [0, 0, 40000, 28000]));
    it("3 区分の合計の上限は 12万、地震保険料控除の上限は 5万", () => eq([C.lifeMaxIT(2026), C.quakeMaxIT(2026)], [120000, 50000]));
  });
  describe("所得税額（復興特別所得税 2.1% 込み、100円未満切り捨て）", () => {
    it("所得税 1,949,000", () => eq(C.incomeTax(1949000), 99400));
    it("所得税 3,000,000", () => eq(C.incomeTax(3000000), 206700));
    // 2,500,000×10% − 97,500 = 152,500 × 1.021 = 155,702 → 155,700
    it("所得税 2,500,000", () => eq(C.incomeTax(2500000), 155700));
    // 7,000,000×23% − 636,000 = 974,000 × 1.021 = 994,454 → 994,400
    it("所得税 7,000,000", () => eq(C.incomeTax(7000000), 994400));
    it("課税所得が 0 以下なら 0", () => eq([C.incomeTax(0), C.incomeTax(-1000)], [0, 0]));
    it("税率表の最後は 4,000万円以上の 45%", () => eq([C.bracket(39999000)[1], C.bracket(40000000)[1], C.bracket(1e12)[1]], [40, 45, 45]));
  });
  describe("取った税率（国税庁）: from の年からだけ差し替え、前の年と住民税の控除は組み込みの値のまま", () => {
    const FI = { bracket: { from: 2027, rows: [[1949000, 6, 0], [3299000, 10, 0], [6949000, 20, 0], [8999000, 23, 0], [null, 50, 0]] },
      basic: { from: 2027, years: [[2027, [[5000000, 1100000], [25000000, 600000]]], [2029, [[25000000, 700000]]]] },
      salaryMin: { from: 2027, years: { 2027: 800000 }, onward: [2029, 850000] },
      life: { from: 2027, rows: [[30000, 1, 0], [60000, 0.5, 15000], [120000, 0.25, 30000]], max: 60000, total: 150000 }, quake: { from: 2027, value: 70000 } };
    const withFI = fn => using(IT.setFetchedIncomeTax, FI, fn);
    it("取った税率表", () => withFI(() => eq(J([C.incomeTax(1000000, 2026), C.incomeTax(1000000, 2027), C.bracket(99000000, 2027)[1]]), J([51000, 61200, 50]))));
    it("取った基礎控除", () => withFI(() => eq(J([2026, 2027, 2028, 2029].map(y => C.basicIT(y, 4000000)).concat(C.basicIT(2027, 25000001))), J([1040000, 1100000, 1100000, 700000, 0]))));
    it("取った給与所得控除の最低額（住民税は変えない・年分の無い年は組み込み）", () => withFI(() => eq(J([C.kyuyoShotoku(1500000, 2026), C.kyuyoShotoku(1500000, 2027), C.kyuyoShotoku(1500000, 2027, true), C.kyuyoShotoku(1500000, 2028), C.kyuyoShotoku(1500000, 2029)]), J([760000, 700000, 810000, 810000, 650000]))));
    it("取った生命保険料・地震保険料控除", () => withFI(() => eq(J([C.lifeIT(100000, 2026), C.lifeIT(100000, 2027), C.lifeIT(130000, 2027), C.lifeMaxIT(2027), C.quakeMaxIT(2026), C.quakeMaxIT(2027)]), J([40000, 55000, 60000, 150000, 50000, 70000]))));
    it("形のおかしい税率は使わない", () => using(IT.setFetchedIncomeTax, { bracket: { from: 2020 }, basic: "x" }, () => eq(J([C.incomeTax(1000000, 2027), C.basicIT(2027, 4000000)]), J([51000, 1040000]))));
    it("null で組み込みの税率に戻る", () => { withFI(() => {}); eq([C.incomeTax(1000000, 2027), C.quakeMaxIT(2027)], [51000, 50000]); });
  });
});

/* ---------- 住民税と年の税額 ---------- */
describe("住民税と年の税額（residentTax・annualTax）", () => {
  // 住民税（2025年の所得 → 2026年度）。手計算
  const inp = { salary: 6000000, social: 900000, lifeKaigo: 40000, furusato: 0 };
  const withF = f => ({ ...inp, furusato: f });
  const t = taxYear(2025, inp, null, rs);
  describe("所得割・調整控除・均等割", () => {
    // 給与所得 4,360,000 − (900,000 + 24,000 + 430,000) = 3,006,000
    it("住民税 課税所得", () => eq(t.taxableRT, 3006000));
    it("住民税 市 所得割前 8%", () => eq(t.preCity, 240480));
    it("住民税 県 所得割前 2%", () => eq(t.prePref, 60120));
    it("調整控除 市（指定都市 4%）", () => eq(t.adjCity, 2000));
    it("調整控除 県（1%）", () => eq(t.adjPref, 500));
    // 238,480 → 238,400、59,620 → 59,600、均等割 5,000
    it("住民税 合計（寄附なし）", () => eq(t.resident, 238400 + 59600 + 5000));
    const big = taxYear(2026, { salary: 30000000, social: 0, withheld: 0 }, null, rs);
    it("合計所得 2,500万超は調整控除なし", () => eq(big.adjCity + big.adjPref, 0));
    it("一般の市町村は、調整控除を市 6:県 4 で分ける", () => { const g = taxYear(2025, inp, null, { ...rs, designated: false, cityRate: 6, prefRate: 4 }); eq([g.adjCity, g.adjPref], [1500, 1000]); });
    it("基礎控除（住民税）は 43万、2,400万超から段階的に減り、2,500万超は 0", () => eq([24000000, 24000001, 24500001, 25000001].map(RT.basicRT), [430000, 290000, 150000, 0]));
  });
  describe("ふるさと納税（ワンストップ特例）", () => {
    // ふるさと納税 70,000（ワンストップ）: 所得税率 10% → 控除合計は 寄附−2,000 にほぼ一致
    it("ふるさと 70,000 の控除が 68,000 ±200 に収まる", () => { const t2 = taxYear(2025, withF(70000), null, rs); const credited = (t.wariCity + t.wariPref) - (t2.wariCity + t2.wariPref); eq(Math.abs(credited - 68000) <= 200, true); });
    it("ふるさと 基本分 市（8%）", () => eq(Math.floor(68000 * 0.08), 5440));
    // 上限目安ちょうどなら特例分が 2 割の上限に届かない、上限 + 1 万円なら届く
    it("上限目安までは全額控除", () => { const lim = t.furusatoLimit, t3 = taxYear(2025, withF(lim), null, rs); eq(Math.abs((t.wariCity + t.wariPref) - (t3.wariCity + t3.wariPref) - (lim - 2000)) <= 200, true); });
    it("上限目安を超えると全額は控除されない", () => { const lim = t.furusatoLimit, t4 = taxYear(2025, withF(lim + 10000), null, rs); eq((t.wariCity + t.wariPref) - (t4.wariCity + t4.wariPref) < lim + 10000 - 2000 - 1000, true); });
    it("寄附が 2,000円以下なら控除は 0", () => { const t5 = taxYear(2025, withF(2000), null, rs); eq([t5.furuCity, t5.furuPref, t5.resident === t.resident], [0, 0, true]); });
  });
  describe("月額（100円未満は 6月にまとめる）", () => {
    // 303,000 ÷ 12 = 25,250 → 月 25,200、6月は残り 303,000 − 25,200×11 = 25,800
    it("住民税 月額", () => eq(t.residentMonthly, 25200));
    it("住民税 6月", () => eq(t.residentFirst, 25800));
    const t5 = taxYear(2025, withF(70000), null, rs);
    it("住民税 月額（端数あり）", () => eq(t5.residentMonthly, Math.floor(t5.resident / 12 / 100) * 100));
    it("住民税 6月（端数あり）", () => eq(t5.residentFirst + t5.residentMonthly * 11, t5.resident));
  });
  describe("所得税と年末調整", () => {
    it("給与収入が分からなければ計算しない（null）", () => eq([taxYear(2026, {}, null, rs), taxYear(2026, { salary: "" }, null, rs)], [null, null]));
    it("自治体の税率・均等割の欄が空なら、標準の率・額で計算する（NaN にしない）", () => { const i = { salary: 5000000, social: 700000, withheld: 0 }; eq([taxYear(2026, i, null, {}).resident, taxYear(2026, i, null, { designated: true, cityRate: "" }).resident], [taxYear(2026, i, null, M.standardResidentSetting(2027)).resident, taxYear(2026, i, null, M.standardResidentSetting(2027, true)).resident]); });
    it("手入力が無ければ給与タブの年額を使う", () => { const r = taxYear(2026, {}, { salary: 5000000, social: 700000, withheld: 100000 }, rs); eq([r.salary, r.social, r.withheld], [5000000, 700000, 100000]); });
    it("年末調整は源泉徴収税額 − 年税額（プラスなら還付）", () => { const r = taxYear(2026, { salary: 5000000, social: 700000, withheld: 100000 }, null, rs); eq([r.incomeTax, r.yearEnd], [92900, 100000 - 92900]); });
    it("地震保険料控除は所得税 5万・住民税 2.5万が上限", () => { const r = taxYear(2026, { salary: 5000000, social: 0, quake: 80000 }, null, rs); eq([r.quakeIT, r.quakeRT], [50000, 25000]); });
  });
  describe("住民税の非課税", () => {
    const ex = (salary, i) => { const r = taxYear(2025, Object.assign({ salary, social: 0, withheld: 0 }, i), null, rs); return [r.exempt, r.wariCity + r.wariPref, r.flatCity + r.flatPref, r.resident]; };
    it("住民税の非課税: 単身で合計所得 45万以下は均等割も 0（給与 110万）", () => eq(J(ex(1100000)), J(["all", 0, 0, 0])));
    it("住民税の非課税: 単身で合計所得 45万を超えるとかかる（給与 111万）", () => eq(ex(1110000)[0], ""));
    it("住民税の非課税: 配偶者がいれば均等割は 35万×2＋10万＋21万＝101万まで、所得割は 113万まで", () => eq(J([ex(1650000, { spouse: "一般" })[0], ex(1700000, { spouse: "一般" })[0], ex(1800000, { spouse: "一般" })[0]]), J(["all", "wari", ""])));
    it("住民税の非課税: ひとり親は合計所得 135万以下", () => eq(J([ex(2000000, { single: "ひとり親（母）" })[0], ex(2100000, { single: "ひとり親（母）" })[0]]), J(["all", ""])));
    it("非課税の判定: 障害者などは 135万ちょうどまで、単身は 45万ちょうどまで", () => eq([residentExempt(1350000, 1, true), residentExempt(1350001, 1, true), residentExempt(450000, 1, false), residentExempt(450001, 1, false)],
      [{ flat: true, wari: true }, { flat: false, wari: false }, { flat: true, wari: true }, { flat: false, wari: false }]));
  });
  describe("住民税の自治体設定: 年度ごとに使う行", () => {
    const RL = () => [{ from: 2020, cityRate: 6 }, { from: 2028, cityRate: 8 }];
    it("その年度に使う設定の行", () => { const rl = RL(); eq(J([2019, 2020, 2027, 2028, 2030].map(f => C.residentSettingIndex(rl, f))), "[0,0,0,1,1]"); });
    it("年度から設定を足す（使っていた設定を写し、年度の順に並べる）", () => { const rl = RL(); eq(J([C.addResidentSettingFrom(rl, 2027), rl.map(r => [r.from, r.cityRate])]), "[1,[[2020,6],[2027,6],[2028,8]]]"); });
    it("いちばん先の年度から足すと最後に入る", () => { const rl = RL(); eq([C.addResidentSettingFrom(rl, 2030), rl.map(r => [r.from, r.cityRate])], [2, [[2020, 6], [2028, 8], [2030, 8]]]); });
    it("その年度の設定の行（residentSetting）", () => eq(RT.residentSetting(RL(), 2029).cityRate, 8));
  });
});

/* ---------- 可処分所得 ---------- */
describe("可処分所得（disposableIncome）", () => {
  // 住民税は暦年で 2 つの年度にまたがる: 1〜5月は前年度（2 年前の所得）、6〜12月は今年度（前年の所得）
  const lv = { 2024: { residentFirst: 1500, residentMonthly: 1000 }, 2025: { residentFirst: 2600, residentMonthly: 2000 } };
  const ty = { salary: 5000000, social: 700000, incomeTax: 120000 };
  it("住民税 明細なし 2026 = 1000×5 + 2600 + 2000×6", () => eq(C.residentPaidInYear(2026, {}, lv).amount, 5000 + 2600 + 12000));
  it("住民税 明細の月はその額", () => eq(C.residentPaidInYear(2026, { "2026-03": 0, "2026-07": 3000 }, lv).amount, 4000 + 2600 + 3000 + 10000));
  it("住民税 見込みの月数", () => eq(C.residentPaidInYear(2026, { "2026-03": 0 }, lv).estimated, 11));
  it("住民税 年度が分からない月", () => eq(C.residentPaidInYear(2025, {}, lv).missing, 5));
  it("住民税 fill=false は明細の月だけ", () => eq(C.residentPaidInYear(2026, { "2026-01": 700 }, lv, false).amount, 700));
  it("可処分所得 = 収入 − 社保 − 所得税 − 住民税", () => eq(C.disposableIncome(ty, null, { amount: 200000, estimated: 0, missing: 0 }).disposable, 3980000));
  it("可処分所得 手入力の住民税が優先", () => eq(C.disposableIncome(ty, 250000, { amount: 0, estimated: 0, missing: 12 }).disposable, 3930000));
  it("可処分所得 住民税が分からなければ null", () => eq(C.disposableIncome(ty, "", { amount: 0, estimated: 0, missing: 1 }).disposable, null));
  it("可処分所得 月平均", () => eq(C.disposableIncome(ty, null, { amount: 200000, estimated: 0, missing: 0 }).disposableMonthly, 331666));
  it("可処分所得の割合（収入が 0 なら null）・手入力なら見込みの月数は 0", () => eq([C.disposableIncome(ty, null, { amount: 200000, estimated: 3, missing: 0 }).disposableRate, C.disposableIncome({ salary: 0, social: 0, incomeTax: 0 }, 0, { amount: 0, estimated: 3, missing: 0 }).disposableRate, C.disposableIncome(ty, 1, { amount: 0, estimated: 3, missing: 0 }).residentPaidEstimated],
    [3980000 / 5000000, null, 0]));
});

/* ---------- 障害者控除 ---------- */
describe("障害者控除（本人・disability）", () => {
  it("障害者控除 一般 所得税", () => eq(C.disabilityDeduction("一般").it, 270000));
  it("障害者控除 一般 住民税", () => eq(C.disabilityDeduction("一般").rt, 260000));
  it("障害者控除 特別 所得税", () => eq(C.disabilityDeduction("特別").it, 400000));
  it("障害者控除 特別 住民税", () => eq(C.disabilityDeduction("特別").rt, 300000));
  it("障害者控除 なし", () => eq(C.disabilityDeduction("").it, 0));
  it("選べる区分は なし・一般・特別、知らない区分は控除なし", () => eq([DISABILITY_KINDS, C.disabilityDeduction("重度")], [["", "一般", "特別"], { it: 0, rt: 0, diff: 0 }]));
  // 給与 5,000,000（給与所得 3,560,000）・社保 700,000・2026年分（基礎控除 104万）
  // 所得控除 700,000 + 1,040,000 + 270,000 = 2,010,000 → 課税所得 1,550,000 → 77,500 × 1.021 → 79,100
  const dis = k => taxYear(2026, { salary: 5000000, social: 700000, withheld: 0, disability: k }, null, rs);
  it("障害者控除あり 所得控除の合計", () => eq(dis("一般").dedIT, 2010000));
  it("障害者控除あり 所得税", () => eq(dis("一般").incomeTax, 79100));
  it("障害者控除なし 所得税（1,820,000 × 5% × 1.021）", () => eq(dis("").incomeTax, 92900));
  it("住民税の所得控除は 26万増える", () => eq(dis("一般").dedRT - dis("").dedRT, 260000));
  // 給与 4,500,000・社保 700,000: 住民税の課税所得 = 3,160,000 − 700,000 − 430,000 − 260,000 = 1,770,000（200万以下）
  // 調整控除 = min(5万 + 1万, 1,770,000) × 5% = 3,000（市 8:県 2）。障害者控除なしなら 200万超で最低の 2,500
  const dis2 = k => { const r = taxYear(2026, { salary: 4500000, social: 700000, withheld: 0, disability: k }, null, rs); return r.adjCity + r.adjPref; };
  it("調整控除 障害者控除ありは人的控除差 6万", () => eq(dis2("一般"), 3000));
  it("調整控除 障害者控除なし", () => eq(dis2(""), 2500));
  it("取った障害者控除（住民税は変えない）", () => using(setFetchedDisability, { from: 2027, general: 300000, special: 450000 }, () => eq(J([C.disabilityDeduction("一般", 2026).it, C.disabilityDeduction("一般", 2027), C.disabilityDeduction("特別", 2027).it]), J([270000, { it: 300000, rt: 260000, diff: 10000 }, 450000]))));
  it("値が変わる前に取ったもの（past）は、その間の年に使い続ける", () => using(setFetchedDisability, { from: 2029, general: 320000, special: 480000, past: [{ from: 2027, general: 300000, special: 450000 }] },
    () => eq(J([2026, 2027, 2028, 2029].map(y => C.disabilityDeduction("一般", y).it)), J([270000, 300000, 300000, 320000]))));
  it("形のおかしい障害者控除の値は使わない", () => using(setFetchedDisability, { from: 2027, general: 0, special: 450000 }, () => eq(C.disabilityDeduction("特別", 2027).it, 400000)));
});

/* ---------- 家族・医療費などの控除 ---------- */
// 国税庁 No.1191・1195・1180・1170・1171・1175・1120・1135、財務省 令和8年度税制改正の大綱
describe("家族・医療費などの控除（personalDeductions）", () => {
  // 所得の年 y の所得税と、y+1 年度の住民税。本人の合計所得は給与 500万の 3,560,000
  const PD = (y, i, g) => { g = g || 3560000; return C.personalDeductions(y, i, g, g); };
  const sp = (y, s, g) => { const r = PD(y, { spouse: "一般", spouseIncome: s }, g); return [r.it.spouse, r.rt.spouse, r.diff].join(); };
  const sg = (y, k, g) => { const r = PD(y, { single: k }, g); return [r.it.single, r.rt.single, r.diff].join(); };
  const st = (y, g) => { const r = PD(y, { student: "該当" }, g); return [r.it.student, r.rt.student, r.diff].join(); };
  const depAll = () => PD(2026, { depGeneral: "1", depSpecific: "1", depElderly: "1", depParent: "1" });
  describe("配偶者控除・配偶者特別控除", () => {
    it("配偶者控除 配偶者の所得 0（所得税 38万・住民税 33万・調整控除の差 5万）", () => eq(sp(2026, 0), "380000,330000,50000"));
    it("配偶者控除 老人", () => eq(JSON.stringify([PD(2026, { spouse: "老人" }).it.spouse, PD(2026, { spouse: "老人" }).rt.spouse, PD(2026, { spouse: "老人" }).diff]), JSON.stringify([480000, 380000, 100000])));
    it("2026年分は配偶者の所得 62万まで配偶者控除（2027年度の住民税も 62万）", () => eq(sp(2026, 620000), "380000,330000,50000"));
    it("2025年分は 58万を超えると配偶者特別控除（住民税は 2026年度 58万まで）", () => eq(sp(2025, 600000), "380000,330000,0"));
    it("配偶者特別控除 配偶者の所得 100万（所得税 36万・住民税 33万・差なし）", () => eq(sp(2026, 1000000), "360000,330000,0"));
    it("配偶者特別控除 133万を超えるとなし", () => eq(sp(2026, 1340000), "0,0,0"));
    it("配偶者特別控除 133万ちょうどは 3万（住民税も 3万）", () => eq(sp(2026, 1330000), "30000,30000,0"));
    it("2025年度までは配偶者の所得 50万以上 55万未満で調整控除の差 3万", () => eq(sp(2024, 520000), "380000,330000,30000"));
    it("本人の所得 950万超 1000万以下は 3 分の 1", () => eq(sp(2026, 0, 9600000), "130000,110000,20000"));
    it("本人の所得 1000万超は配偶者の控除なし", () => eq(sp(2026, 0, 10100000), "0,0,0"));
  });
  describe("扶養控除", () => {
    it("扶養控除 一般＋19〜22歳＋70歳以上＋同居の親（所得税）", () => eq(depAll().it.dep, 380000 + 630000 + 480000 + 580000));
    it("扶養控除 住民税", () => eq(depAll().rt.dep, 330000 + 450000 + 380000 + 450000));
    it("扶養控除 調整控除の差", () => eq(depAll().diff, 50000 + 180000 + 100000 + 130000));
    it("人数は整数に切り捨て、マイナスは 0", () => eq([PD(2026, { depGeneral: "2.9" }).it.dep, PD(2026, { depGeneral: "-1" }).it.dep], [760000, 0]));
    it("非課税の判定の人数は、本人＋同一生計配偶者＋扶養親族", () => eq([PD(2026, {}).people, PD(2026, { spouse: "一般", depGeneral: "2" }).people, PD(2026, { spouse: "一般", spouseIncome: 1000000 }).people], [1, 4, 1]));
  });
  describe("寡婦・ひとり親・勤労学生", () => {
    it("ひとり親（母） 2026年分", () => eq(sg(2026, "ひとり親（母）"), "350000,300000,50000"));
    it("ひとり親（父） 2027年分は 38万（住民税は 2028年度に 33万）", () => eq(sg(2027, "ひとり親（父）"), "380000,330000,10000"));
    it("寡婦", () => eq(sg(2026, "寡婦"), "270000,260000,10000"));
    it("本人の所得 500万超は寡婦・ひとり親なし", () => eq(sg(2026, "ひとり親（母）", 5100000), "0,0,0"));
    it("勤労学生 2026年分は所得 89万まで", () => eq(st(2026, 890000), "270000,260000,10000"));
    it("勤労学生 所得 90万はなし", () => eq(st(2026, 900000), "0,0,0"));
    it("勤労学生 2024年分は 75万まで（2025年度の住民税も 75万）", () => eq(st(2024, 800000), "0,0,0"));
  });
  describe("医療費・iDeCo・特定親族", () => {
    it("医療費控除 30万 − 10万", () => eq(PD(2026, { medical: 300000 }).it.medical, 200000));
    it("医療費控除 所得 100万なら 5% の 5万を引く", () => eq(PD(2026, { medical: 300000 }, 1000000).rt.medical, 250000));
    it("医療費控除の上限 200万", () => eq(PD(2026, { medical: 5000000 }).it.medical, 2000000));
    it("医療費が 10万以下なら 0", () => eq(PD(2026, { medical: 90000 }).it.medical, 0));
    it("特定親族特別控除: 住民税は 45万で抑える（41万以下は同じ額）", () => eq(JSON.stringify([63, 51, 41].map(m => { const r = PD(2026, { relative: m * 10000 }); return [r.it.relative, r.rt.relative]; })), JSON.stringify([[630000, 450000], [510000, 450000], [410000, 410000]])));
    // 給与 500万・社保 70万・特定親族（所得税 63万）: 住民税の控除は 45万 → 2027年度の住民税は 18万 × 10% 多い
    it("特定親族特別控除 所得税は 63万・住民税は 45万だけ控除を増やす", () => { const rel = k => { const r = taxYear(2026, { salary: 5000000, social: 700000, withheld: 0, relative: k }, null, rs); return [r.dedIT, r.dedRT]; }; eq(JSON.stringify([rel(630000)[0] - rel(0)[0], rel(630000)[1] - rel(0)[1]]), JSON.stringify([630000, 450000])); });
    it("iDeCo は全額", () => eq(PD(2026, { ideco: 276000 }).rt.ideco, 276000));
    it("何も無ければ 0", () => eq(JSON.stringify([PD(2026, {}).it.total, PD(2026, {}).rt.total, PD(2026, {}).diff]), JSON.stringify([0, 0, 0])));
  });
  describe("年税額への反映", () => {
    // 年税額への反映: 給与 500万・社保 70万・2026年分。配偶者控除 38万で課税所得 1,820,000 → 1,440,000 → 72,000 × 1.021 → 73,500
    const fam = i => taxYear(2026, Object.assign({ salary: 5000000, social: 700000, withheld: 0 }, i), null, rs);
    it("配偶者控除で所得控除が 38万増える", () => eq(fam({ spouse: "一般" }).dedIT - fam({}).dedIT, 380000));
    it("配偶者控除ありの所得税", () => eq(fam({ spouse: "一般" }).incomeTax, 73500));
    it("配偶者控除で住民税の所得控除が 33万増える", () => eq(fam({ spouse: "一般" }).dedRT - fam({}).dedRT, 330000));
    // 給与 450万: 住民税の課税所得 2,030,000 − 330,000 = 1,700,000（200万以下）→ 調整控除 = (5万 + 5万) × 5% = 5,000
    const adj = i => { const r = taxYear(2026, Object.assign({ salary: 4500000, social: 700000, withheld: 0 }, i), null, rs); return r.adjCity + r.adjPref; };
    it("調整控除 配偶者控除ありは人的控除差 10万", () => eq(adj({ spouse: "一般" }), 5000));
    it("調整控除 配偶者控除なし", () => eq(adj({}), 2500));
  });
  describe("国税庁から取った値: 所得税はその年分から差し替え、住民税は所得要件だけ翌年度から", () => {
    const FR = { singleParent: { from: 2026, value: 400000 }, limit: { from: 2028, value: 700000 }, dep: { from: "x", general: 1 } };
    const withFR = fn => using(setFetchedRates, FR, fn);
    it("取った金額はその年分から", () => withFR(() => eq(JSON.stringify([sg(2025, "ひとり親（母）"), sg(2026, "ひとり親（母）")]), JSON.stringify(["350000,300000,50000", "400000,300000,50000"]))));
    // 配偶者の所得 68万: 要件 70万の年度なら配偶者控除（調整控除の差 5万）、62万の年度なら配偶者特別控除（差なし）
    it("取った所得要件は住民税では翌年度から", () => withFR(() => eq(JSON.stringify([sp(2027, 680000), sp(2028, 680000)]), JSON.stringify(["380000,330000,0", "380000,330000,50000"]))));
    it("形のおかしい値は使わない", () => withFR(() => eq(PD(2030, { depGeneral: "1" }).it.dep, 380000)));
    it("null で組み込みの値に戻る", () => { withFR(() => {}); eq(sp(2028, 680000), "380000,330000,0"); });
  });
});

/* ---------- 自治体 ---------- */
describe("自治体を選んで住民税の設定を入れる（municipalities）", () => {
  describe("自治体の税率（municipalityPreset）", () => {
    it("都道府県は 47", () => eq(MD.PREFECTURES.length, 47));
    it("政令指定都市は 20", () => eq(MD.DESIGNATED_CITIES.length, 20));
    it("一般の市町村（東京都）: 市 6%・県 4%、均等割 3,000・1,000＋森林環境税", () => eq(J(M.municipalityPreset("東京都", "", 2027)),
      J({ pref: "東京都", city: "", designated: false, cityRate: 6, prefRate: 4, flatCity: 3000, flatPref: 2000 })));
    it("指定都市（大阪市）: 市 8%・県 2%、県の森林環境税 +300", () => eq(J(M.municipalityPreset("大阪府", "大阪市", 2027)),
      J({ pref: "大阪府", city: "大阪市", designated: true, cityRate: 8, prefRate: 2, flatCity: 3000, flatPref: 2300 })));
    it("神奈川県の一般の市町村: 県の所得割 4.025%", () => eq(M.municipalityPreset("神奈川県", "鎌倉市", 2027).prefRate, 4.025));
    it("名古屋市: 市民税減税で 7.7%・2,800円", () => eq(J([M.municipalityPreset("愛知県", "名古屋市", 2027).cityRate, M.municipalityPreset("愛知県", "名古屋市", 2027).flatCity]), J([7.7, 2800])));
    it("豊岡市: 所得割 6.1%（指定都市ではない）", () => eq(J([M.municipalityPreset("兵庫県", "豊岡市", 2027).cityRate, M.municipalityPreset("兵庫県", "豊岡市", 2027).designated]), J([6.1, false])));
    it("2023年度までは森林環境税の代わりに復興特別税（市・県 500円ずつ）", () => eq(J([M.municipalityPreset("東京都", "", 2023).flatCity, M.municipalityPreset("東京都", "", 2023).flatPref]), J([3500, 1500])));
    it("同じ名前でも違う都道府県の市は一般の市町村", () => eq(M.municipalityPreset("東京都", "横浜市", 2027).designated, false));
    it("知らない都道府県は null", () => eq(M.municipalityPreset("", "", 2027), null));
    it("市区町村の名前の前後の空白は無視する", () => eq([M.municipalityPreset("大阪府", " 大阪市 ", 2027).designated, M.municipalityPreset("大阪府", " 大阪市 ", 2027).city], [true, "大阪市"]));
    it("国の森林環境税は 1,000円", () => eq(M.FOREST_TAX, 1000));
    it("自治体をまだ選んでいないときの標準（standardResidentSetting）は、上乗せの無い一般の市町村と同じ", () => {
      const { pref, city, ...tokyo } = M.municipalityPreset("東京都", "", 2027);
      eq([M.standardResidentSetting(2027), M.standardResidentSetting(2023).flatCity, M.standardResidentSetting(2023).flatPref], [tokyo, 3500, 1500]);
    });
  });
  describe("市区町村の一覧", () => {
    it("市区町村は 47 都道府県で 1,747（東京23区を含む）", () => eq(J([Object.keys(ML).length, Object.values(ML).reduce((n, v) => n + v.length, 0), ML["東京都"].indexOf("千代田区") >= 0]), J([47, 1747, true])));
    it("都道府県の名前が税率の表とそろっている", () => eq(J(Object.keys(ML)), J(M.PREF_NAMES)));
    it("指定都市・独自の税率の市が市区町村の一覧にある", () => eq(MD.DESIGNATED_CITIES.concat(MD.OTHER_CITIES).filter(c => (ML[c.pref] || []).indexOf(c.name) < 0).map(c => c.name).length, 0));
    it("その都道府県の市区町村を選べる", () => eq(J([M.citiesOf("神奈川県").slice(0, 3), M.citiesOf("神奈川県").indexOf("鎌倉市") >= 0, M.citiesOf("").length]), J([["横浜市", "川崎市", "相模原市"], true, 0])));
  });
  describe("上乗せの課税期間（presetWarnings）", () => {
    it("上乗せの課税期間が過ぎた年度は知らせる", () => eq(M.presetWarnings("広島県", "", 2027).length, 1));
    it("課税期間の中なら知らせない", () => eq(M.presetWarnings("広島県", "", 2026).length, 0));
    it("期間の決まっていない都道府県・知らない都道府県は知らせない", () => eq([M.presetWarnings("東京都", "", 2099), M.presetWarnings("どこか", "", 2099)], [[], []]));
    it("知らせる文に、上乗せの額と最後の年度が入る", () => eq(M.presetWarnings("神奈川県", "", 2027), ["神奈川県の上乗せ（均等割 +300円・所得割 +0.025%）は 2026年度までの予定です"]));
  });
  describe("取った標準税率と、自治体を選んだ設定の追従（syncResidentSetting）", () => {
    const STD = { from: 2027, city: 7, pref: 3, desCity: 8.5, desPref: 1.5, flatCity: 3200, flatPref: 1100, forest: 1200 };
    const withStd = fn => using(M.setFetchedStandard, STD, fn);
    // 標準税率が変わっても、自治体独自の上乗せ・引き下げはそのまま足す
    const placed = () => [Object.assign({ from: 2024, cityRate: 6, prefRate: 4 }, M.municipalityPreset("愛知県", "名古屋市", 2026), { auto: true })];
    it("税率が同じなら行を足さない", () => { const RS = placed(); eq(J([C.syncResidentSetting(RS, 2026, M.municipalityPreset), RS.length]), J([false, 1])); });
    it("取った標準税率＋名古屋市の減税・愛知県の上乗せ", () => withStd(() => eq(J(M.municipalityPreset("愛知県", "名古屋市", 2027)), J({ pref: "愛知県", city: "名古屋市", designated: true, cityRate: 8.2, prefRate: 1.5, flatCity: 3000, flatPref: 2800 }))));
    it("前の年度は組み込みの標準税率", () => withStd(() => eq(M.municipalityPreset("愛知県", "名古屋市", 2026).cityRate, 7.7)));
    it("税率が変わった年度から新しい行になり、前の年度の行は残る", () => withStd(() => { const RS = placed(); eq(J([C.syncResidentSetting(RS, 2027, M.municipalityPreset), RS.map(r => [r.from, r.cityRate, r.auto])]), J([true, [[2024, 7.7, true], [2027, 8.2, true]]])); }));
    it("手で直した設定は自動で変えない", () => withStd(() => { const RM = [{ from: 2024, cityRate: 5, pref: "愛知県", city: "名古屋市", auto: false }]; eq(J([C.syncResidentSetting(RM, 2027, M.municipalityPreset), RM.length, RM[0].cityRate]), J([false, 1, 5])); }));
    it("市区町村を選んでいない設定・先の年度からの設定は変えない", () => withStd(() => { const a = [{ from: 2024, pref: "愛知県", city: "", auto: true }], b = [{ from: 2030, pref: "愛知県", city: "名古屋市", auto: true }]; eq([C.syncResidentSetting(a, 2027, M.municipalityPreset), C.syncResidentSetting(b, 2027, M.municipalityPreset)], [false, false]); }));
    it("同じ年度からの設定なら、行を足さずに書きかえる", () => withStd(() => { const RS = [{ ...placed()[0], from: 2027 }]; eq([C.syncResidentSetting(RS, 2027, M.municipalityPreset), RS.length, RS[0].cityRate], [true, 1, 8.2]); }));
    it("形のおかしい標準税率は使わない", () => using(M.setFetchedStandard, { ...STD, from: 2020 }, () => eq(M.municipalityPreset("東京都", "", 2027).cityRate, 6)));
  });
});

/* ---------- 源泉徴収票の読み取り ---------- */
describe("源泉徴収票の読み取り（withholdingSlip）", () => {
  const SJ = fixture("slip-items.json");
  const pages = (k, f) => SJ[k].map(p => p.map(i => (f || (x => x))({ s: i[0], x: i[1], y: i[2], w: i[3] })));
  const pick = (o, ks) => ks.split(" ").map(k => o[k]);
  const err = f => { try { f(); return ""; } catch (e) { return e.message; } };
  const MONEY = "year salary income dedTotal withheld social lifeDed quake loan special", LIFE = "lifeGeneral oldLife lifeKaigo lifePension oldPension spouseIncome", WHO = "spouse depGeneral depSpecific depElderly depParent disability single student";
  const a = S.readSlip(pages("入力用PDF")), b = S.readSlip(pages("受給者交付用")), c = S.readSlip(pages("2024年分まで"));
  describe("様式ごとの読み取り", () => {
    it("入力用PDF（1 マス 1 文字の欄）の金額", () => eq(pick(a, MONEY), [2026, 8970000, 6973000, 3033127, 224900, 1533327, 115000, 44800, 140000, null]));
    it("入力用PDF の保険料と配偶者の所得", () => eq(pick(a, LIFE), [24000, 36000, 48000, 53000, 72000, 150000]));
    it("入力用PDF の家族（老人は 2 人のうち同居 1 人）", () => eq(pick(a, WHO), ["一般", 1, 1, 1, 1, "一般", "", "該当"]));
    it("計算に入らないものは知らせる", () => eq(a.warnings.map(w => w.slice(0, 6)), ["住宅ローン控", "旧制度の生命"]));
    it("受給者交付用（3 桁ごとに分けた金額）", () => eq(pick(b, MONEY), [2025, 5870000, 4254400, 2326110, 96400, 836110, 40000, 12000, null, 630000]));
    it("受給者交付用の家族・本人", () => eq(pick(b, WHO), ["老人", 1, 2, 0, 1, "特別", "ひとり親", ""]));
    it("前の様式（内書き・摘要の前職分は使わない）", () => eq(pick(c, MONEY), [2024, 3500000, 2370000, 1000000, 69900, 512345, 0, 5000, null, undefined]));
    it("前の様式の家族・本人", () => eq(pick(c, WHO), ["", 2, 0, 0, 0, "", "寡婦", ""]));
    it("大きさが違っても読める（1.6 倍）", () => eq(pick(S.readSlip(pages("受給者交付用", i => ({ s: i.s, x: i.x * 1.6 + 20, y: i.y * 1.6 + 40, w: i.w * 1.6 }))), MONEY + " " + WHO), pick(b, MONEY + " " + WHO)));
    it("金額が読み違いらしいときは知らせる", () => eq(S.readSlip(pages("受給者交付用", i => i.s === "870" ? { s: "370", x: i.x, y: i.y, w: i.w } : i)).warnings[0].slice(0, 4), "支払金額"));
  });
  describe("税金タブの入力へ（slipToInputs）", () => {
    it("ひとり親は、前に選んだ父・母を残す", () => eq([S.slipToInputs(b, { single: "ひとり親（父）" }).single, S.slipToInputs(b).single], ["ひとり親（父）", "ひとり親（母）"]));
    it("人数は文字、0 人は空、特定親族特別控除はその欄へ（その他には入れない）", () => eq(pick(S.slipToInputs(b), "depSpecific depElderly relative otherDed"), ["2", "", 630000, undefined]));
    it("配偶者がいれば配偶者の所得も入れ、いなければ入れない", () => eq([S.slipToInputs(a).spouseIncome, "spouseIncome" in S.slipToInputs(c)], [150000, false]));
    it("扶養の人数は 5 人までにする", () => eq(S.slipToInputs({ depGeneral: 8 }).depGeneral, "5"));
    it("読めなかった欄（null）は入れない", () => eq(S.slipToInputs({ salary: null, social: 100, single: "" }), { social: 100, single: "" }));
  });
  describe("枠と見出しが画像で、値だけが文字の票（架空の値）", () => {
    const img = (dx, k, over) => [[["08", 125.5, 15.8, 14.2], ["10001", 279.3, 28.3, 16.2], ["給与・賞与", 16, 119.6, 70], ["4", 109.8, 119.6, 8.9], ["800", 121.7, 119.6, 26.2], ["000", 151.1, 119.6, 26.2], ["3", 192.4, 119.6, 8.9], [over || "400", 203.2, 119.6, 26.2], ["000", 231.5, 119.6, 26.2],
      ["2", 269, 119.6, 8.9], ["113", 278.8, 119.6, 26.8], ["000", 307, 119.6, 26.2], ["65", 364, 119.6, 17.6], ["700", 383.7, 119.6, 26.2], ["703", 111.4, 204.3, 26.2], ["000", 139.1, 204.3, 26.2], ["70", 200.5, 204.3, 17.6], ["000", 220.6, 204.3, 26.2], ["200,000", 77.2, 272.3, 34.7], ["40,000", 227.1, 272.3, 29.2], ["1,040,000", 303.8, 339.1, 30], ["○", 129.3, 522.2, 10.8], ["12", 377.1, 523.9, 10.7]]
      .map(i => ({ s: i[0], x: (i[1] + dx) * k, y: i[2] * k, w: i[3] * k }))];
    const im = S.readSlip(img(0, 1));
    it("見出しが画像の票: 金額・保険料・本人の丸印を読む", () => eq(pick(im, MONEY + " lifeGeneral lifeKaigo oldLife disability spouse depGeneral"), [2026, 4800000, 3400000, 2113000, 65700, 703000, 70000, null, null, null, 200000, 40000, null, "一般", "", 0]));
    it("見出しが画像の票: 紙の大きさが違っても読む", () => { const big = img(0, 1.5); big[0].width = 630; eq(S.readSlip(big), im); });
    it("見出しが画像の票: 検算が合わなければ、取り違えのおそれがあるので読まない", () => eq([err(() => { S.readSlip(img(0, 1, "900")); }), err(() => { S.readSlip(img(-60, 1)); })].map(m => m.slice(0, 18)), Array(2).fill("給与所得の源泉徴収票の形が見つかりま")));
  });
  describe("読めない PDF・今の値との比べ方", () => {
    it("文字の無い PDF", () => eq(err(() => { S.readSlip([[], []]); }).slice(0, 20), "この PDF には文字が入っていません（"));
    it("源泉徴収票でない PDF", () => eq(err(() => { S.readSlip([[{ s: "退職所得の源泉徴収票 支払金額 源泉徴収税額", x: 0, y: 0, w: 200 }]]); }).slice(0, 18), "給与所得の源泉徴収票の形が見つかりま"));
    it("今の値との比べ方", () => eq([S.sameInput(undefined, 0), S.sameInput(undefined, ""), S.sameInput("1", "1"), S.sameInput(100, 100), S.sameInput(0, 5)], [true, true, true, true, false]));
    it("文字の欄は空と undefined を同じとみなし、数の欄は文字の数も数として比べる", () => eq([S.sameInput("", ""), S.sameInput("一般", ""), S.sameInput("300", 300), S.sameInput("", 0)], [true, false, true, true]));
  });
});

await done();
