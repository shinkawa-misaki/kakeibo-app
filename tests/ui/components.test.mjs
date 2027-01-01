// ui 層の部品（表示の書式・入力セル・選択肢・設定の行・はじめにやること）のテスト:  node tests/ui/components.test.mjs
// 画面を開かずに、部品が組み立てる HTML の文字列を確かめる（ブラウザで動かす確認は e2e.test.mjs と device.test.mjs）
import { spec } from "../lib/spec.mjs";
import { yen, sgn, esc, mLabel, dLabel, ymLabel } from "../../public/ui/format.js";
import { app, viewState } from "../../public/ui/app.js";
import { cell, acell, fixedCell, payCell, labelOptions, assetOptions, rcell } from "../../public/ui/cells.js";
import { insuranceRows } from "../../public/ui/parts/insurance.js";
import { firstStepsCard } from "../../public/ui/parts/firstSteps.js";
import { rowAssetSelect } from "../../public/ui/parts/rowAsset.js";
import { gripButton, dropIndex, edgeSpeed } from "../../public/ui/parts/dragRows.js";
import { swipeStep, canScroll } from "../../public/ui/parts/swipeTabs.js";
import { ratesFor } from "../../public/domain/payroll/payrollTables.js";

const { describe, it, eq, ok, done } = spec("ui/components");
// 部品が読む家計簿（app.store.doc）を入れ替える
const withDoc = doc => { app.store = { doc }; };
// 選択肢の [value, 文字, selected, disabled] を取り出す
const options = html => [...html.matchAll(/<option value="([^"]*)"([^>]*)>([^<]*)<\/option>/g)].map(m => [m[1], m[3], /selected/.test(m[2]), /disabled/.test(m[2])]);
// 設定の表の行の見出し
const heads = html => [...html.matchAll(/<tr><td class="t">([^<]+)<\/td>/g)].map(m => m[1]);

describe("表示の書式（format.js）", () => {
  it("金額は円未満を四捨五入して 3 桁ごとに区切る", () => eq([yen(1234567), yen(1234.5), yen(-980), yen(0)], ["1,234,567", "1,235", "-980", "0"]));
  it("金額が空・null・数でないときは空の文字", () => eq([yen(null), yen(undefined), yen(""), yen("abc")], ["", "", "", ""]));
  it("数の文字も金額として出す", () => eq(yen("300000"), "300,000"));
  it("マイナスは neg、0 とプラスは pos の色", () => eq([sgn(-1), sgn(0), sgn(5)], ["neg", "pos", "pos"]));
  it("HTML の特別な文字をエスケープする", () => eq(esc(`<img src="x" onerror=alert(1)>&`), "&lt;img src=&quot;x&quot; onerror=alert(1)&gt;&amp;"));
  it("null・undefined は空の文字、数は文字にしてエスケープする", () => eq([esc(null), esc(undefined), esc(0)], ["", "", "0"]));
  it("月・日付の見出しは先頭の 0 を付けない", () => eq([mLabel("2026-03"), ymLabel("2026-11"), dLabel("2026-03-05"), dLabel("2027-01-10")], ["3月", "11月", "3/5", "1/10"]));
});

describe("左右に払ってタブを移る（swipeTabs.js）", () => {
  it("左へ払うと右どなり、右へ払うと左どなり", () => eq([swipeStep({ dx: -120, dy: 10, ms: 200 }), swipeStep({ dx: 120, dy: -10, ms: 200 })], [1, -1]));
  it("短い動き・斜めの動き・ゆっくりした動きでは移らない", () => eq([swipeStep({ dx: -59, dy: 0, ms: 200 }), swipeStep({ dx: -100, dy: 60, ms: 200 }), swipeStep({ dx: -200, dy: 0, ms: 900 })], [0, 0, 0]));
  it("横に送れる表は、その向きにまだ送れるときだけ先に送る", () => { const el = x => ({ scrollWidth: 500, clientWidth: 300, scrollLeft: x });
    eq([canScroll(el(0), 1), canScroll(el(0), -1), canScroll(el(200), 1), canScroll(el(200), -1), canScroll({ scrollWidth: 300, clientWidth: 300, scrollLeft: 0 }, 1)], [true, false, false, true, false]); });
});

describe("入力セル（cells.js）", () => {
  withDoc({ overview: { incomes: [{ values: { "2026-01-27": 2000, formulas: { "2026-01-27": "=1200+800" } } }] } });
  it("文字の欄は値をそのまま、エスケープして入れ、読み上げ用の名前を付ける", () => {
    const h = cell("overview|incomes|0|name", `給与"<b>`, "w", "収入の項目名");
    eq([h.includes(`value="給与&quot;&lt;b&gt;"`), h.includes(`aria-label="収入の項目名"`), h.includes("title=")], [true, true, false]);
  });
  it("金額の欄は 3 桁区切りで出し、式が使えることを title で伝える", () => { const h = cell("a|b", 1234567); eq([h.includes(`value="1,234,567"`), h.includes("式も使えます")], [true, true]); });
  it("式で入れた金額の欄には data-formula を付け、title に式を出す", () => {
    const h = cell("overview|incomes|0|values|2026-01-27", 2000);
    eq([h.includes(`data-formula="=1200+800"`), h.includes("式: =1200+800。")], [true, true]);
  });
  it("式を入れたあと値だけが変わった欄には、合わない式を出さない", () => {
    withDoc({ overview: { incomes: [{ values: { "2026-01-27": 999, formulas: { "2026-01-27": "=1200+800" } } }] } });
    eq(cell("overview|incomes|0|values|2026-01-27", 999).includes("data-formula"), false);
  });
  it("自動計算の欄: 空なら自動の値を薄く（placeholder）、入っていれば手入力", () => {
    const a = acell("x|y", null, 15000), b = acell("x|y", 14000, 15000);
    eq([a.includes(`value=""`), a.includes(`placeholder="15,000"`), a.includes("自動計算"), b.includes(`value="14,000"`), b.includes("手入力")], [true, true, true, true, true]);
  });
  it("直せない額は入力欄にせず文字で出す", () => eq(fixedCell("s|k", "9.15", "自動"), `<span class="fixed" data-path="s|k" title="自動">9.15</span>`));
  it("給与明細の欄: ふだんは文字、✎ の行だけ入力欄", () => {
    eq([payCell("r|health", null, 14655, false).startsWith("<span"), payCell("r|health", null, 14655, false).includes("14,655"), payCell("r|health", null, 14655, true).startsWith("<input")], [true, true, true]);
  });
  it("給与明細の欄: 実績の額があればそれを出し、✎ で直せると伝える", () => { const h = payCell("r|health", 15000, 14655, false); eq([h.includes(">15,000<"), h.includes("実績の額")], [true, true]); });
  it("料率の欄は丸めずに出す", () => ok(rcell("s|healthRate", 4.635).includes(`value="4.635"`)));
});

describe("選択肢（cells.js）", () => {
  it("ラベルは（未分類）・一覧・振替の順で、今のラベルを選ぶ", () => eq(options(labelOptions(["食費", "外食費", "振替"], "外食費")).map(o => [o[0], o[2]]), [["", false], ["食費", false], ["外食費", true], ["振替", false]]));
  it("一覧に無いラベルは、選んだ状態で見せるが選べない", () => eq(options(labelOptions(["食費"], "消したラベル"))[1], ["消したラベル", "消したラベル（一覧に無いラベル）", true, true]));
  it("ラベルの名前はエスケープする", () => ok(labelOptions(["<b>"], "").includes("&lt;b&gt;")));
  it("資産: 消した資産を指していても、選んだ状態で出す", () => eq(options(assetOptions([{ id: "as1", name: "財布" }], "as9")).map(o => [o[0], o[1], o[2]]), [["", "（資産なし）", false], ["as1", "財布", false], ["as9", "（消した資産）", true]]));
  it("資産: 空の選択肢の文字を変えられ、出さないこともできる。除く資産は出さない", () => {
    const as = [{ id: "as1", name: "財布" }, { id: "as2", name: "みずほ" }];
    eq([options(assetOptions(as, "", { none: "未設定" }))[0][1], options(assetOptions(as, "as1", { none: null, except: "as2" })).map(o => o[0])], ["未設定", ["as1"]]);
  });
  it("収支の項目の資産: 前に文字で入れた口座は、選び直すまでそのまま見せる", () => {
    withDoc({ assets: [{ id: "as1", name: "財布", kind: "cash" }] });
    const h = rowAssetSelect("in", { id: "in1", name: "給与", account: "旧銀行" }, "入る先");
    eq([options(h)[0], h.includes(`aria-label="給与 の入る先"`)], [["*", "旧銀行（資産に無い口座）", true, false], true]);
  });
});

describe("社会保険の設定の行（parts/insurance.js）", () => {
  const rows = (S, choose) => heads(insuranceRows(S, ratesFor(S, "2026-06"), choose));
  it("初期設定で種類をまだ選んでいなければ「選んでください」を出し、種類と雇用保険の行だけ", () => {
    const h = insuranceRows({}, ratesFor({}, "2026-06"), true);
    eq([options(h)[0], heads(h)], [["", "選んでください", true, false], ["健康保険", "雇用保険料率 %"]]);
  });
  it("給与タブでは、選んでいない家計簿を「共済組合・その他」（手入力）として出す", () => eq([options(insuranceRows({}, ratesFor({}, "2026-06"))).find(o => o[2])[0], rows({})], ["共済組合・その他", ["健康保険", "健康保険料率 %", "厚生年金保険料率 %", "雇用保険料率 %", "子ども・子育て支援金率 %"]]));
  it("協会けんぽは支部と介護保険の行を出す", () => eq(rows({ healthKind: "協会けんぽ", healthPref: "東京都" }), ["健康保険", "支部", "介護保険", "健康保険料率 %", "厚生年金保険料率 %", "雇用保険料率 %", "子ども・子育て支援金率 %"]));
  it("健康保険組合は組合の行を出し、一覧の組合なら介護保険の行も出す", () => eq([rows({ healthKind: "健康保険組合" }), rows({ healthKind: "健康保険組合", healthUnion: "日立健康保険組合" })].map(r => r.slice(0, 3)), [["健康保険", "組合", "健康保険料率 %"], ["健康保険", "組合", "介護保険"]]));
  it("国民健康保険・国民年金は健康保険料率の行を出さない", () => eq(rows({ healthKind: "国民健康保険・国民年金" }), ["健康保険", "厚生年金保険料率 %", "雇用保険料率 %", "子ども・子育て支援金率 %"]));
  it("自動で入る料率は入力欄にせず文字で、手入力の料率は入力欄で出す", () => {
    const auto = insuranceRows({ healthKind: "協会けんぽ", healthPref: "東京都" }, ratesFor({ healthKind: "協会けんぽ", healthPref: "東京都" }, "2026-06"));
    const manual = insuranceRows({ healthKind: "共済組合・その他", healthRate: 4.6 }, ratesFor({ healthKind: "共済組合・その他", healthRate: 4.6 }, "2026-06"));
    eq([/<span class="fixed" data-path="salary\|settings\|healthRate"/.test(auto), /<input class="c r" data-path="salary\|settings\|healthRate"[^>]*value="4.6"/.test(manual)], [true, true]);
  });
});

describe("はじめにやること（parts/firstSteps.js）", () => {
  const blank = { transactions: [], salary: { rows: [] }, overview: { incomes: [{ values: {} }], expenses: [] } };
  it("何も済んでいなければ 0 / 4 済みで、今のタブ以外に「やってみる」を出す", () => {
    viewState.tab = "overview"; const h = firstStepsCard(blank);
    eq([h.includes("0 / 4 済み"), (h.match(/data-first-go=/g) || []).length, h.includes(`data-first-go="overview"`)], [true, 3, false]);
  });
  it("済んだものには ✅ を付け、「やってみる」を出さない", () => {
    const h = firstStepsCard({ ...blank, transactions: [{ date: "2026-01-01", amount: 1, label: "" }] });
    const done1 = h.split("<li").find(l => l.startsWith(` class="ok"`)) || "";
    eq([h.includes("1 / 4 済み"), done1.includes("✅"), done1.includes("data-first-go"), (h.match(/data-first-go=/g) || []).length], [true, true, false, 2]);
  });
  it("すべて済んだら出さない", () => eq(firstStepsCard({ transactions: [{ label: "食費" }], salary: { rows: [{}] }, overview: { incomes: [{ values: { "2026-01-27": 1 } }], expenses: [] } }), ""));
});

describe("貼り付けの取り込み（dialogs/importDialogs.js）", () => {
  // 探した要素を覚えておく小さな document（oninput を呼んで、プレビューに書いた文字を読むため）。このファイルだけのプロセスで動く
  const els = new Map();
  globalThis.document = { querySelector: s => { if (s === "#impAsset") return null; if (!els.has(s)) els.set(s, { value: "", innerHTML: "", showModal() {} }); return els.get(s); } };
  it("貼り付けた文字を読み、過去の明細から推測したラベルをプレビューに出す", async () => {
    const { createServices } = await import("../../public/application/services.js");
    const { openPaste } = await import("../../public/ui/dialogs/importDialogs.js");
    const doc = { labels: ["食費"], assets: [], transactions: [{ date: "2026-10-01", amount: 100, deposit: 0, description: "PAYPAY", label: "食費" }] };
    const store = { doc, commit() {} };
    Object.assign(app, { store, services: createServices(store) });
    openPaste();
    els.get("#pasteText").value = "2026/11/23\t5599\t\tPAYPAY\t7552";
    els.get("#pasteText").oninput();
    ok(/1 件を認識/.test(els.get("#pastePrev").innerHTML) && /2026-11-23 出金5,599 .*PAYPAY → 食費/.test(els.get("#pastePrev").innerHTML), els.get("#pastePrev").innerHTML);
  });
});

describe("行の並べ替え（parts/dragRows.js）", () => {
  it("つまみは一覧の名前と番号を持ち、名前をエスケープした読み上げの名前が付く", () => {
    const h = gripButton("ex", 3, `<b>"食費"`);
    eq([/data-grip="ex"/.test(h), /data-i="3"/.test(h), /aria-label="「&lt;b&gt;&quot;食費&quot;」の行を並べ替え（↑↓ キーで動かす）"/.test(h), /<b>/.test(h), /type="button"/.test(h)], [true, true, true, false, true]);
  });
  it("名前の無い行は「名前なし」と読み上げる", () => ok(/「名前なし」/.test(gripButton("b", 0, ""))));
  it("つまみは、知らせに使う名前（エスケープ済み）を data-name に持つ", () => eq([/data-name="&lt;b&gt;"/.test(gripButton("b", 0, "<b>")), /data-name="名前なし"/.test(gripButton("b", 0, null))], [true, true]));
  // 行の真ん中の高さ 10・30・50・70 の 4 行
  const mids = [10, 30, 50, 70];
  it("落とした高さより上にある行の数が行き先（自分の行を抜いたあとの番号）", () => eq(
    [dropIndex(mids, 0, 60), dropIndex(mids, 0, 99), dropIndex(mids, 3, 20), dropIndex(mids, 3, 0), dropIndex(mids, 1, 25), dropIndex(mids, 1, 35)],
    [2, 3, 1, 0, 1, 1]));
  it("枠の上下の端 40px に近づくと、その向きへ送る（端に近いほど速く、最大 16）", () => eq(
    [edgeSpeed(300, 100, 500), edgeSpeed(140, 100, 500), edgeSpeed(120, 100, 500), edgeSpeed(100, 100, 500), edgeSpeed(0, 100, 500), edgeSpeed(480, 100, 500), edgeSpeed(500, 100, 500), edgeSpeed(900, 100, 500)],
    [0, 0, -8, -16, -16, 8, 16, 16]));
});

await done();
