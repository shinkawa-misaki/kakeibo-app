/* 銀行・カードの明細 CSV を読む（ブラウザと node の両方で動くように ES5 で書く）
 *   decode(buf)          文字コードを判定して文字列にする（UTF-8 → だめなら Shift_JIS）
 *   parseCSV(text)       引用符・改行・タブ区切りに対応して 2 次元配列にする
 *   guessMapping(rows)   見出し行と、日付・出金・入金・金額(±)・内容・残高の列を推測する
 *   toTransactions(rows, map)  明細の配列にする（日付の無い行は飛ばす）
 */
(function (root) {
  "use strict";

  function decode(buf, enc) {
    var bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    var text;
    if (enc && enc !== "auto") text = new TextDecoder(enc).decode(bytes);
    else {
      try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); enc = "utf-8"; }
      catch (e) { text = new TextDecoder("shift_jis").decode(bytes); enc = "shift_jis"; }
    }
    return { text: text.replace(/^﻿/, ""), encoding: enc };
  }

  function parseCSV(text) {
    var first = (text.split(/\r?\n/)[0] || "");
    var sep = first.indexOf("\t") >= 0 && first.indexOf(",") < 0 ? "\t" : ",";
    var rows = [], row = [], cell = "", q = false;
    for (var i = 0; i < text.length; i++) {
      var ch = text[i];
      if (q) {
        if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
        else cell += ch;
      } else if (ch === '"' && cell === "") q = true;
      else if (ch === sep) { row.push(cell); cell = ""; }
      else if (ch === "\n" || ch === "\r") {
        if (ch === "\r" && text[i + 1] === "\n") i++;
        row.push(cell); rows.push(row); row = []; cell = "";
      } else cell += ch;
    }
    if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
    return rows.filter(function (r) { return r.some(function (c) { return c.trim() !== ""; }); })
               .map(function (r) { return r.map(function (c) { return c.trim(); }); });
  }

  function pad(n) { return (n < 10 ? "0" : "") + Number(n); }
  function parseDate(s) {
    s = String(s || "").trim();
    var m = s.match(/^(\d{4})[\/\-.年](\d{1,2})[\/\-.月](\d{1,2})日?(\s.*)?$/);
    if (!m) m = s.match(/^(\d{4})(\d{2})(\d{2})$/);
    if (!m) return null;
    var y = +m[1], mo = +m[2], d = +m[3];
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    return y + "-" + pad(mo) + "-" + pad(d);
  }
  // "1,234" "¥1,234" "1,234円" "-500" "△500" "▲500" "(500)" → 数値。数字でなければ null
  function parseAmount(s) {
    s = String(s == null ? "" : s).trim();
    if (!s) return null;
    var neg = /^[-−△▲]/.test(s) || /^\(.*\)$/.test(s);
    var t = s.replace(/^[-−△▲+]/, "").replace(/^\((.*)\)$/, "$1").replace(/[,¥￥円\s]/g, "");
    if (!/^\d+(\.\d+)?$/.test(t)) return null;
    var v = Number(t);
    return neg ? -v : v;
  }

  var HEAD = {
    date: /日付|年月日|取引日|利用日|ご利用日|お取引日|日時|date/i,
    out: /出金|お支払|支払金額|引出|お引出|ご利用金額|利用金額|請求金額|debit|withdraw/i,
    in: /入金|預入|お預入|お預り|credit|deposit/i,
    signed: /入出金|入金・出金|入金\/出金/,
    amount: /金額|amount/i,
    desc: /内容|摘要|利用店|ご利用先|利用先|お取引内容|取引内容|明細|店名|description|merchant/i,
    balance: /残高|balance/i,
  };

  function guessMapping(rows) {
    var map = { header: false, date: -1, out: -1, in: -1, signed: -1, desc: -1, balance: -1 };
    if (!rows.length) return map;
    var width = Math.max.apply(null, rows.map(function (r) { return r.length; }));
    var hasDate = function (r) { return r.some(function (c) { return parseDate(c); }); };
    // 見出し行: 先頭 15 行のうち、日付の列名と金額か内容の列名があり、日付の値を含まない行
    var isHead = function (r) {
      var has = function (re) { return r.some(function (c) { return re.test(c); }); };
      return !hasDate(r) && has(HEAD.date) && (has(HEAD.out) || has(HEAD.in) || has(HEAD.signed) || has(HEAD.amount) || has(HEAD.desc));
    };
    var firstData = -1;
    for (var h = 0; h < Math.min(rows.length, 15); h++) if (isHead(rows[h])) { firstData = h + 1; break; }
    if (firstData < 0) { firstData = 0; while (firstData < rows.length && !hasDate(rows[firstData])) firstData++; }
    if (firstData >= rows.length) return map;
    map.header = firstData > 0;
    map.skip = firstData; // 見出し（と前置きの行）の数
    var head = map.header ? rows[firstData - 1] : [];
    var used = {};
    var byHead = function (key) {
      for (var i = 0; i < head.length; i++) if (!used[i] && HEAD[key].test(head[i])) { used[i] = 1; return i; }
      return -1;
    };
    var data = rows.slice(firstData);
    var anyNeg = function (k) { return data.some(function (r) { var v = parseAmount(r[k]); return v !== null && v < 0; }); };
    if (map.header) {
      map.balance = byHead("balance");
      map.date = byHead("date");
      map.signed = byHead("signed"); // 「入出金」は「出金」より先に見る
      if (map.signed < 0) { map.out = byHead("out"); map.in = byHead("in"); }
      if (map.signed < 0 && map.out < 0 && map.in < 0) {
        var a = byHead("amount"); // ただの「金額」: マイナスがあれば ±、無ければ出金
        if (a >= 0) { if (anyNeg(a)) map.signed = a; else map.out = a; }
      }
      map.desc = byHead("desc");
    }
    // 見出しで決まらなかった列は中身から推測する
    var ratio = function (i, f) {
      var n = 0, ok = 0;
      data.forEach(function (r) { var c = r[i]; if (c != null && c !== "") { n++; if (f(c)) ok++; } });
      return n ? ok / n : 0;
    };
    var isNum = function (i) { return ratio(i, function (c) { return parseAmount(c) !== null; }) >= 0.8; };
    if (map.date < 0) {
      for (var i = 0; i < width; i++) if (ratio(i, parseDate) >= 0.8) { map.date = i; used[i] = 1; break; }
    }
    if (map.out < 0 && map.in < 0 && map.signed < 0) {
      var nums = [];
      for (var j = 0; j < width; j++) if (!used[j] && j !== map.date && isNum(j)) nums.push(j);
      if (nums.length === 1) { if (anyNeg(nums[0])) map.signed = nums[0]; else map.out = nums[0]; }
      else if (nums.length === 2) { map.out = nums[0]; map.in = nums[1]; }
      else if (nums.length >= 3) { map.out = nums[0]; map.in = nums[1]; if (map.balance < 0) map.balance = nums[nums.length - 1]; }
      nums.forEach(function (k) { used[k] = 1; });
    }
    if (map.desc < 0) {
      var best = -1, bestLen = 0;
      for (var k = 0; k < width; k++) {
        if (used[k] || k === map.date || isNum(k)) continue;
        var len = 0; data.forEach(function (r) { len += (r[k] || "").length; });
        if (len > bestLen) { bestLen = len; best = k; }
      }
      map.desc = best;
    }
    return map;
  }

  function toTransactions(rows, map) {
    var out = [];
    var start = map.header ? (map.skip || 1) : 0;
    var get = function (r, i) { return i >= 0 ? r[i] : ""; };
    for (var n = start; n < rows.length; n++) {
      var r = rows[n], date = parseDate(get(r, map.date));
      if (!date) continue;
      var amount = 0, deposit = 0;
      if (map.signed >= 0) {
        var v = parseAmount(get(r, map.signed)) || 0;
        if (v < 0) amount = -v; else deposit = v;
      } else {
        // 出金の列のマイナス（返品・返金）は入金、入金の列のマイナスは出金として扱う
        var o = parseAmount(get(r, map.out)) || 0, d = parseAmount(get(r, map.in)) || 0;
        amount = (o > 0 ? o : 0) + (d < 0 ? -d : 0);
        deposit = (d > 0 ? d : 0) + (o < 0 ? -o : 0);
      }
      if (!amount && !deposit) continue;
      var bal = parseAmount(get(r, map.balance));
      out.push({ date: date, amount: amount, deposit: deposit, description: get(r, map.desc) || "", balance: bal });
    }
    return out;
  }

  var api = { decode: decode, parseCSV: parseCSV, parseDate: parseDate, parseAmount: parseAmount,
              guessMapping: guessMapping, toTransactions: toTransactions };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.CsvImport = api;
})(this);
