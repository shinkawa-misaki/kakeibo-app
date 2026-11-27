// 明細 CSV の取り込みのテスト:  node tests/csv.test.js
// CSV はいろいろな銀行・カードの形を真似た架空のもの
var path = require("path");
var X = require(path.join(__dirname, "..", "public", "infrastructure", "bankCsv.js"));
var ok = 0, ng = 0;
function eq(name, got, want) {
  var g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) ok++; else { ng++; console.log("NG " + name + ":\n  got  " + g + "\n  want " + w); }
}
function run(text) { var rows = X.parseCSV(text), map = X.guessMapping(rows); return { map: map, tx: X.toTransactions(rows, map) }; }

// --- 値の読み方 ---
eq("日付 2026/11/3", X.parseDate("2026/11/3"), "2026-11-03");
eq("日付 2026-11-03", X.parseDate("2026-11-03"), "2026-11-03");
eq("日付 2026年11月3日", X.parseDate("2026年11月3日"), "2026-11-03");
eq("日付 20261103", X.parseDate("20261103"), "2026-11-03");
eq("日付 時刻つき", X.parseDate("2026/11/03 12:34"), "2026-11-03");
eq("日付でないもの", X.parseDate("11月分"), null);
eq("金額 1,234", X.parseAmount("1,234"), 1234);
eq("金額 ¥1,234円", X.parseAmount("¥1,234円"), 1234);
eq("金額 -500", X.parseAmount("-500"), -500);
eq("金額 △500", X.parseAmount("△500"), -500);
eq("金額 (500)", X.parseAmount("(500)"), -500);
eq("金額でないもの", X.parseAmount("PAYPAY"), null);

// --- CSV の分割（引用符の中のカンマ・改行・"" ） ---
eq("引用符", X.parseCSV('a,"1,234","x ""y"""\r\nb,2,"改\n行"\n'), [["a", "1,234", 'x "y"'], ["b", "2", "改\n行"]]);
eq("タブ区切り", X.parseCSV("2026/11/23\t5599\t\tPAYPAY\t7552"), [["2026/11/23", "5599", "", "PAYPAY", "7552"]]);
eq("空行は捨てる", X.parseCSV("a,b\n\n,\nc,d\n").length, 2);

// --- 銀行（見出しあり、出金・入金・残高が別の列） ---
var bank = run('日付,摘要,出金,入金,残高\n2026/11/01,"ｶﾞｽ ﾄｳｷﾖｳ","3,210",,"96,790"\n2026/11/25,給与,,"300,000","396,790"\n');
eq("銀行 列の推測", [bank.map.header, bank.map.date, bank.map.desc, bank.map.out, bank.map.in, bank.map.balance], [true, 0, 1, 2, 3, 4]);
eq("銀行 明細", bank.tx, [
  { date: "2026-11-01", amount: 3210, deposit: 0, description: "ｶﾞｽ ﾄｳｷﾖｳ", balance: 96790 },
  { date: "2026-11-25", amount: 0, deposit: 300000, description: "給与", balance: 396790 }]);

// --- カード（前置きの行があり、見出しの後に明細。金額は 1 列） ---
var card = run('カード名称,サンプルカード\nお支払日,2026/12/10\n利用日,利用店名・商品名,利用者,支払方法,利用金額,支払手数料,支払総額\n2026/11/02,AMAZON.CO.JP,本人,1回払い,"2,480",0,"2,480"\n2026/11/05,コンビニ,本人,1回払い,398,0,398\n');
eq("カード 前置きを飛ばす", card.map.skip, 3);
eq("カード 列の推測", [card.map.date, card.map.desc, card.map.out, card.map.in], [0, 1, 4, -1]);
eq("カード 明細", card.tx.map(function (t) { return [t.date, t.amount, t.deposit, t.description]; }),
   [["2026-11-02", 2480, 0, "AMAZON.CO.JP"], ["2026-11-05", 398, 0, "コンビニ"]]);

// --- 入出金が 1 列で ± の銀行 ---
var signed = run("取引日,入出金(円),取引後残高(円),入出金内容\n20261101,-1200,98800,デビット ｽｰﾊﾟｰ\n20261110,5000,103800,振込 ﾔﾏﾀﾞ\n");
eq("± 列の推測", [signed.map.date, signed.map.signed, signed.map.balance, signed.map.desc], [0, 1, 2, 3]);
eq("± マイナスは出金、プラスは入金", signed.tx.map(function (t) { return [t.date, t.amount, t.deposit]; }),
   [["2026-11-01", 1200, 0], ["2026-11-10", 0, 5000]]);

// --- 見出しなし（貼り付けと同じ並び: 日付, 出金, 入金, 内容, 残高） ---
var raw = run("2026/11/23\t5599\t\tPAYPAY\t7552\n2026/11/24\t\t1000\tATM\t8552\n");
eq("見出しなし", raw.map.header, false);
eq("見出しなし 明細", raw.tx.map(function (t) { return [t.date, t.amount, t.deposit, t.description, t.balance]; }),
   [["2026-11-23", 5599, 0, "PAYPAY", 7552], ["2026-11-24", 0, 1000, "ATM", 8552]]);

// --- 列を手で選び直す ---
var rows = X.parseCSV("利用日,内容,金額\n2026/11/02,返品,-980\n2026/11/03,本,1500\n");
var m = X.guessMapping(rows);
eq("金額にマイナスがあれば ± の列", m.signed, 2);
m.signed = -1; m.out = 2; // 「出金」の列として選び直しても、マイナス（返品）は入金になる
eq("出金の列のマイナスは入金", X.toTransactions(rows, m).map(function (t) { return [t.amount, t.deposit]; }), [[0, 980], [1500, 0]]);

// --- 日付の無い行・金額 0 の行は飛ばす ---
eq("合計行などは飛ばす", run("日付,内容,金額\n2026/11/01,A,100\n合計,,100\n2026/11/02,B,0\n").tx.length, 1);

// --- 文字コード（Shift_JIS を自動判定）。TextDecoder が Shift_JIS に対応している環境だけ ---
var canSjis = false;
try { new (require("util").TextDecoder)("shift_jis"); canSjis = true; } catch (e) {}
if (canSjis && typeof TextDecoder === "undefined") global.TextDecoder = require("util").TextDecoder;
if (canSjis) {
  var sjis = Buffer.from([0x93, 0xfa, 0x95, 0x74]); // 「日付」
  eq("Shift_JIS を判定", X.decode(sjis), { text: "日付", encoding: "shift_jis" });
  eq("UTF-8（BOM 付き）", X.decode(Buffer.from("﻿日付", "utf8")), { text: "日付", encoding: "utf-8" });
} else console.log("（この node は Shift_JIS の TextDecoder が無いので文字コードのテストは省略）");

console.log("OK " + ok + " / NG " + ng);
process.exit(ng ? 1 : 0);
