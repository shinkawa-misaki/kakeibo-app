/* 給与・税金の計算（ブラウザと node の両方で使う）
 *
 * 所得税: 令和2年分〜。令和7年分（基礎控除の特例・給与所得控除65万円）、
 *         令和8・9年分（基礎控除 104万/67万/62万、給与所得控除の最低保障 74万円）を反映。
 * 住民税: 基礎控除 43万円。所得割の税率・均等割・指定都市かどうかは設定（tax.resident）で持つ。
 * ふるさと納税はワンストップ特例（確定申告なし）を前提にする。
 */
(function (root) {
  "use strict";
  // 小数の誤差（2500×0.2 = 499.99… など）で 1 円ずれないよう、わずかに足してから切り捨てる
  var floor = function (x) { return Math.floor(x + 1e-6); };
  var f100 = function (x) { return floor(x / 100) * 100; };
  var f1000 = function (x) { return floor(x / 1000) * 1000; };
  // 社会保険料の端数: 50銭以下切り捨て、50銭超は切り上げ
  var rhd = function (x) { var i = floor(x); return x - i > 0.5 + 1e-9 ? i + 1 : i; };
  var nz = function (v) { return v === null || v === undefined || v === "" || isNaN(v) ? null : Number(v); };
  var pick = function (v, d) { var n = nz(v); return n === null ? d : n; };

  /* ---------- 社会保険・源泉徴収 ---------- */
  function stdMonthly(table, pay) {
    var s = table[0][0];
    for (var i = 0; i < table.length; i++) if (pay >= table[i][1]) s = table[i][0];
    return s;
  }
  function withholding(W, taxable, dep) {
    dep = Math.max(0, Math.min(7, dep || 0));
    var t = W.table;
    if (taxable < t[0][0]) return 0; // 表の最初の行より下は 0 円（令和8年分 105,000円、令和9年分 111,000円）
    for (var i = 0; i < t.length; i++) if (taxable >= t[i][0] && taxable < t[i][1]) return t[i][2][dep];
    var base = null;
    for (var j = 0; j < W.over.length; j++) if (taxable >= W.over[j][0]) base = W.over[j];
    if (!base) return 0;
    return floor(base[1][dep] + (taxable - base[0]) * base[2] / 100); // 1円未満切り捨て
  }

  // 支払月に使う月額表。令和9年分（2027年1月の支払分から）は改正後の表
  function whTable(ref, ym) {
    var w9 = ref.withholding2027;
    return w9 && ym >= w9.from ? w9 : ref.withholding;
  }
  /* 賞与の源泉徴収（国税庁「賞与に対する源泉徴収税額の算出率の表」甲欄）
   * bonusTaxable: 賞与から社会保険料を引いた額、prevTaxable: 前月の給与から社会保険料を引いた額（無ければ null）
   * 前月の給与が無いとき、または賞与が前月の給与の 10 倍を超えるときは、月額表で計算する（賞与の計算期間は 6 か月とみなす） */
  function bonusTax(ref, ym, bonusTaxable, prevTaxable, dep, fallbackRate) {
    dep = Math.max(0, Math.min(7, dep || 0));
    var B = ref.bonusRates, y = ym.slice(0, 4), key = null;
    if (B) Object.keys(B).forEach(function (k) { if (/^\d{4}$/.test(k) && k <= y && (!key || k > key)) key = k; });
    if (!key) return { tax: floor(bonusTaxable * (fallbackRate || 0) / 100), rate: fallbackRate || 0 };
    if (bonusTaxable <= 0) return { tax: 0, rate: 0 };
    var W = whTable(ref, ym), prev = prevTaxable || 0;
    if (!prevTaxable || bonusTaxable > prev * 10) {
      var tax = (withholding(W, prev + bonusTaxable / 6, dep) - withholding(W, prev, dep)) * 6;
      return { tax: floor(tax), rate: null, special: true };
    }
    var R = B[key], lows = R.lows[dep], i = 0;
    for (var j = 0; j < lows.length; j++) if (prev >= lows[j] * 1000) i = j;
    return { tax: floor(bonusTaxable * R.rates[i] / 100), rate: R.rates[i] };
  }

  /* ---------- 所得税・住民税の各種控除 ---------- */
  function kyuyoShotoku(x, year, resident) {
    if (!x || x <= 0) return 0;
    var min = year <= 2024 ? 550000 : year === 2025 ? 650000 : (year <= 2027 && !resident) ? 740000 : 690000;
    var tier;
    // 2024年分まで: 別表第五の 162.5万円前後は式どおりにならない（162.4万〜162.8万は 1,074,000 など）
    if (year <= 2024 && x >= 1619000 && x < 1628000)
      return x < 1620000 ? 1069000 : x < 1622000 ? 1070000 : x < 1624000 ? 1072000 : 1074000;
    if (x < 6600000) {
      var A = floor(x / 4000) * 4000;
      tier = x < 1800000 ? A * 0.6 + 100000 : x < 3600000 ? A * 0.7 - 80000 : A * 0.8 - 440000;
    } else if (x < 8500000) tier = floor(x * 0.9) - 1100000;
    else tier = x - 1950000;
    return Math.max(0, floor(Math.min(x - min, tier)));
  }
  function basicIT(year, total) {
    if (total > 25000000) return 0;
    if (total > 24500000) return 160000;
    if (total > 24000000) return 320000;
    if (year <= 2024) return 480000;
    if (total > 23500000) return 480000;
    if (year === 2025) return total <= 1320000 ? 950000 : total <= 3360000 ? 880000 : total <= 4890000 ? 680000 : total <= 6550000 ? 630000 : 580000;
    if (year <= 2027) return total <= 4890000 ? 1040000 : total <= 6550000 ? 670000 : 620000;
    return 620000;
  }
  function basicRT(total) { return total > 25000000 ? 0 : total > 24500000 ? 150000 : total > 24000000 ? 290000 : 430000; }
  // 生命保険料控除（新制度）。区分ごと
  function lifeIT(p) { p = p || 0; return Math.ceil(p <= 20000 ? p : p <= 40000 ? p / 2 + 10000 : p <= 80000 ? p / 4 + 20000 : 40000); }
  function lifeRT(p) { p = p || 0; return Math.ceil(p <= 12000 ? p : p <= 32000 ? p / 2 + 6000 : p <= 56000 ? p / 4 + 14000 : 28000); }
  var BR = [[1949000, 5, 0], [3299000, 10, 97500], [6949000, 20, 427500], [8999000, 23, 636000],
            [17999000, 33, 1536000], [39999000, 40, 2796000], [Infinity, 45, 4796000]];
  function bracket(t) { for (var i = 0; i < BR.length; i++) if (t <= BR[i][0]) return BR[i]; }
  function incomeTax(taxable) { // 復興特別所得税込み、100円未満切り捨て
    if (taxable <= 0) return 0;
    var b = bracket(taxable);
    return f100(floor(taxable * b[1] / 100 - b[2]) * 1.021);
  }

  function residentSetting(list, fiscal) {
    var s = list[0];
    for (var i = 0; i < list.length; i++) if (fiscal >= list[i].from) s = list[i];
    return s;
  }

  /* 1 年分（所得の年 y）の所得税と、翌年度の住民税 */
  function taxYear(y, inp, auto, rs) {
    var r = { year: y, fiscal: y + 1 };
    r.salary = pick(inp.salary, auto ? auto.salary : null);
    if (r.salary === null) return null;
    r.social = pick(inp.social, auto ? auto.social : 0);
    r.withheld = pick(inp.withheld, auto ? auto.withheld : 0);
    var other = pick(inp.otherDed, 0);
    r.gIT = kyuyoShotoku(r.salary, y, false);
    r.gRT = kyuyoShotoku(r.salary, y, true);
    // 所得税
    r.lifeIT = Math.min(120000, lifeIT(inp.lifeGeneral) + lifeIT(inp.lifeKaigo) + lifeIT(inp.lifePension));
    r.quakeIT = Math.min(50000, pick(inp.quake, 0));
    r.basicIT = basicIT(y, r.gIT);
    r.dedIT = r.social + r.lifeIT + r.quakeIT + r.basicIT + other;
    r.taxableIT = f1000(Math.max(0, r.gIT - r.dedIT));
    r.incomeTax = incomeTax(r.taxableIT);
    r.yearEnd = r.withheld - r.incomeTax; // プラスなら還付
    // 住民税（翌年度）
    r.lifeRT = Math.min(70000, lifeRT(inp.lifeGeneral) + lifeRT(inp.lifeKaigo) + lifeRT(inp.lifePension));
    r.quakeRT = Math.min(25000, floor(pick(inp.quake, 0) / 2));
    r.basicRT = basicRT(r.gRT);
    r.dedRT = r.social + r.lifeRT + r.quakeRT + r.basicRT + other;
    r.taxableRT = f1000(Math.max(0, r.gRT - r.dedRT));
    var cr = rs.cityRate / 100, pr = rs.prefRate / 100;
    r.preCity = floor(r.taxableRT * cr);
    r.prePref = floor(r.taxableRT * pr);
    // 調整控除（単身：人的控除差 5万円）
    var diff = 50000;
    var adj = r.taxableRT <= 2000000 ? Math.min(diff, r.taxableRT) * 0.05 : Math.max(diff - (r.taxableRT - 2000000), 50000) * 0.05;
    var cShare = rs.designated ? 0.8 : 0.6; // 市の取り分（指定都市 8:2、一般 6:4）
    r.adjCity = Math.min(r.preCity, floor(adj * cShare));
    r.adjPref = Math.min(r.prePref, floor(adj * (1 - cShare)));
    var aftC = r.preCity - r.adjCity, aftP = r.prePref - r.adjPref;
    // ふるさと納税
    var D = pick(inp.furusato, 0), base = Math.max(0, D - 2000);
    var b = bracket(Math.max(0, r.taxableRT - diff)), itr = r.taxableRT - diff > 0 ? b[1] / 100 * 1.021 : 0;
    r.itRate = r.taxableRT - diff > 0 ? b[1] : 0;
    var tok = base * (0.9 - itr);
    var tC = Math.min(floor(tok * cShare), floor(aftC * 0.2)), tP = Math.min(floor(tok * (1 - cShare)), floor(aftP * 0.2));
    var ratio = itr / (0.9 - itr);
    r.furuCity = floor(base * 0.1 * cShare) + tC + floor(tC * ratio);
    r.furuPref = floor(base * 0.1 * (1 - cShare)) + tP + floor(tP * ratio);
    r.wariCity = f100(Math.max(0, aftC - r.furuCity));
    r.wariPref = f100(Math.max(0, aftP - r.furuPref));
    r.flatCity = rs.flatCity; r.flatPref = rs.flatPref;
    r.resident = r.wariCity + r.wariPref + r.flatCity + r.flatPref;
    r.residentMonthly = f100(r.resident / 12);
    r.residentFirst = r.resident - r.residentMonthly * 11;
    r.furusatoLimit = f1000((aftC + aftP) * 0.2 / (0.9 - itr) + 2000);
    r.rs = rs;
    return r;
  }

  // 厚生年金の標準報酬月額の上限（2025年改正法: 2027年9月 68万、2028年9月 71万、2029年9月 75万）
  // 保険料は翌月の給与で引かれる前提で、支給月で判定する
  function pensionCap(ym) {
    return ym >= "2029-10" ? 750000 : ym >= "2028-10" ? 710000 : ym >= "2027-10" ? 680000 : 650000;
  }

  /* 給与 1 行の計算（空欄の項目だけ自動計算する）
   * stdAuto: 定時決定で決まった標準報酬月額（computeAll が渡す。無ければその月の報酬から）
   * prevTaxable: 賞与のとき、前月の給与の社会保険料控除後の額（算出率の表を引くのに使う） */
  function salaryRow(row, S, ref, stdAuto, prevTaxable) {
    var c = { auto: {} };
    var gross = pick(row.gross, 0), commute = pick(row.commute, 0), bonus = row.kind === "賞与";
    var set = function (k, v) { var n = nz(row[k]); c[k] = n === null ? v : n; if (n === null) c.auto[k] = true; };
    set("std", bonus ? f1000(gross) : (stdAuto || stdMonthly(ref.stdTable, gross + commute)));
    // 子ども・子育て支援金（本人負担）。健康保険と同じ標準報酬にかかる
    var childOn = nz(S.childRate) && row.ym >= (S.childFrom || "2026-05");
    set("child", childOn ? rhd(c.std * S.childRate / 100) : 0);
    // 健康保険は（健保＋支援金）の料率でまとめて端数処理し、支援金を引いた額（例: 標準報酬 300,000、健保 4.885%＋支援金 0.115% → 300,000×5%=15,000 − 345 = 14,655）
    set("health", childOn ? rhd(c.std * (S.healthRate + S.childRate) / 100) - c.child : rhd(c.std * S.healthRate / 100));
    set("pension", rhd(Math.min(c.std, bonus ? 1500000 : pensionCap(row.ym)) * S.pensionRate / 100));
    set("employ", rhd((gross + commute) * S.employRate / 100));
    c.social = c.health + c.pension + c.employ + c.child;
    c.taxable = gross - c.social; // 通勤手当は非課税
    if (bonus) {
      var bt = bonusTax(ref, row.ym, c.taxable, prevTaxable, S.dependents, S.bonusTaxRate);
      c.bonusRate = bt.rate; c.bonusSpecial = !!bt.special; c.bonusTaxCalc = bt.tax;
      set("incomeTax", bt.tax);
    } else set("incomeTax", withholding(whTable(ref, row.ym), c.taxable, S.dependents));
    c.gross = gross; c.commute = commute;
    return c;
  }

  /* 全体の計算 */
  function computeAll(D) {
    var S = D.salary.settings, ref = D.ref, rows = D.salary.rows;
    var calc = {}, auto = {};
    // 定時決定: その年の 4〜6月の報酬の平均で標準報酬月額を決め、10月支給分（9月分の保険料）から翌年9月支給分まで使う。
    // 4〜6月の給与が無い年は、その月の報酬で決める（随時改定は扱わない）
    var pay = {};
    rows.forEach(function (r) { if (r.kind !== "賞与") pay[r.ym] = pick(r.gross, 0) + pick(r.commute, 0); });
    var teiji = {};
    var stdOf = function (y) {
      if (!(y in teiji)) {
        var ms = [y + "-04", y + "-05", y + "-06"].filter(function (k) { return k in pay; });
        teiji[y] = ms.length ? stdMonthly(ref.stdTable, ms.reduce(function (a, k) { return a + pay[k]; }, 0) / ms.length) : null;
      }
      return teiji[y];
    };
    // 給与を先に計算し、賞与はその前月の給与（社会保険料控除後）で算出率を引く
    var prevTaxable = {};
    var prevYm = function (ym) { var y = Number(ym.slice(0, 4)), m = Number(ym.slice(5)) - 1; if (!m) { y--; m = 12; } return y + "-" + (m < 10 ? "0" : "") + m; };
    var ordered = rows.filter(function (r) { return r.kind !== "賞与"; }).concat(rows.filter(function (r) { return r.kind === "賞与"; }));
    ordered.forEach(function (r) {
      var y = Number(r.ym.slice(0, 4)), m = Number(r.ym.slice(5)), bonus = r.kind === "賞与";
      var c = salaryRow(r, S, ref, bonus ? null : stdOf(m >= 10 ? y : y - 1), bonus ? prevTaxable[prevYm(r.ym)] : null); calc[r.id] = c;
      if (!bonus) prevTaxable[r.ym] = c.taxable;
      auto[y] = auto[y] || { salary: 0, social: 0, withheld: 0, months: 0 };
      auto[y].salary += c.gross; auto[y].social += c.social; auto[y].withheld += c.incomeTax; auto[y].months++;
    });
    var ys = {};
    Object.keys(D.tax.years).forEach(function (y) { ys[y] = 1; });
    Object.keys(auto).forEach(function (y) { ys[y] = 1; });
    var years = Object.keys(ys).map(Number).sort();
    var tax = {};
    years.forEach(function (y) {
      tax[y] = taxYear(y, D.tax.years[y] || {}, auto[y], residentSetting(D.tax.resident, y + 1));
    });
    // 住民税（給与天引き）: 6月〜翌5月が 1 年度。前年の所得で決まる。
    // 同じ年度の 7月以降に実額（手入力）があれば、その年度の残りの月もその額にする（決定通知の額が正）
    var known = {};
    rows.slice().sort(function (a, b) { return a.ym < b.ym ? -1 : 1; }).forEach(function (r) {
      var y = Number(r.ym.slice(0, 4)), m = Number(r.ym.slice(5)), n = nz(r.residentTax);
      if (r.kind !== "賞与" && m !== 6 && n !== null && n > 0) known[m >= 6 ? y : y - 1] = n;
    });
    rows.forEach(function (r) {
      var c = calc[r.id], y = Number(r.ym.slice(0, 4)), m = Number(r.ym.slice(5));
      var v = 0;
      if (r.kind !== "賞与") {
        var fiscal = m >= 6 ? y : y - 1, t = tax[fiscal - 1];
        if (fiscal in known && m !== 6) v = known[fiscal];
        else if (t) v = m === 6 ? t.residentFirst : t.residentMonthly;
        else c.residentUnknown = true;
      }
      var n = nz(r.residentTax);
      c.residentTax = n === null ? v : n;
      if (n === null) c.auto.residentTax = true;
      // 年末調整は 12月の給与で精算する（＋還付／−徴収）
      c.yearEnd = 0;
      if (r.kind !== "賞与" && m === 12) {
        var ye = nz(r.yearEnd), ty = tax[y];
        c.yearEnd = ye !== null ? ye : (ty ? ty.yearEnd : 0);
        if (ye === null) c.auto.yearEnd = true;
      }
      c.net = c.gross + c.commute - c.social - c.incomeTax - c.residentTax + c.yearEnd;
    });
    return { rows: calc, tax: tax, years: years, auto: auto };
  }

  var api = { computeAll: computeAll, salaryRow: salaryRow, taxYear: taxYear, withholding: withholding, whTable: whTable, bonusTax: bonusTax,
              stdMonthly: stdMonthly, pensionCap: pensionCap, basicIT: basicIT, lifeIT: lifeIT, lifeRT: lifeRT, kyuyoShotoku: kyuyoShotoku, incomeTax: incomeTax, residentSetting: residentSetting };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.Calc = api;
})(this);
