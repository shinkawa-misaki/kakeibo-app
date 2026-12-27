// 源泉徴収票の読み取りのテスト:  node tests/slip.test.js
// slip-items.json は、国税庁の様式に架空の値を入れた PDF から取り出した文字と位置 [文字, x, y, 幅]
var fs = require("fs"), path = require("path");
var S = require(path.join(__dirname, "..", "public", "domain/tax/withholdingSlip.js"));
var J = JSON.parse(fs.readFileSync(path.join(__dirname, "slip-items.json"), "utf8")), ok = 0, ng = 0;
function eq(name, got, want) { got = JSON.stringify(got); want = JSON.stringify(want); if (got === want) ok++; else { ng++; console.log("NG " + name + ":\n   got  " + got + "\n   want " + want); } }
var pages = function (k, f) { return J[k].map(function (p) { return p.map(function (i) { return (f || function (x) { return x; })({ s: i[0], x: i[1], y: i[2], w: i[3] }); }); }); };
var pick = function (o, ks) { return ks.split(" ").map(function (k) { return o[k]; }); };
var err = function (f) { try { f(); return ""; } catch (e) { return e.message; } };
var MONEY = "year salary income dedTotal withheld social lifeDed quake loan special", LIFE = "lifeGeneral oldLife lifeKaigo lifePension oldPension spouseIncome", WHO = "spouse depGeneral depSpecific depElderly depParent disability single student";

var a = S.readSlip(pages("入力用PDF"));
eq("入力用PDF（1 マス 1 文字の欄）の金額", pick(a, MONEY), [2026, 8970000, 6973000, 3033127, 224900, 1533327, 115000, 44800, 140000, null]);
eq("入力用PDF の保険料と配偶者の所得", pick(a, LIFE), [24000, 36000, 48000, 53000, 72000, 150000]);
eq("入力用PDF の家族（老人は 2 人のうち同居 1 人）", pick(a, WHO), ["一般", 1, 1, 1, 1, "一般", "", "該当"]);
eq("計算に入らないものは知らせる", a.warnings.map(function (w) { return w.slice(0, 6); }), ["住宅ローン控", "旧制度の生命"]);

var b = S.readSlip(pages("受給者交付用"));
eq("受給者交付用（3 桁ごとに分けた金額）", pick(b, MONEY), [2025, 5870000, 4254400, 2326110, 96400, 836110, 40000, 12000, null, 630000]);
eq("受給者交付用の家族・本人", pick(b, WHO), ["老人", 1, 2, 0, 1, "特別", "ひとり親", ""]);
eq("ひとり親は、前に選んだ父・母を残す", [S.slipToInputs(b, { single: "ひとり親（父）" }).single, S.slipToInputs(b).single], ["ひとり親（父）", "ひとり親（母）"]);
eq("人数は文字、0 人は空、特定親族特別控除はその欄へ（その他には入れない）", pick(S.slipToInputs(b), "depSpecific depElderly relative otherDed"), ["2", "", 630000, undefined]);

var c = S.readSlip(pages("2024年分まで"));
eq("前の様式（内書き・摘要の前職分は使わない）", pick(c, MONEY), [2024, 3500000, 2370000, 1000000, 69900, 512345, 0, 5000, null, undefined]);
eq("前の様式の家族・本人", pick(c, WHO), ["", 2, 0, 0, 0, "", "寡婦", ""]);

eq("大きさが違っても読める（1.6 倍）", pick(S.readSlip(pages("受給者交付用", function (i) { return { s: i.s, x: i.x * 1.6 + 20, y: i.y * 1.6 + 40, w: i.w * 1.6 }; })), MONEY + " " + WHO), pick(b, MONEY + " " + WHO));
eq("金額が読み違いらしいときは知らせる", S.readSlip(pages("受給者交付用", function (i) { return i.s === "870" ? { s: "370", x: i.x, y: i.y, w: i.w } : i; })).warnings[0].slice(0, 4), "支払金額");
// 枠と見出しが画像で、値だけが文字の票（架空の値）
var img = function (dx, k, over) { return [[["08", 125.5, 15.8, 14.2], ["10001", 279.3, 28.3, 16.2], ["給与・賞与", 16, 119.6, 70], ["4", 109.8, 119.6, 8.9], ["800", 121.7, 119.6, 26.2], ["000", 151.1, 119.6, 26.2], ["3", 192.4, 119.6, 8.9], [over || "400", 203.2, 119.6, 26.2], ["000", 231.5, 119.6, 26.2],
  ["2", 269, 119.6, 8.9], ["113", 278.8, 119.6, 26.8], ["000", 307, 119.6, 26.2], ["65", 364, 119.6, 17.6], ["700", 383.7, 119.6, 26.2], ["703", 111.4, 204.3, 26.2], ["000", 139.1, 204.3, 26.2], ["70", 200.5, 204.3, 17.6], ["000", 220.6, 204.3, 26.2], ["200,000", 77.2, 272.3, 34.7], ["40,000", 227.1, 272.3, 29.2], ["1,040,000", 303.8, 339.1, 30], ["○", 129.3, 522.2, 10.8], ["12", 377.1, 523.9, 10.7]]
  .map(function (i) { return { s: i[0], x: (i[1] + dx) * k, y: i[2] * k, w: i[3] * k }; })]; };
var im = S.readSlip(img(0, 1)), big = img(0, 1.5); big[0].width = 630;
eq("見出しが画像の票: 金額・保険料・本人の丸印を読む", pick(im, MONEY + " lifeGeneral lifeKaigo oldLife disability spouse depGeneral"), [2026, 4800000, 3400000, 2113000, 65700, 703000, 70000, null, null, null, 200000, 40000, null, "一般", "", 0]);
eq("見出しが画像の票: 紙の大きさが違っても読む", S.readSlip(big), im);
eq("見出しが画像の票: 検算が合わなければ、取り違えのおそれがあるので読まない", [err(function () { S.readSlip(img(0, 1, "900")); }), err(function () { S.readSlip(img(-60, 1)); })].map(function (m) { return m.slice(0, 18); }), Array(2).fill("給与所得の源泉徴収票の形が見つかりま"));
eq("文字の無い PDF", err(function () { S.readSlip([[], []]); }).slice(0, 20), "この PDF には文字が入っていません（");
eq("源泉徴収票でない PDF", err(function () { S.readSlip([[{ s: "退職所得の源泉徴収票 支払金額 源泉徴収税額", x: 0, y: 0, w: 200 }]]); }).slice(0, 18), "給与所得の源泉徴収票の形が見つかりま");
eq("今の値との比べ方", [S.sameInput(undefined, 0), S.sameInput(undefined, ""), S.sameInput("1", "1"), S.sameInput(100, 100), S.sameInput(0, 5)], [true, true, true, true, false]);
console.log("OK " + ok + " / NG " + ng); process.exit(ng ? 1 : 0);
