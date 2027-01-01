// 計算ロジックのテスト:  node tests/calc.test.js
// 期待値は国税庁・地方税法・日本年金機構の規定から手計算したもの。
// 給与・税金の金額は tests/fixture.json の架空データ（ref は公開されている表）
var path = require("path"), fs = require("fs");
var P = function (m) { return require(path.join(__dirname, "..", "public", m)); };
var C = Object.assign({}, P("domain/tax/incomeTax.js"), P("domain/tax/residentTax.js"), P("domain/tax/annualTax.js"), P("domain/tax/disposableIncome.js"), P("domain/tax/disability.js"), P("domain/tax/personalDeductions.js"),
  P("domain/payroll/socialInsurance.js"), P("domain/payroll/withholding.js"), P("domain/payroll/payslip.js"), P("domain/payroll/payrollYear.js"));
var D = JSON.parse(fs.readFileSync(path.join(__dirname, "fixture.json"), "utf8"));
var ok = 0, ng = 0;
function eq(name, got, want) {
  if (got === want) ok++;
  else { ng++; console.log("NG " + name + ": got " + got + ", want " + want); }
}

// --- 給与所得控除後の金額（所得税法 別表第五の 4,000円刻みを含む） ---
eq("給与所得 2024 1,618,000", C.kyuyoShotoku(1618000, 2024), 1068000);
eq("給与所得 2024 1,625,000（別表第五）", C.kyuyoShotoku(1625000, 2024), 1074000);
eq("給与所得 2024 1,628,000", C.kyuyoShotoku(1628000, 2024), 1076800);
eq("給与所得 2024 1,800,000", C.kyuyoShotoku(1800000, 2024), 1180000);
eq("給与所得 2024 3,600,000", C.kyuyoShotoku(3600000, 2024), 2440000);
eq("給与所得 2024 6,600,000", C.kyuyoShotoku(6600000, 2024), 4840000);
eq("給与所得 2024 8,500,000", C.kyuyoShotoku(8500000, 2024), 6550000);
eq("給与所得 2024 10,000,000", C.kyuyoShotoku(10000000, 2024), 8050000);
eq("給与所得 2025 1,900,000（最低65万）", C.kyuyoShotoku(1900000, 2025), 1250000);
eq("給与所得 2026 1,000,000（最低74万）", C.kyuyoShotoku(1000000, 2026), 260000);
eq("給与所得 2026 2,200,000（74万と30%+8万が一致）", C.kyuyoShotoku(2200000, 2026), 1460000);
eq("給与所得 2026 5,000,000", C.kyuyoShotoku(5000000, 2026), 3560000);
eq("給与所得 2025 6,000,000", C.kyuyoShotoku(6000000, 2025), 4360000);

// --- 基礎控除（所得税） ---
eq("基礎控除 2024", C.basicIT(2024, 4000000), 480000);
eq("基礎控除 2025 132万以下", C.basicIT(2025, 1000000), 950000);
eq("基礎控除 2025 336万以下", C.basicIT(2025, 3000000), 880000);
eq("基礎控除 2025 489万以下", C.basicIT(2025, 4360000), 680000);
eq("基礎控除 2025 655万以下", C.basicIT(2025, 6000000), 630000);
eq("基礎控除 2025 655万超", C.basicIT(2025, 7000000), 580000);
eq("基礎控除 2026 489万以下", C.basicIT(2026, 3560000), 1040000);
eq("基礎控除 2026 655万以下", C.basicIT(2026, 5000000), 670000);
eq("基礎控除 2026 655万超", C.basicIT(2026, 7000000), 620000);

// --- 生命保険料控除（新制度） ---
eq("生保 所得税 2万", C.lifeIT(20000), 20000);
eq("生保 所得税 3万", C.lifeIT(30000), 25000);
eq("生保 所得税 6万", C.lifeIT(60000), 35000);
eq("生保 所得税 10万", C.lifeIT(100000), 40000);
eq("生保 住民税 1.2万", C.lifeRT(12000), 12000);
eq("生保 住民税 2万", C.lifeRT(20000), 16000);
eq("生保 住民税 4万", C.lifeRT(40000), 24000);
eq("生保 住民税 6万", C.lifeRT(60000), 28000);

// --- 所得税額（復興特別所得税 2.1% 込み、100円未満切り捨て） ---
eq("所得税 1,949,000", C.incomeTax(1949000), 99400);
eq("所得税 3,000,000", C.incomeTax(3000000), 206700);
// 2,500,000×10% − 97,500 = 152,500 × 1.021 = 155,702 → 155,700
eq("所得税 2,500,000", C.incomeTax(2500000), 155700);
// 7,000,000×23% − 636,000 = 974,000 × 1.021 = 994,454 → 994,400
eq("所得税 7,000,000", C.incomeTax(7000000), 994400);

// --- 源泉徴収（月額表 甲欄、令和8年分） ---
eq("源泉 R8 104,999 は 0", C.withholding(D.ref.withholding, 104999, 0), 0);
eq("源泉 R8 299,000 は 7,930", C.withholding(D.ref.withholding, 299000, 0), 7930);
eq("源泉 800,000 扶養0（79万超は 81,890＋23.483%）", C.withholding(D.ref.withholding, 800000, 0), 84238);

// --- 社会保険（実績の明細と同じ料率で再計算） ---
var S = { healthRate: 5, pensionRate: 9.15, employRate: 0.5, dependents: 0, bonusTaxRate: 20.42, childRate: 0 };
var a = C.salaryRow({ ym: "2026-11", kind: "給与", gross: 400000, commute: 0 }, S, D.ref);
eq("標準報酬 400,000（395,000〜425,000）", a.std, 410000);
eq("健保 410,000×5%", a.health, 20500);
eq("厚年 410,000×9.15%", a.pension, 37515);
eq("雇用 400,000×0.5%", a.employ, 2000);
eq("雇用 451,000×0.55%（2,480.5 → 切り捨て）", C.salaryRow({ ym: "2026-01", kind: "給与", gross: 451000 }, { healthRate: 5, pensionRate: 9.15, employRate: 0.55, childRate: 0 }, D.ref).employ, 2480);
eq("厚年の上限 2027-09 支給は 65万", C.pensionCap("2027-09"), 650000);
eq("厚年の上限 2027-10 支給は 68万", C.pensionCap("2027-10"), 680000);
eq("厚年の上限 2029-10 支給は 75万", C.pensionCap("2029-10"), 750000);
var b = C.salaryRow({ ym: "2026-06", kind: "賞与", gross: 300000 }, S, D.ref);
eq("賞与 健保", b.health, 15000);
eq("賞与 厚年", b.pension, 27450);
var ch = C.salaryRow({ ym: "2026-05", kind: "給与", gross: 400000 }, { healthRate: 4.885, pensionRate: 9.15, employRate: 0.5, childRate: 0.115, childFrom: "2026-05" }, D.ref);
eq("子ども・子育て支援金 410,000×0.115%（471.5 → 471）", ch.child, 471);
eq("健保は（健保＋支援金）410,000×5% − 支援金", ch.health, 20500 - 471);
var ch2 = C.salaryRow({ ym: "2026-04", kind: "給与", gross: 400000 }, { healthRate: 5, pensionRate: 9.15, employRate: 0.5, childRate: 0 }, D.ref);
eq("雇用 400,199×0.5%（2,000.995 → 切り捨て）", C.salaryRow({ ym: "2026-05", kind: "給与", gross: 400199 }, S, D.ref).employ, 2000);
eq("厚年は標準報酬 88,000 が下限", C.salaryRow({ ym: "2026-05", kind: "給与", gross: 60000 }, Object.assign({ pensionMin: 88000 }, S), D.ref).pension, 8052);
// 料率は支給月で決まる（保険料率は 4月支給分、支援金は 5月支給分から新しい年度）
var PT = P("domain/payroll/payrollTables.js"), KS = { healthKind: "協会けんぽ", healthPref: "東京都", healthRate: 4 };
var rt = function (ym, s) { var r = PT.ratesFor(Object.assign({}, KS, s), ym); return [r.healthRate, r.pensionRate, r.childRate, r.employRate, r.separate].join(); };
eq("協会けんぽ 東京 2026-03 は 2025年度", rt("2026-03"), "4.955,9.15,0,0.55,true");
eq("協会けんぽ 東京 2026-04 は 2026年度・支援金はまだ", rt("2026-04"), "4.925,9.15,0,0.5,true");
eq("協会けんぽ 東京 2026-05・40歳〜・建設など", rt("2026-05", { care: "40〜64歳", employKind: "建設" }), "5.735,9.15,0.115,0.6,true");
eq("健保組合などは手入力の料率のまま", rt("2026-05", { healthKind: "" }), "4,9.15,0.115,0.5,false");
eq("共済組合・その他と、まだ選んでいない家計簿も手入力の料率", [rt("2026-05", { healthKind: "共済組合・その他" }), rt("2026-05", { healthKind: undefined })].join("/"), "4,9.15,0.115,0.5,false/4,9.15,0.115,0.5,false");
eq("一覧に無い健保組合は手入力の料率", rt("2026-05", { healthKind: "健康保険組合", healthUnion: "どこかの健保" }), "4,9.15,0.115,0.5,false");
eq("組み込みの健保組合は、公表されている本人負担の料率（2026年度から。介護は足す。支援金は一律）", [rt("2026-05", { healthKind: "健康保険組合", healthUnion: "日立健康保険組合" }), rt("2026-05", { healthKind: "健康保険組合", healthUnion: "日立健康保険組合", care: "40〜64歳" })].join("/"), "3.7,9.15,0.115,0.5,false/4.53,9.15,0.115,0.5,false");
eq("組み込みの健保組合でも、料率を入れる前の年度（2026-03 支給まで）は手入力の料率", rt("2026-03", { healthKind: "健康保険組合", healthUnion: "日立健康保険組合" }), "4,9.15,0,0.55,false");
eq("船員保険は疾病保険料率の本人負担（年度ごとの介護）", [rt("2026-03", { healthKind: "船員保険", care: "40〜64歳" }), rt("2026-05", { healthKind: "船員保険", care: "40〜64歳" })].join("/"), "5.735,9.15,0,0.55,false/5.83,9.15,0.115,0.5,false");
eq("組み込みの健保組合の料率は、どれも 0 より大きく 10% 未満", Object.values(P("domain/payroll/insuranceRates.js").HEALTH_UNIONS).every(function (u) { return Object.values(u).every(function (r) { return r.health > 0 && r.health < 10 && r.care > 0 && r.care < 2; }); }), true);
eq("国民健康保険・国民年金は、健康保険・厚生年金・支援金を給与から引かない（雇用保険は残る）", rt("2026-05", { healthKind: "国民健康保険・国民年金" }), "0,0,0,0.5,true");
eq("国民健康保険・国民年金の給与明細は、雇用保険だけ", (function () { var c = C.salaryRow({ ym: "2026-05", kind: "給与", gross: 300000 }, PT.ratesFor({ healthKind: "国民健康保険・国民年金" }, "2026-05"), D.ref); return [c.health, c.pension, c.child, c.employ, c.social].join(); })(), "0,0,0,1500,1500");
eq("協会けんぽ 標準報酬 134,000（額表の折半額 6,599.5 → 切り捨て）", C.salaryRow({ ym: "2026-05", kind: "給与", gross: 134000 }, PT.ratesFor(KS, "2026-05"), D.ref).health, 6599);
var dp = function (s, i, g) { var r = PT.dependentsFor(s, i, 2026, g || 5000000); return r.n + "," + r.locked; };
eq("扶養の数: 家族の入力が無ければ設定の人数", [dp({ dependents: 2 }, {}), dp({ dependents: 0 }, {})].join("/"), "2,false/0,true");
eq("扶養の数: 配偶者＋扶養＋障害者", dp({ dependents: 9 }, { spouse: "一般", spouseIncome: 950000, depSpecific: "1", depParent: "1", disability: "一般" }), "4,true");
eq("扶養の数: 2026年からは源泉控除対象親族（特定親族特別控除 41万以上）も数える", [dp({}, { relative: 630000 }), dp({}, { relative: 310000 }), PT.dependentsFor({}, { relative: 630000 }, 2025, 5000000).n].join("/"), "1,true/0,true/0");
eq("扶養の数: 配偶者の所得 95万超・本人の所得 900万超は数えない", [dp({}, { spouse: "一般", spouseIncome: 950001 }), dp({}, { spouse: "一般" }, 12000000)].join("/"), "0,true/0,true");
// 取った表は、その年度から組み込みの値より優先する。形のおかしいものは使わない
var ins27 = { std: D.ref.stdTable.map(function (r, i) { return i === 49 ? [1400000, r[1]] : r; }), care: 1.6, child: 0.24, pension: 18.3, pensionMin: 88000, health: Object.fromEntries(Array.from({ length: 47 }, function (_, i) { return [i === 12 ? "東京都" : "県" + i, 10]; })) };
PT.setFetchedPayroll({ insurance: { 2027: ins27 }, employment: { 2027: { general: 0.45, other: 0.55 }, 2028: {} }, withholding: { 2028: { table: [] } }, bonus: null });
eq("取った表: 2027-04 から新しい料率", [rt("2027-03"), rt("2027-04"), rt("2027-05")].join("/"), "4.925,9.15,0.115,0.5,true/5,9.15,0.115,0.45,true/5,9.15,0.12,0.45,true");
eq("取った表: 標準報酬は年度の表", [C.stdMonthly(PT.stdTable(D.ref, "2027-03"), 9e6), C.stdMonthly(PT.stdTable(D.ref, "2027-04"), 9e6)].join(), "1390000,1400000");
eq("取った表: 空の税額表は使わない", PT.withholdingTable(D.ref, "2028-01") === D.ref.withholding2027, true);
PT.setFetchedPayroll(null);

// --- 定時決定（4〜6月の平均で 10月支給分から） ---
var R = C.computeAll(D);
var byYm2 = function (ym, kind) { var r = D.salary.rows.filter(function (x) { return x.ym === ym && x.kind === kind; })[0]; return R.rows[r.id]; };
var byYm = function (ym) { var r = D.salary.rows.filter(function (x) { return x.ym === ym && x.kind === "給与"; })[0]; return R.rows[r.id]; };
eq("定時決定 2027-01 は 2026年4〜6月（400,000）から", byYm("2027-01").std, 410000);
eq("定時決定 2027-09 は 4月に昇給しても同じ", byYm("2027-09").std, 410000);
eq("定時決定 2027-10 は 2027年4〜6月（500,000）から", byYm("2027-10").std, 500000);

// --- 住民税（2025年の所得 → 2026年度）。手計算 ---
var rs = { cityRate: 8, prefRate: 2, designated: true, flatCity: 3500, flatPref: 1500 };
var inp = { salary: 6000000, social: 900000, lifeKaigo: 40000, furusato: 0 };
var withF = function (f) { var o = {}; for (var k in inp) o[k] = inp[k]; o.furusato = f; return o; };
var t = C.taxYear(2025, inp, null, rs);
// 給与所得 4,360,000 − (900,000 + 24,000 + 430,000) = 3,006,000
eq("住民税 課税所得", t.taxableRT, 3006000);
eq("住民税 市 所得割前 8%", t.preCity, 240480);
eq("住民税 県 所得割前 2%", t.prePref, 60120);
eq("調整控除 市（指定都市 4%）", t.adjCity, 2000);
eq("調整控除 県（1%）", t.adjPref, 500);
// 238,480 → 238,400、59,620 → 59,600、均等割 5,000
eq("住民税 合計（寄附なし）", t.resident, 238400 + 59600 + 5000);
// ふるさと納税 70,000（ワンストップ）: 所得税率 10% → 控除合計は 寄附−2,000 にほぼ一致
var t2 = C.taxYear(2025, withF(70000), null, rs);
var credited = (t.wariCity + t.wariPref) - (t2.wariCity + t2.wariPref);
eq("ふるさと 70,000 の控除が 68,000 ±200 に収まる", Math.abs(credited - 68000) <= 200, true);
eq("ふるさと 基本分 市（8%）", Math.floor(68000 * 0.08), 5440);
// 上限目安ちょうどなら特例分が 2 割の上限に届かない、上限 + 1 万円なら届く
var lim = t.furusatoLimit;
var t3 = C.taxYear(2025, withF(lim), null, rs);
eq("上限目安までは全額控除", Math.abs((t.wariCity + t.wariPref) - (t3.wariCity + t3.wariPref) - (lim - 2000)) <= 200, true);
var t4 = C.taxYear(2025, withF(lim + 10000), null, rs);
eq("上限目安を超えると全額は控除されない", (t.wariCity + t.wariPref) - (t4.wariCity + t4.wariPref) < lim + 10000 - 2000 - 1000, true);
// 月額: 100円未満は 6月にまとめる
// 303,000 ÷ 12 = 25,250 → 月 25,200、6月は残り 303,000 − 25,200×11 = 25,800
eq("住民税 月額", t.residentMonthly, 25200);
eq("住民税 6月", t.residentFirst, 25800);
var t5 = C.taxYear(2025, withF(70000), null, rs);
eq("住民税 月額（端数あり）", t5.residentMonthly, Math.floor(t5.resident / 12 / 100) * 100);
eq("住民税 6月（端数あり）", t5.residentFirst + t5.residentMonthly * 11, t5.resident);

// --- 税金タブの年額: 給与タブの値と手入力のどちらを使うか ---
var yr = function (months, inp) {
  var rows = []; for (var m = 1; m <= months; m++) rows.push({ id: "p" + m, ym: "2026-" + (m < 10 ? "0" : "") + m, kind: "給与", gross: 300000, residentTax: 1000 });
  rows.push({ id: "pb", ym: "2026-06", kind: "賞与", gross: 100000 });
  var r = C.computeAll({ salary: { settings: D.salary.settings, rows: rows }, ref: D.ref, tax: { years: { 2026: inp }, resident: [Object.assign({ from: 2024 }, rs)] } });
  return { salary: r.tax[2026].salary, paid: r.tax[2026].residentPaid, months: r.auto[2026].months, f: r.inputs[2026].from };
};
var full = yr(12, { salary: 5000000, residentPaid: 99 });
eq("年額: 12 か月分そろえば、手入力があっても給与タブの額", [full.salary, full.f.salary.locked, full.paid, full.f.residentPaid.locked].join(), [3700000, true, 12000, true].join());
var part = yr(11, { salary: 5000000 });
eq("年額: 賞与は月数に数えず、そろわない年の手入力は残す", [part.months, part.salary, part.f.salary.locked, part.f.social.locked].join(), [11, 5000000, false, true].join());
eq("年額: そろわない年でも、手入力が無ければ給与タブの額", [yr(3, {}).salary, yr(3, {}).f.salary.locked].join(), [1000000, true].join());

// --- 住民税: 同じ年度の実額を残りの月に引き継ぐ ---
eq("2027-01 の住民税は 2026年度の実額（2026-07 に入れた 20,000）", byYm("2027-01").residentTax, 20000);
eq("2027-05 も 20,000", byYm("2027-05").residentTax, 20000);
eq("2027-06 は 2027年度（2026年の所得から計算）の初月", byYm("2027-06").residentTax, R.tax[2026].residentFirst);

// --- 令和9年分の月額表（2027年1月の支払分から。国税庁の表の値） ---
var W9 = D.ref.withholding2027;
eq("R9 切替: 2026-12 は令和8年分", C.whTable(D.ref, "2026-12"), D.ref.withholding);
eq("R9 切替: 2027-01 は令和9年分", C.whTable(D.ref, "2027-01"), W9);
eq("R9 110,999 は 0", C.withholding(W9, 110999, 0), 0);
eq("R9 111,000 は 140", C.withholding(W9, 111000, 0), 140);
eq("R9 299,000 は 7,760（令和8年分は 7,930）", C.withholding(W9, 299000, 0), 7760);
eq("R9 401,000 は 15,560", C.withholding(W9, 401000, 0), 15560);
eq("R9 740,000 は 71,000", C.withholding(W9, 740000, 0), 71000);
// 790,000 の行 81,210 ＋ 10,000 × 23.483% = 83,558.3 → 83,558
eq("R9 800,000 は 83,558", C.withholding(W9, 800000, 0), 83558);
eq("R8 105,000 は 0 のまま", C.withholding(D.ref.withholding, 104999, 0), 0);

// --- 賞与の算出率の表（甲欄） ---
eq("賞与率 2026 前月 380,000（372〜402千円）", C.bonusTax(D.ref, "2026-05", 250000, 380000, 0).rate, 12.252);
eq("賞与 2026 250,000 × 12.252%", C.bonusTax(D.ref, "2026-05", 250000, 380000, 0).tax, 30630);
eq("賞与率 2026 前月 402,000 で次の段", C.bonusTax(D.ref, "2026-05", 256500, 402000, 0).rate, 14.294);
eq("賞与率 2027 前月 404,999（375〜405千円）", C.bonusTax(D.ref, "2027-11", 300000, 404999, 0).rate, 12.252);
eq("賞与率 2027 前月 405,000", C.bonusTax(D.ref, "2027-11", 300000, 405000, 0).rate, 14.294);
eq("賞与率 2027 前月 86,999 は 0%", C.bonusTax(D.ref, "2027-11", 300000, 86999, 0).rate, 0);
eq("賞与率 2027 扶養1 前月 300,000（292〜349千円）", C.bonusTax(D.ref, "2027-11", 300000, 300000, 1).rate, 6.126);
// 前月の給与が無い: 賞与の 1/6 を月額表に当てて 6 倍。600,000/6 = 100,000 → 令和9年分は 0 円
eq("賞与 前月なし 600,000 は 0", C.bonusTax(D.ref, "2027-11", 600000, null, 0).tax, 0);
// 10 倍超: 前月 100,000、賞与 1,200,000 → (月額表[300,000] − 月額表[100,000]) × 6 = 7,760 × 6
eq("賞与 10倍超は月額表で", C.bonusTax(D.ref, "2027-11", 1200000, 100000, 0).tax, 7760 * 6);
eq("2027-07 賞与は前月（2027-06）の給与で率を引く", byYm2("2027-07", "賞与").bonusRate,
   C.bonusTax(D.ref, "2027-07", 1, byYm("2027-06").taxable, 0).rate);
eq("2027-01 給与は令和9年分の表", byYm("2027-01").incomeTax, C.withholding(W9, byYm("2027-01").taxable, 0));

// --- 可処分所得 ---
// 住民税は暦年で 2 つの年度にまたがる: 1〜5月は前年度（2 年前の所得）、6〜12月は今年度（前年の所得）
var lv = { 2024: { residentFirst: 1500, residentMonthly: 1000 }, 2025: { residentFirst: 2600, residentMonthly: 2000 } };
eq("住民税 明細なし 2026 = 1000×5 + 2600 + 2000×6", C.residentPaidInYear(2026, {}, lv).amount, 5000 + 2600 + 12000);
eq("住民税 明細の月はその額", C.residentPaidInYear(2026, { "2026-03": 0, "2026-07": 3000 }, lv).amount, 4000 + 2600 + 3000 + 10000);
eq("住民税 見込みの月数", C.residentPaidInYear(2026, { "2026-03": 0 }, lv).estimated, 11);
eq("住民税 年度が分からない月", C.residentPaidInYear(2025, {}, lv).missing, 5);
eq("住民税 fill=false は明細の月だけ", C.residentPaidInYear(2026, { "2026-01": 700 }, lv, false).amount, 700);
var ty = { salary: 5000000, social: 700000, incomeTax: 120000 };
eq("可処分所得 = 収入 − 社保 − 所得税 − 住民税", C.disposableIncome(ty, null, { amount: 200000, estimated: 0, missing: 0 }).disposable, 3980000);
eq("可処分所得 手入力の住民税が優先", C.disposableIncome(ty, 250000, { amount: 0, estimated: 0, missing: 12 }).disposable, 3930000);
eq("可処分所得 住民税が分からなければ null", C.disposableIncome(ty, "", { amount: 0, estimated: 0, missing: 1 }).disposable, null);
eq("可処分所得 月平均", C.disposableIncome(ty, null, { amount: 200000, estimated: 0, missing: 0 }).disposableMonthly, 331666);
// 明細が 12 か月そろった年は、手取りの合計（通勤手当を除く）と一致する
var net2026 = 0;
D.salary.rows.forEach(function (r) { if (r.ym.slice(0, 4) === "2026") net2026 += R.rows[r.id].net - R.rows[r.id].commute; });
eq("2026 可処分所得 = 手取りの合計 − 通勤手当", R.tax[2026].disposable, net2026);
{ // 立替費は手取りにだけ足され、保険料・税金・ほかの月は変わらない
  const D2 = JSON.parse(JSON.stringify(D)), r = D2.salary.rows.find(r => r.ym === "2026-05" && r.kind === "給与"); r.reimburse = 12345;
  const R2 = C.computeAll(D2), diff = Object.keys(R.rows).flatMap(id => Object.keys(R.rows[id]).filter(k => JSON.stringify(R.rows[id][k]) !== JSON.stringify(R2.rows[id][k])).map(k => [id === r.id, k, R2.rows[id][k] - R.rows[id][k]]));
  eq("立替費: 手取りにだけ足される", [JSON.stringify(diff.sort()), JSON.stringify(R2.tax) === JSON.stringify(R.tax)].join(), [JSON.stringify([[true, "net", 12345], [true, "reimburse", 12345]]), true].join()); }

// --- 障害者控除（本人） ---
eq("障害者控除 一般 所得税", C.disabilityDeduction("一般").it, 270000);
eq("障害者控除 一般 住民税", C.disabilityDeduction("一般").rt, 260000);
eq("障害者控除 特別 所得税", C.disabilityDeduction("特別").it, 400000);
eq("障害者控除 特別 住民税", C.disabilityDeduction("特別").rt, 300000);
eq("障害者控除 なし", C.disabilityDeduction("").it, 0);
// 給与 5,000,000（給与所得 3,560,000）・社保 700,000・2026年分（基礎控除 104万）
// 所得控除 700,000 + 1,040,000 + 270,000 = 2,010,000 → 課税所得 1,550,000 → 77,500 × 1.021 → 79,100
var dis = function (k) { return C.taxYear(2026, { salary: 5000000, social: 700000, withheld: 0, disability: k }, null, rs); };
eq("障害者控除あり 所得控除の合計", dis("一般").dedIT, 2010000);
eq("障害者控除あり 所得税", dis("一般").incomeTax, 79100);
eq("障害者控除なし 所得税（1,820,000 × 5% × 1.021）", dis("").incomeTax, 92900);
eq("住民税の所得控除は 26万増える", dis("一般").dedRT - dis("").dedRT, 260000);
// 給与 4,500,000・社保 700,000: 住民税の課税所得 = 3,160,000 − 700,000 − 430,000 − 260,000 = 1,770,000（200万以下）
// 調整控除 = min(5万 + 1万, 1,770,000) × 5% = 3,000（市 8:県 2）。障害者控除なしなら 200万超で最低の 2,500
var dis2 = function (k) { var r = C.taxYear(2026, { salary: 4500000, social: 700000, withheld: 0, disability: k }, null, rs); return r.adjCity + r.adjPref; };
eq("調整控除 障害者控除ありは人的控除差 6万", dis2("一般"), 3000);
eq("調整控除 障害者控除なし", dis2(""), 2500);

// --- 家族・医療費などの控除（国税庁 No.1191・1195・1180・1170・1171・1175・1120・1135、財務省 令和8年度税制改正の大綱）---
// 所得の年 y の所得税と、y+1 年度の住民税。本人の合計所得は給与 500万の 3,560,000
var PD = function (y, inp, g) { g = g || 3560000; return C.personalDeductions(y, inp, g, g); };
var sp = function (y, s, g) { var r = PD(y, { spouse: "一般", spouseIncome: s }, g); return [r.it.spouse, r.rt.spouse, r.diff].join(); };
eq("配偶者控除 配偶者の所得 0（所得税 38万・住民税 33万・調整控除の差 5万）", sp(2026, 0), "380000,330000,50000");
eq("配偶者控除 老人", JSON.stringify([PD(2026, { spouse: "老人" }).it.spouse, PD(2026, { spouse: "老人" }).rt.spouse, PD(2026, { spouse: "老人" }).diff]), JSON.stringify([480000, 380000, 100000]));
eq("2026年分は配偶者の所得 62万まで配偶者控除（2027年度の住民税も 62万）", sp(2026, 620000), "380000,330000,50000");
eq("2025年分は 58万を超えると配偶者特別控除（住民税は 2026年度 58万まで）", sp(2025, 600000), "380000,330000,0");
eq("配偶者特別控除 配偶者の所得 100万（所得税 36万・住民税 33万・差なし）", sp(2026, 1000000), "360000,330000,0");
eq("配偶者特別控除 133万を超えるとなし", sp(2026, 1340000), "0,0,0");
eq("2025年度までは配偶者の所得 50万以上 55万未満で調整控除の差 3万", sp(2024, 520000), "380000,330000,30000");
eq("本人の所得 950万超 1000万以下は 3 分の 1", sp(2026, 0, 9600000), "130000,110000,20000");
eq("本人の所得 1000万超は配偶者の控除なし", sp(2026, 0, 10100000), "0,0,0");
var dp = PD(2026, { depGeneral: "1", depSpecific: "1", depElderly: "1", depParent: "1" });
eq("扶養控除 一般＋19〜22歳＋70歳以上＋同居の親（所得税）", dp.it.dep, 380000 + 630000 + 480000 + 580000);
eq("扶養控除 住民税", dp.rt.dep, 330000 + 450000 + 380000 + 450000);
eq("扶養控除 調整控除の差", dp.diff, 50000 + 180000 + 100000 + 130000);
var sg = function (y, k, g) { var r = PD(y, { single: k }, g); return [r.it.single, r.rt.single, r.diff].join(); };
eq("ひとり親（母） 2026年分", sg(2026, "ひとり親（母）"), "350000,300000,50000");
eq("ひとり親（父） 2027年分は 38万（住民税は 2028年度に 33万）", sg(2027, "ひとり親（父）"), "380000,330000,10000");
eq("寡婦", sg(2026, "寡婦"), "270000,260000,10000");
eq("本人の所得 500万超は寡婦・ひとり親なし", sg(2026, "ひとり親（母）", 5100000), "0,0,0");
var st = function (y, g) { var r = PD(y, { student: "該当" }, g); return [r.it.student, r.rt.student, r.diff].join(); };
eq("勤労学生 2026年分は所得 89万まで", st(2026, 890000), "270000,260000,10000");
eq("勤労学生 所得 90万はなし", st(2026, 900000), "0,0,0");
eq("勤労学生 2024年分は 75万まで（2025年度の住民税も 75万）", st(2024, 800000), "0,0,0");
eq("医療費控除 30万 − 10万", PD(2026, { medical: 300000 }).it.medical, 200000);
eq("医療費控除 所得 100万なら 5% の 5万を引く", PD(2026, { medical: 300000 }, 1000000).rt.medical, 250000);
eq("医療費控除の上限 200万", PD(2026, { medical: 5000000 }).it.medical, 2000000);
eq("特定親族特別控除: 住民税は 45万で抑える（41万以下は同じ額）", JSON.stringify([63, 51, 41].map(m => { var r = PD(2026, { relative: m * 10000 }); return [r.it.relative, r.rt.relative]; })), JSON.stringify([[630000, 450000], [510000, 450000], [410000, 410000]]));
// 給与 500万・社保 70万・特定親族（所得税 63万）: 住民税の控除は 45万 → 2027年度の住民税は 18万 × 10% 多い
var rel = function (k) { var r = C.taxYear(2026, { salary: 5000000, social: 700000, withheld: 0, relative: k }, null, rs); return [r.dedIT, r.dedRT]; };
eq("特定親族特別控除 所得税は 63万・住民税は 45万だけ控除を増やす", JSON.stringify([rel(630000)[0] - rel(0)[0], rel(630000)[1] - rel(0)[1]]), JSON.stringify([630000, 450000]));
var ex = function (salary, inp) { var r = C.taxYear(2025, Object.assign({ salary: salary, social: 0, withheld: 0 }, inp), null, rs); return [r.exempt, r.wariCity + r.wariPref, r.flatCity + r.flatPref, r.resident]; };
eq("住民税の非課税: 単身で合計所得 45万以下は均等割も 0（給与 110万）", JSON.stringify(ex(1100000)), JSON.stringify(["all", 0, 0, 0]));
eq("住民税の非課税: 単身で合計所得 45万を超えるとかかる（給与 111万）", ex(1110000)[0], "");
eq("住民税の非課税: 配偶者がいれば均等割は 35万×2＋10万＋21万＝101万まで、所得割は 113万まで", JSON.stringify([ex(1650000, { spouse: "一般" })[0], ex(1700000, { spouse: "一般" })[0], ex(1800000, { spouse: "一般" })[0]]), JSON.stringify(["all", "wari", ""]));
eq("住民税の非課税: ひとり親は合計所得 135万以下", JSON.stringify([ex(2000000, { single: "ひとり親（母）" })[0], ex(2100000, { single: "ひとり親（母）" })[0]]), JSON.stringify(["all", ""]));
var big = C.taxYear(2026, { salary: 30000000, social: 0, withheld: 0 }, null, rs);
eq("合計所得 2,500万超は調整控除なし", big.adjCity + big.adjPref, 0);
eq("iDeCo は全額", PD(2026, { ideco: 276000 }).rt.ideco, 276000);
eq("何も無ければ 0", JSON.stringify([PD(2026, {}).it.total, PD(2026, {}).rt.total, PD(2026, {}).diff]), JSON.stringify([0, 0, 0]));
// 年税額への反映: 給与 500万・社保 70万・2026年分。配偶者控除 38万で課税所得 1,820,000 → 1,440,000 → 72,000 × 1.021 → 73,500
var fam = function (inp) { return C.taxYear(2026, Object.assign({ salary: 5000000, social: 700000, withheld: 0 }, inp), null, rs); };
eq("配偶者控除で所得控除が 38万増える", fam({ spouse: "一般" }).dedIT - fam({}).dedIT, 380000);
eq("配偶者控除ありの所得税", fam({ spouse: "一般" }).incomeTax, 73500);
eq("配偶者控除で住民税の所得控除が 33万増える", fam({ spouse: "一般" }).dedRT - fam({}).dedRT, 330000);
// 給与 450万: 住民税の課税所得 2,030,000 − 330,000 = 1,700,000（200万以下）→ 調整控除 = (5万 + 5万) × 5% = 5,000
var adj = function (inp) { var r = C.taxYear(2026, Object.assign({ salary: 4500000, social: 700000, withheld: 0 }, inp), null, rs); return r.adjCity + r.adjPref; };
eq("調整控除 配偶者控除ありは人的控除差 10万", adj({ spouse: "一般" }), 5000);
eq("調整控除 配偶者控除なし", adj({}), 2500);

// 国税庁から取った値: 所得税はその年分から差し替え、住民税は所得要件だけ翌年度から
C.setFetchedRates({ singleParent: { from: 2026, value: 400000 }, limit: { from: 2028, value: 700000 }, dep: { from: "x", general: 1 } });
eq("取った金額はその年分から", JSON.stringify([sg(2025, "ひとり親（母）"), sg(2026, "ひとり親（母）")]), JSON.stringify(["350000,300000,50000", "400000,300000,50000"]));
// 配偶者の所得 68万: 要件 70万の年度なら配偶者控除（調整控除の差 5万）、62万の年度なら配偶者特別控除（差なし）
eq("取った所得要件は住民税では翌年度から", JSON.stringify([sp(2027, 680000), sp(2028, 680000)]), JSON.stringify(["380000,330000,0", "380000,330000,50000"]));
eq("形のおかしい値は使わない", PD(2030, { depGeneral: "1" }).it.dep, 380000);
C.setFetchedRates(null);
eq("null で組み込みの値に戻る", sp(2028, 680000), "380000,330000,0");

// --- 住民税の自治体設定: 年度ごとに使う行 ---
var RL = [{ from: 2020, cityRate: 6 }, { from: 2028, cityRate: 8 }];
eq("その年度に使う設定の行", JSON.stringify([2019, 2020, 2027, 2028, 2030].map(function (f) { return C.residentSettingIndex(RL, f); })), "[0,0,0,1,1]");
eq("年度から設定を足す（使っていた設定を写し、年度の順に並べる）", JSON.stringify([C.addResidentSettingFrom(RL, 2027), RL.map(function (r) { return [r.from, r.cityRate]; })]),
   "[1,[[2020,6],[2027,6],[2028,8]]]");

// --- 自治体を選んで住民税の設定を入れる ---
var M = P("domain/tax/municipalities.js"), MD = P("domain/tax/municipalityData.js");
var J = function (x) { return JSON.stringify(x); };
eq("都道府県は 47", MD.PREFECTURES.length, 47);
eq("政令指定都市は 20", MD.DESIGNATED_CITIES.length, 20);
eq("一般の市町村（東京都）: 市 6%・県 4%、均等割 3,000・1,000＋森林環境税", J(M.municipalityPreset("東京都", "", 2027)),
   J({ pref: "東京都", city: "", designated: false, cityRate: 6, prefRate: 4, flatCity: 3000, flatPref: 2000 }));
eq("指定都市（大阪市）: 市 8%・県 2%、県の森林環境税 +300", J(M.municipalityPreset("大阪府", "大阪市", 2027)),
   J({ pref: "大阪府", city: "大阪市", designated: true, cityRate: 8, prefRate: 2, flatCity: 3000, flatPref: 2300 }));
eq("神奈川県の一般の市町村: 県の所得割 4.025%", M.municipalityPreset("神奈川県", "鎌倉市", 2027).prefRate, 4.025);
eq("名古屋市: 市民税減税で 7.7%・2,800円", J([M.municipalityPreset("愛知県", "名古屋市", 2027).cityRate, M.municipalityPreset("愛知県", "名古屋市", 2027).flatCity]), J([7.7, 2800]));
eq("豊岡市: 所得割 6.1%（指定都市ではない）", J([M.municipalityPreset("兵庫県", "豊岡市", 2027).cityRate, M.municipalityPreset("兵庫県", "豊岡市", 2027).designated]), J([6.1, false]));
eq("2023年度までは森林環境税の代わりに復興特別税（市・県 500円ずつ）", J([M.municipalityPreset("東京都", "", 2023).flatCity, M.municipalityPreset("東京都", "", 2023).flatPref]), J([3500, 1500]));
eq("同じ名前でも違う都道府県の市は一般の市町村", M.municipalityPreset("東京都", "横浜市", 2027).designated, false);
eq("知らない都道府県は null", M.municipalityPreset("", "", 2027), null);

// --- 取った税率（国税庁・総務省）: from の年からだけ差し替え、前の年と住民税の控除は組み込みの値のまま ---
eq("基礎控除 2028 132万以下は 99万", C.basicIT(2028, 1000000) + "," + C.basicIT(2028, 2000000), "990000,620000");
C.setFetchedIncomeTax({ bracket: { from: 2027, rows: [[1949000, 6, 0], [3299000, 10, 0], [6949000, 20, 0], [8999000, 23, 0], [null, 50, 0]] },
  basic: { from: 2027, years: [[2027, [[5000000, 1100000], [25000000, 600000]]], [2029, [[25000000, 700000]]]] },
  salaryMin: { from: 2027, years: { 2027: 800000 }, onward: [2029, 850000] },
  life: { from: 2027, rows: [[30000, 1, 0], [60000, 0.5, 15000], [120000, 0.25, 30000]], max: 60000, total: 150000 }, quake: { from: 2027, value: 70000 } });
eq("取った税率表", J([C.incomeTax(1000000, 2026), C.incomeTax(1000000, 2027), C.bracket(99000000, 2027)[1]]), J([51000, 61200, 50]));
eq("取った基礎控除", J([2026, 2027, 2028, 2029].map(function (y) { return C.basicIT(y, 4000000); }).concat(C.basicIT(2027, 25000001))), J([1040000, 1100000, 1100000, 700000, 0]));
eq("取った給与所得控除の最低額（住民税は変えない・年分の無い年は組み込み）", J([C.kyuyoShotoku(1500000, 2026), C.kyuyoShotoku(1500000, 2027), C.kyuyoShotoku(1500000, 2027, true), C.kyuyoShotoku(1500000, 2028), C.kyuyoShotoku(1500000, 2029)]), J([760000, 700000, 810000, 810000, 650000]));
eq("取った生命保険料・地震保険料控除", J([C.lifeIT(100000, 2026), C.lifeIT(100000, 2027), C.lifeIT(130000, 2027), C.lifeMaxIT(2027), C.quakeMaxIT(2026), C.quakeMaxIT(2027)]), J([40000, 55000, 60000, 150000, 50000, 70000]));
C.setFetchedIncomeTax({ bracket: { from: 2020 }, basic: "x" });
eq("形のおかしい税率は使わない", J([C.incomeTax(1000000, 2027), C.basicIT(2027, 4000000)]), J([51000, 1040000]));
C.setFetchedIncomeTax(null);
C.setFetchedDisability({ from: 2027, general: 300000, special: 450000 });
eq("取った障害者控除（住民税は変えない）", J([C.disabilityDeduction("一般", 2026).it, C.disabilityDeduction("一般", 2027), C.disabilityDeduction("特別", 2027).it]), J([270000, { it: 300000, rt: 260000, diff: 10000 }, 450000]));
C.setFetchedDisability(null);
// 標準税率が変わっても、自治体独自の上乗せ・引き下げはそのまま足す
var RS = [{ from: 2024, cityRate: 6, prefRate: 4 }], place = function (pref, city) { Object.assign(RS[0], M.municipalityPreset(pref, city, 2026), { auto: true }); };
place("愛知県", "名古屋市");
eq("税率が同じなら行を足さない", J([C.syncResidentSetting(RS, 2026, M.municipalityPreset), RS.length]), J([false, 1]));
M.setFetchedStandard({ from: 2027, city: 7, pref: 3, desCity: 8.5, desPref: 1.5, flatCity: 3200, flatPref: 1100, forest: 1200 });
eq("取った標準税率＋名古屋市の減税・愛知県の上乗せ", J(M.municipalityPreset("愛知県", "名古屋市", 2027)), J({ pref: "愛知県", city: "名古屋市", designated: true, cityRate: 8.2, prefRate: 1.5, flatCity: 3000, flatPref: 2800 }));
eq("前の年度は組み込みの標準税率", M.municipalityPreset("愛知県", "名古屋市", 2026).cityRate, 7.7);
eq("税率が変わった年度から新しい行になり、前の年度の行は残る", J([C.syncResidentSetting(RS, 2027, M.municipalityPreset), RS.map(function (r) { return [r.from, r.cityRate, r.auto]; })]), J([true, [[2024, 7.7, true], [2027, 8.2, true]]]));
var RM = [{ from: 2024, cityRate: 5, pref: "愛知県", city: "名古屋市", auto: false }];
eq("手で直した設定は自動で変えない", J([C.syncResidentSetting(RM, 2027, M.municipalityPreset), RM.length, RM[0].cityRate]), J([false, 1, 5]));
M.setFetchedStandard(null);
var ML = P("domain/tax/municipalityList.js").MUNICIPALITIES;
eq("市区町村は 47 都道府県で 1,747（東京23区を含む）", J([Object.keys(ML).length, Object.values(ML).reduce(function (n, v) { return n + v.length; }, 0), ML["東京都"].indexOf("千代田区") >= 0]), J([47, 1747, true]));
eq("都道府県の名前が税率の表とそろっている", J(Object.keys(ML)), J(M.PREF_NAMES));
eq("指定都市・独自の税率の市が市区町村の一覧にある", MD.DESIGNATED_CITIES.concat(MD.OTHER_CITIES).filter(function (c) { return (ML[c.pref] || []).indexOf(c.name) < 0; }).map(function (c) { return c.name; }).length, 0);
eq("その都道府県の市区町村を選べる", J([M.citiesOf("神奈川県").slice(0, 3), M.citiesOf("神奈川県").indexOf("鎌倉市") >= 0, M.citiesOf("").length]), J([["横浜市", "川崎市", "相模原市"], true, 0]));
eq("上乗せの課税期間が過ぎた年度は知らせる", M.presetWarnings("広島県", "", 2027).length, 1);
eq("課税期間の中なら知らせない", M.presetWarnings("広島県", "", 2026).length, 0);

console.log("OK " + ok + " / NG " + ng);
process.exit(ng ? 1 : 0);
