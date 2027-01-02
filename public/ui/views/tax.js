// 税金タブ: 選んだ 1 年分の所得税・年末調整・翌年度の住民税・ふるさと納税の上限目安・可処分所得、自治体の設定
import { app, viewState as V } from "../app.js";
import { $, yen, sgn, esc } from "../format.js";
import { cell, acell, rcell, fixedCell } from "../cells.js";
import { isPhone } from "../parts/phone.js";
import { fetchedMessage, placeSelects, bindPlace } from "../parts/municipality.js";
import { openSlip } from "../dialogs/slipDialog.js";
import { computeAll } from "../../domain/payroll/payrollYear.js";
import { DISABILITY_KINDS } from "../../domain/tax/disability.js";
import { SPOUSE_KINDS, SINGLE_KINDS, STUDENT_KINDS } from "../../domain/tax/personalDeductions.js";
import { residentSettingIndex } from "../../domain/tax/residentTax.js";
import { presetWarnings } from "../../domain/tax/municipalities.js";

const pct = x => x == null ? "" : (x * 100).toFixed(1) + "%";

export function renderTax(){
  const D = app.store.doc, S = app.services, R = computeAll(D), T = D.tax, ys = R.years;
  const now = new Date().getFullYear();
  // 表示する年。選んでいなければ今年（計算できる年に今年が無ければ一番新しい年）
  // 選べる年。給与も税金の入力も無いときは今年だけ
  const yl = ys.length ? ys : [now];
  if (!yl.includes(V.taxYear)) V.taxYear = yl.includes(now) ? now : yl.at(-1);
  const y = V.taxYear, t = R.tax[y], ty = y, yi = yl.indexOf(y);
  const inp = (y, k) => T.years[y]?.[k];
  const row = (label, f, cls = "") => `<tr class="${cls}"><td class="t sticky">${label}</td><td>${t ? f(t, y) : ""}</td></tr>`;
  const irow = (label, k) => `<tr class=""><td class="t sticky">${label}</td><td>${acell(`tax|years|${y}|${k}`, inp(y, k), 0)}</td></tr>`;
  // 給与タブか計算から出る額。出たら文字で見せ、出ない年だけ入力できる
  const arow = (label, k, how) => {
    const f = R.inputs[y]?.from[k], path = `tax|years|${y}|${k}`;
    return `<tr class=""><td class="t sticky">${label}</td><td>${f?.locked ? fixedCell(path, yen(f.auto), how) : acell(path, inp(y, k), f?.add ? 0 : f?.auto ?? "")}${f?.add ? `<div class="hint" style="white-space:normal">自分で納めた額。給与から引かれた ${yen(f.auto ?? 0)} は自動で足します</div>` : ""}</td></tr>`;
  };
  // 住民税を過去の所得や明細から出せないときに、入力してほしいことと、自動で出す方法を添える
  const residentHint = () => {
    if (!t || R.inputs[y].from.residentPaid?.locked) return "";
    const why = t.residentNeeds.length ? `${t.residentNeeds.map(n => `${n}年`).join("・")}の給与収入が分からないので、1〜12月に払った額を入れてください。その年の源泉徴収票を取り込むと自動で出ます`
      : t.residentRough ? "給与の明細が途中までの年から計算した目安です。違うときは、払った額を入れてください" : "";
    return why ? `<div class="hint" style="white-space:normal">${why}</div>` : "";
  };
  const srow = (label, k, opts) => `<tr class=""><td class="t sticky">${label}</td><td><select class="c" data-path="tax|years|${y}|${k}" aria-label="${y}年 ${label}">${opts.map(o => `<option value="${o}" ${(inp(y, k) ?? "") === o ? "selected" : ""}>${o || "なし"}</option>`).join("")}</select></td></tr>`;
  // 最初の枠の年の見出しにだけ、給与明細が 12 か月そろっていない注意を添える
  const partial = R.auto[y] && R.auto[y].months < 12 && (inp(y, "salary") ?? "") === ""
    ? `<br><span class="neg" style="font-weight:400" title="給与タブにこの年の給与の明細が ${R.auto[y].months} か月分しかないので、年額として不完全">${R.auto[y].months}か月分のみ</span>` : "";
  // セクションごとに 1 つの表。枠の外に見出し、枠の一番上に年の行を置き、行を角丸の外枠で囲む
  const section = (title, rows, full = false, sum = "") => {
    const body = rows.join("\n"), i = body.lastIndexOf('<tr class="');
    const table = `<table class="frames one"><tbody>
      <tr class="colhead start"><td class="t">項目</td><td>${y}年${full ? partial : ""}</td></tr>
      ${body.slice(0, i)}<tr class="end ${body.slice(i + 11)}
    </tbody></table>`;
    return phone ? `<details class="fold in tsec" data-fold="tax-${title.slice(0, 3)}"><summary><span class="ovlabel">${title}</span><b>${sum}</b></summary>${table}</details>`
      : `<div class="tsec"><div class="ovlabel">${title}</div>${table}</div>`;
  };
  // 家族・医療費などの控除で、入れてある項目の数
  const DED = ["spouse", "spouseIncome", "depGeneral", "depSpecific", "depElderly", "depParent", "single", "student", "medical", "ideco", "relative", "disability", "otherDed"];
  const dedN = DED.filter(k => inp(y, k)).length;
  const over = t && (Number(inp(t.year, "furusato")) || 0) > t.furusatoLimit;
  // 住民税の自治体設定は、表示中の年に払う年度（その年の 6月〜翌5月に天引きされる分）に使う 1 行だけを見せる。
  // その年の所得にかかる住民税（翌年度）は、次の年の画面の設定を使う
  const fy = y, ri = residentSettingIndex(T.resident, fy), rs = T.resident[ri];
  // 自治体を選んで入れた税率は文字で見せる。「手で直す」を押すと入力できる
  const lock = !!(rs.auto && rs.city), rate = (k, plain) => lock ? fixedCell(`tax|resident|${ri}|${k}`, plain ? rs[k] : yen(rs[k]), "自治体から自動で入れた値") : (plain ? rcell : cell)(`tax|resident|${ri}|${k}`, rs[k]);
  const reiwa = v => `R${v - 2018}`;
  // 税率・控除の金額を取った日と、読めなかった項目
  const ratesInfo = () => {
    const I = app.rates?.info || {}, d = s => s ? s.slice(0, 10).replaceAll("-", "/") : "";
    const head = I.fetchedAt
      ? `所得税の税率・控除（国税庁）と住民税の標準税率（総務省）${I.asOf ? `（${I.asOf}年時点の法令）` : ""}を ${d(I.fetchedAt)} に取得。1 年たつと自動で取り直します`
      : "税率・控除の金額は、まだ国税庁から取っていません（アプリに組み込んだ値で計算）";
    const err = (I.errors || []).length ? `<br><span class="neg">⚠️ 読めなかった項目は前の値か組み込みの値のまま: ${I.errors.map(esc).join("／")}</span>` : "";
    return `${head} <button class="b" id="ratesNow">今すぐ取得</button>${err}`;
  };
  const phone = isPhone(); // スマホは、合計を先に見せ、内訳はセクションごとに畳む（見出しに主な額を出す）
  const place = `  <details class="fold" data-fold="tax-resident"><summary>🏙️ 住民税の自治体設定（${fy}年度）</summary><div class="body">
    <div class="row" style="margin-bottom:8px"><span class="hint">${fy}年度（${reiwa(fy)}）の住民税（${fy}年6月〜${fy + 1}年5月に天引き・${fy - 1}年の所得から計算）に使う設定。${y}年の所得の住民税（${y + 1}年度）は ${y + 1}年の画面の設定を使います${rs.from < fy ? `。${rs.from}年度（${reiwa(rs.from)}）からの設定を引き続き使っています` : ""}${rs.from > fy ? `。${fy}年度の設定が無いので ${rs.from}年度の設定を使っています` : ""}</span>
      <span class="sp"></span>${lock ? `<button class="b" id="rsManual" title="自治体独自の上乗せなどを直すとき。年 1 回の自動更新は止まります（自治体を選び直すと自動に戻ります）">税率を手で直す</button>` : ""}${rs.from === fy ? "" : `<button class="b" id="addRs" title="引っ越しや税率の変更があったときに">＋ ${fy}年度から設定を変える</button>`}</div>
    <div class="row rsplace" style="margin-bottom:8px">
      ${placeSelects(rs)}
      <span class="hint">${fy}年1月1日に住民票があった自治体を選ぶと、税率と均等割が入り、今年の税率をまだ取っていなければ国税庁・総務省から取ります。以後は年に 1 回、自動で更新します（会社の所在地ではありません）</span>
    </div>
    ${presetWarnings(rs.pref, rs.city, fy).map(w => `<p class="hint neg">⚠️ ${esc(w)}。延長されていればそのまま、終わっていれば均等割・税率を直してください</p>`).join("")}
    <div class="scroll"><table id="rst" class="frames boxed">
      <thead><tr><th>適用年度</th><th>市民税率 %</th><th>県民税率 %</th><th class="t">指定都市</th><th>均等割 市</th><th>均等割 県</th></tr></thead>
      <tbody><tr>
        <td data-l="適用年度">${rs.from}年度（${reiwa(rs.from)}）</td><td data-l="市民税率 %">${rate("cityRate", true)}</td><td data-l="県民税率 %">${rate("prefRate", true)}</td>
        <td class="t" data-l="指定都市">${lock ? `<span class="fixed">${rs.designated ? "該当" : "—"}</span>` : `<input type="checkbox" data-des="${ri}" ${rs.designated ? "checked" : ""} aria-label="指定都市">`}</td>
        <td data-l="均等割 市">${rate("flatCity")}</td><td data-l="均等割 県">${rate("flatPref")}</td></tr></tbody></table></div>
    <p class="note">政令指定都市は市 8%・県 2% で、ふるさと納税・調整控除の市県の割り振りも 8:2（調整控除は 4:1）。一般の市町村は 6:4（調整控除 3:2）。県が独自に上乗せしている税（超過課税）があれば、その分を県民税率に足してください。均等割には森林環境税を含めて入れてください。自動で取るのは標準税率で、自治体独自の上乗せは 2026年度の公表資料からアプリに組み込んだ値です。自治体から入れた値は「税率を手で直す」を押すと直せます。手で直した設定は自動で更新しません（自治体を選び直すと自動に戻ります）。</p>
  </div></details>
`;
  $("#view").innerHTML = `
  <div class="period">
    <button class="b ic" id="tyPrev" title="前の年" aria-label="前の年" ${yi <= 0 ? "disabled" : ""}>‹</button>
    <select class="f" id="tyYear" aria-label="年">${yl.map(v => `<option value="${v}" ${v === y ? "selected" : ""}>${v}年（R${v - 2018}）</option>`).join("")}</select>
    <button class="b ic" id="tyNext" title="次の年" aria-label="次の年" ${yi >= yl.length - 1 ? "disabled" : ""}>›</button>
    <span class="hint">${y}年の所得の税金。住民税は ${y + 1}年度（${y + 1}年6月〜翌5月）に引かれる分</span>
    ${y === now || !yl.includes(now) ? "" : `<button class="b" id="tyNow">今年へ</button>`}
  </div>
${phone ? "" : place}  <div class="kpis center">
    <div class="kpi"><div class="l">${ty}年分 所得税（年税額）</div><div class="v">${yen(t?.incomeTax)}</div></div>
    <div class="kpi"><div class="l">${ty}年分 年末調整の見込み</div><div class="v ${t ? sgn(t.yearEnd) : ""}">${t ? (t.yearEnd >= 0 ? "還付 " : "徴収 ") + yen(Math.abs(t.yearEnd)) : ""}</div></div>
    <div class="kpi"><div class="l">${t ? t.fiscal : ""}年度 住民税（6月〜翌5月）</div><div class="v">${yen(t?.resident)}</div><div class="hint">月 ${yen(t?.residentMonthly)}（6月 ${yen(t?.residentFirst)}）</div></div>
    <div class="kpi"><div class="l">${ty}年 可処分所得</div><div class="v">${t?.disposable == null ? "—" : yen(t.disposable)}</div><div class="hint">${t?.disposable == null ? "下の表に、払った住民税を入れてください" : `月平均 ${yen(t.disposableMonthly)}（収入の ${pct(t.disposableRate)}）`}</div></div>
    <div class="kpi"><div class="l">${ty}年 ふるさと納税の上限目安</div><div class="v ${over ? "neg" : ""}">${yen(t?.furusatoLimit)}</div><div class="hint">寄附 ${yen(inp(t?.year, "furusato") || 0)}${over ? "（上限超え）" : ""}</div></div>
  </div>
  <div class="card">
    <h2>${y}年の税金計算 <span class="sp"></span><button class="b" id="slipBtn">📄 源泉徴収票（PDF）を取り込む</button></h2>
    <div id="taxt" class="tgrid">
      <div class="tcol">
      ${section("給与・保険料・寄附", [
        arow("給与収入", "salary", "給与タブの総支給の合計（賞与込み）。直すときは給与タブで"),
        arow("社会保険料", "social", "給与タブの社会保険料の合計。直すときは給与タブで"),
        arow("源泉徴収された所得税", "withheld", "給与タブの所得税の合計。直すときは給与タブで"),
        irow("生命保険料（一般）", "lifeGeneral"),
        irow("介護医療保険料", "lifeKaigo"),
        irow("個人年金保険料", "lifePension"),
        irow("地震保険料", "quake"),
        irow("ふるさと納税の寄附額", "furusato"),
        arow(`住民税（その年に払った額）${residentHint()}`, "residentPaid", "給与タブの住民税の合計。明細の無い月は、前の年の所得から計算した額")
      ], true, t?.disposable == null ? `<span class="need">要入力</span>` : yen(R.inputs[y]?.from.salary?.locked ? R.inputs[y].from.salary.auto : inp(y, "salary") ?? R.inputs[y]?.from.salary?.auto))}
      ${section("家族・医療費などの控除（年齢は 12/31 時点）", [
        srow("配偶者（70歳以上は老人）", "spouse", SPOUSE_KINDS),
        irow("配偶者の合計所得", "spouseIncome"),
        srow("扶養 16〜18・23〜69歳（人）", "depGeneral", ["", "1", "2", "3", "4", "5"]),
        srow("扶養 19〜22歳（人）", "depSpecific", ["", "1", "2", "3", "4", "5"]),
        srow("扶養 70歳以上（人）", "depElderly", ["", "1", "2", "3", "4", "5"]),
        srow("扶養 70歳以上の同居の親（人）", "depParent", ["", "1", "2", "3", "4", "5"]),
        srow("寡婦・ひとり親", "single", SINGLE_KINDS),
        srow("勤労学生", "student", STUDENT_KINDS),
        irow("医療費（保険などで補填された分を引く）", "medical"),
        irow("iDeCo・小規模企業共済の掛金", "ideco"),
        irow("特定親族特別控除（所得税の額。19〜22歳で所得が扶養の要件を超える親族）", "relative"),
        srow("障害者控除（本人）", "disability", DISABILITY_KINDS),
        irow("その他の所得控除", "otherDed")
      ], false, dedN ? `${dedN} 件` : "なし")}
      <p class="hint" id="ratesInfo">${ratesInfo()}</p>
      </div>
      <div class="tcol">
      ${section("所得税（その年の分）", [
        row("給与所得（控除後）", r => yen(r.gIT)),
        row("基礎控除", r => yen(r.basicIT)),
        row("生命保険料控除", r => yen(r.lifeIT)),
        row("障害者控除", r => yen(r.disabIT)),
        row("配偶者・扶養・ひとり親など", r => yen(r.persIT.spouse + r.persIT.dep + r.persIT.single + r.persIT.student)),
        row("医療費控除・iDeCo など", r => yen(r.persIT.medical + r.persIT.ideco + r.persIT.relative)),
        row("所得控除の合計", r => yen(r.dedIT)),
        row("課税所得", r => yen(r.taxableIT)),
        row("所得税（復興税込み）", r => `<b>${yen(r.incomeTax)}</b>`, "sum"),
        row("年末調整（＋還付／−徴収）", r => `<span class="${sgn(r.yearEnd)}">${yen(r.yearEnd)}</span>`)
      ], false, yen(t?.incomeTax))}
      ${section("ふるさと納税", [
        row("控除上限の目安", r => `<span class="${(Number(inp(r.year, "furusato")) || 0) > r.furusatoLimit ? "neg" : ""}">${yen(r.furusatoLimit)}</span>`)
      ], false, yen(t?.furusatoLimit))}
      </div>
      <div class="tcol">
      ${section("住民税（翌年度）", [
        row("年度", r => `${r.fiscal}年度`),
        row("所得控除の合計", r => yen(r.dedRT)),
        row("課税所得", r => yen(r.taxableRT)),
        row("所得割（控除前）市／県", r => `${yen(r.preCity)}<br><span class="muted">${yen(r.prePref)}</span>`),
        row("調整控除 市／県", r => `${yen(r.adjCity)}<br><span class="muted">${yen(r.adjPref)}</span>`),
        row("ふるさと納税の控除 市／県", r => `${yen(r.furuCity)}<br><span class="muted">${yen(r.furuPref)}</span>`),
        row("所得割 市／県", r => `${yen(r.wariCity)}<br><span class="muted">${yen(r.wariPref)}</span>`),
        row("均等割 市／県", r => `${yen(r.flatCity)}<br><span class="muted">${yen(r.flatPref)}</span>`),
        row("住民税の合計", r => `<b>${yen(r.resident)}</b>${r.exempt ? `<br><span class="muted">${r.exempt === "all" ? "非課税" : "所得割は非課税"}</span>` : ""}`, "sum"),
        row("月額（6月／7月〜翌5月）", r => `${yen(r.residentFirst)}<br><span class="muted">${yen(r.residentMonthly)}</span>`)
      ], false, yen(t?.resident))}
      </div>
    </div>
  </div>
  ${phone ? place : ""}
  <details class="fold" data-fold="tax-basis"><summary>📖 計算の前提</summary><div class="body">
    <div class="note">
      <b>所得税</b>: 2025年分は基礎控除の特例（所得 489万以下 68万 など）と給与所得控除の最低 65万。2026・2027年分は基礎控除 104万（所得 489万以下）／67万（655万以下）／62万、給与所得控除の最低 74万。<br>
      <b>障害者控除</b>: 本人が障害者なら、一般は所得税 27万・住民税 26万、特別障害者は所得税 40万・住民税 30万。住民税の調整控除の人的控除差にも、一般 1万・特別 10万を足す。<br>
      <b>家族・医療費などの控除</b>: 配偶者控除は所得税 38万（老人 48万）・住民税 33万（老人 38万）で、本人の合計所得 900万超から段階的に減り 1000万超はなし。配偶者の合計所得が扶養の要件（2025年分 58万・2026年分から 62万、住民税は 2026年度 58万・2027年度から 62万）を超えると、133万までは配偶者特別控除。扶養控除は所得税 38万／19〜22歳 63万／70歳以上 48万／同居の親 58万、住民税 33万／45万／38万／45万（16歳未満は対象外）。寡婦 27万（住民税 26万）、ひとり親 35万（2027年分から 38万、住民税 30万・2028年度から 33万）は本人の合計所得 500万以下。勤労学生 27万（住民税 26万）。医療費控除は 10万円か所得の 5% の少ない方を超えた分（上限 200万）。iDeCo などの掛金は全額。19〜22歳の親族の所得が扶養の要件を超えるときは、特定親族特別控除の欄に所得税の額（源泉徴収票の額）を入れてください。<br>
      <b>住民税</b>: 基礎控除 43万、調整控除は、基礎控除の差 5万に人的控除の差（障害者・配偶者・扶養・寡婦／ひとり親・勤労学生）を足して計算する（単身で控除が基礎控除だけなら 2,500円。合計所得 2,500万超はなし）。特定親族特別控除は、所得税の額を 45万で抑えた額。合計所得が非課税の基準（1級地: 35万 × 本人・同一生計配偶者・扶養親族の人数 ＋ 10万。家族がいれば均等割は ＋21万・所得割は ＋32万。障害者・寡婦・ひとり親は 135万）以下なら 0 にする。16歳未満の子は数えない。生命保険料控除は新制度で計算。<br>
      <b>可処分所得</b>: 給与収入 − 社会保険料 − 所得税（年税額）− その年の 1〜12月に払った住民税。住民税は給与明細の額を使い、明細の無い月は年度の見込み（前年の所得から計算した額）で埋める。通勤手当は含めず、ふるさと納税の寄附は引かない。<br>
      <b>ふるさと納税</b>: ワンストップ特例（確定申告なし）を前提に、基本分・特例分・申告特例分を住民税から控除。上限目安は特例分が所得割の 2 割に収まる寄附額。<br>
      <b>源泉徴収</b>: 支払った年の分の月額表（甲欄。年に 1 回、自動で取得）。賞与は「賞与に対する源泉徴収税額の算出率の表」で、前月の給与（社会保険料控除後）から率を引く。前月の給与が無いか賞与がその 10 倍を超えるときは月額表で計算（計算期間 6 か月とみなす）。<br>
      所得金額調整控除（給与 850万超で 23歳未満の扶養親族か特別障害者がいるとき）は扱わない。雑損控除など、上の欄に無い所得控除は「その他の所得控除」に合計で入れてください（所得税・住民税の両方に同じ額で入る）。
    </div>
  </div></details>`;
  $("#slipBtn").onclick = openSlip;
  $("#addRs") && ($("#addRs").onclick = () => S.addResidentSetting(fy));
  $("#rsManual") && ($("#rsManual").onclick = () => S.unlockResident(ri));
  $("#ratesNow").onclick = async e => {
    e.target.disabled = true; e.target.textContent = "取得中…";
    try { await app.rates.refresh(); app.setStatus(fetchedMessage()); }
    catch (err) { app.setStatus("税率・控除の金額を取れませんでした: " + err.message); }
    app.whenIdle(() => S.syncResidentRates(now));
  };
  bindPlace(ri, fy);
  $("#rst").onchange = e => { const c = e.target.closest("[data-des]"); if (c) S.setDesignated(c.dataset.des, c.checked); };
  const go = v => { V.taxYear = v; app.render(); };
  $("#tyYear").onchange = e => go(Number(e.target.value));
  $("#tyPrev").onclick = () => yi > 0 && go(yl[yi - 1]);
  $("#tyNext").onclick = () => yi < yl.length - 1 && go(yl[yi + 1]);
  $("#tyNow") && ($("#tyNow").onclick = () => go(now));
}
