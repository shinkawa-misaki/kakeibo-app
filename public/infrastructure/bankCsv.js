/* 銀行・カードの明細 CSV を読む（外のデータ形式 → 明細の形に変える腐敗防止層）
 *   decode(buf)          文字コードを判定して文字列にする（BOM → UTF-8 → Shift_JIS / EUC-JP の読める方）
 *   parseCSV(text)       引用符・改行・タブ区切りに対応して 2 次元配列にする
 *   guessMapping(rows)   見出し行と、日付・出金・入金・金額(±)・内容・残高などの列を推測する
 *   toTransactions(rows, map)  明細の配列にする（日付の無い行は飛ばす）
 *
 * いろいろな銀行・カードの形に合わせている（列の名前の例）
 *   三菱UFJ    日付, 摘要, 摘要内容, 支払い金額, 預かり金額, 差引残高, 入払区分
 *   三井住友   年月日, お引出し, お預入れ, お取り扱い内容, 残高
 *   みずほ     日付, お引出金額, お預入金額, お取引内容, 残高
 *   ゆうちょ   取扱日付, 受入金額（円）, 払出金額（円）, 詳細１, 詳細２, 現在（貸付）高
 *   楽天銀行   取引日, 入出金(円), 取引後残高(円), 入出金内容
 *   住信SBI    日付, 内容, 出金金額(円), 入金金額(円), 残高(円)
 *   PayPay銀行 操作日(年), 操作日(月), 操作日(日), …, 摘要, お支払金額, お預り金額, 残高
 *   ソニー銀行 お取引日, 摘要, お引き出し額, お預け入れ額, 差引残高
 *   カード     利用日 / ご利用日, 利用店名・商品名 / ご利用先など, 利用金額 / ご利用金額(￥), 支払方法, 支払区分 …
 *   見出しの無いカードの明細（日付, 店名, 利用金額, 支払区分, 回数, 支払金額 …）も中身から推測する
 */

// 全角の数字・記号を半角にそろえる
var nfkc = function (s) { return String(s == null ? "" : s).normalize("NFKC").trim(); };

/* ---------- 文字コード ---------- */
var count = function (s, re) { var m = s.match(re); return m ? m.length : 0; };
export function decode(buf, enc) {
  var bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  var text;
  if (enc && enc !== "auto") text = new TextDecoder(enc).decode(bytes);
  else if (bytes[0] === 0xff && bytes[1] === 0xfe) { text = new TextDecoder("utf-16le").decode(bytes.subarray(2)); enc = "utf-16le"; }
  else if (bytes[0] === 0xfe && bytes[1] === 0xff) { text = new TextDecoder("utf-16be").decode(bytes.subarray(2)); enc = "utf-16be"; }
  else {
    try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); enc = "utf-8"; }
    catch (e) {
      // Shift_JIS と EUC-JP は、読めない文字（�）が少なく、かな・漢字が多い方にする
      var best = null;
      ["shift_jis", "euc-jp"].forEach(function (name) {
        var t; try { t = new TextDecoder(name).decode(bytes); } catch (err) { return; }
        var score = count(t, /[\u3040-\u30ff\u4e00-\u9fff]/g) - 10 * count(t, /\ufffd/g);
        if (!best || score > best.score) best = { name: name, text: t, score: score };
      });
      text = best.text; enc = best.name;
    }
  }
  return { text: text.replace(/^\uFEFF/, ""), encoding: enc };
}

/* ---------- CSV の分割 ---------- */
// 区切りの文字を決める。先頭の 30 行で、同じ数の区切りがそろっている行の多い方（1 行目が題名だけのことがあるので、1 行目だけでは決めない）
function guessSep(text) {
  var lines = text.split(/\r\n|\r|\n/, 60).filter(function (l) { return l.trim() !== ""; }).slice(0, 30);
  var score = function (sep) {
    var n = {}, best = { lines: 0, cols: 0 };
    lines.forEach(function (l) { var k = l.replace(/"[^"]*"/g, "").split(sep).length - 1; if (k) n[k] = (n[k] || 0) + 1; });
    Object.keys(n).forEach(function (k) { if (n[k] > best.lines || (n[k] === best.lines && +k > best.cols)) best = { lines: n[k], cols: +k }; });
    return best;
  };
  var t = score("\t"), c = score(",");
  return t.lines > c.lines || (t.lines === c.lines && t.cols > c.cols) ? "\t" : ",";
}
// sep を省くと、中身からタブ区切りかカンマ区切りかを決める
export function parseCSV(text, sep) {
  sep = sep || guessSep(text);
  var rows = [], row = [], cell = "", q = false;
  for (var i = 0; i < text.length; i++) {
    var ch = text[i];
    if (q) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += ch;
    } else if (ch === '"' && cell.trim() === "") { q = true; cell = ""; }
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

/* ---------- 値の読み方 ---------- */
function pad(n) { return (n < 10 ? "0" : "") + Number(n); }
function ymd(y, mo, d) {
  if (!(mo >= 1 && mo <= 12 && d >= 1 && d <= new Date(y, mo, 0).getDate() && y >= 1900 && y <= 2200)) return null; // 2/30 のような無い日は読まない
  return y + "-" + pad(mo) + "-" + pad(d);
}
var ERA = { "令和": 2018, "R": 2018, "平成": 1988, "H": 1988, "昭和": 1925, "S": 1925 };
// 2026/11/3, 2026-11-03, 2026.11.3, 2026年11月3日, 20261103, 26/11/03, R8.11.3, 令和8年11月3日,
// 後ろに時刻・曜日（2026/11/03 12:34, 2026/11/03(火)）が付いていても読む
export function parseDate(s) {
  s = nfkc(s).replace(/\s*[(（][日月火水木金土祝][)）]/, "");
  var m = s.match(/^(令和|平成|昭和|[RHS])\s*(\d{1,2}|元)[\/\-.年](\d{1,2})[\/\-.月](\d{1,2})日?(\s.*)?$/i);
  if (m) return ymd(ERA[m[1].toUpperCase()] + (m[2] === "元" ? 1 : +m[2]), +m[3], +m[4]);
  m = s.match(/^(\d{4})[\/\-.年](\d{1,2})[\/\-.月](\d{1,2})日?(\s.*|T.*)?$/);
  if (m) return ymd(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{4})(\d{2})(\d{2})(\s.*)?$/);
  if (m) return ymd(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{2})[\/\-.](\d{1,2})[\/\-.](\d{1,2})(\s.*)?$/); // 2 桁の年は 2000 年代
  if (m) return ymd(2000 + +m[1], +m[2], +m[3]);
  return null;
}
// "1,234" "¥1,234" "1,234円" "-500" "¥-500" "△500" "▲500" "(500)" "500-" "＋1,000" "１，２３４" → 数値。数字でなければ null
export function parseAmount(s) {
  s = nfkc(s).replace(/[,¥￥\\$円\s]/g, ""); // Shift_JIS の ¥ は、読むと \ になる。 通貨の記号は、符号を見る前に外す（"¥-3,000" も負の数）
  if (!s) return null;
  var neg = /^[-−△▲]/.test(s) || /^\(.*\)$/.test(s) || /\d-$/.test(s);
  var t = s.replace(/^[-−△▲+]/, "").replace(/^\((.*)\)$/, "$1").replace(/-$/, "");
  if (!/^\d+(\.\d+)?$/.test(t)) return null;
  var v = Number(t);
  if (!isFinite(v)) return null; // 桁が多すぎて数にならない
  return neg ? -v : v;
}
// 入出金の区分の列の値 → "in" / "out" / null
//   銀行: 入金・お預入れ・受入 → in、出金・お引出し・支払 → out
//   デビット・クレジットカード: 返品・取消・キャンセル・返金 → in（お金が戻る）、利用・売上・ショッピング → out
//   「払戻」は、銀行では預金の払い戻し（引き出し）なので out
var REFUND = /返金|返品|取消|取り消し|キャンセル/;
var DIR_IN = /入金|預入|預け?入れ|お?預か?り|受入|受け入れ|^入$/;
// お金の向きではなく、カードを使ったことを表す言葉（返品の行にも付いていることがある）
var USAGE = /利用|売上|買物|ショッピング|決済/;
var DIR_OUT = /出金|引出|引き出し|払出|払い出し|払戻|払い戻し|支払|引落|引き落とし|^出$|利用|売上|買物|ショッピング|決済/;
export function parseDirection(s) {
  s = nfkc(s);
  if (!s) return null;
  if (REFUND.test(s)) return "in";
  var i = DIR_IN.test(s), o = DIR_OUT.test(s);
  return i && !o ? "in" : o && !i ? "out" : null;
}

/* ---------- 列の名前 ---------- */
var HEAD = {
  date: /日付|年月日|取引日|取扱日|利用日|ご利用日|お取引日|操作日|日時|date/i,
  out: /出金|引出|引き出し|払出|払い出し|お?支払い?金額|お?支払い?額|支払総額|ご?利用金額|ご?利用額|ご?請求金額|引落|引き落とし|debit|withdraw/i,
  in: /入金|預入|預け?入れ|お?預か?り|受入|受け入れ|返金額?|返品額|取消額|キャンセル額|credit|deposit/i,
  signed: /入出金|入金・出金|入金\/出金|出入金|入払金額/,
  amount: /金額|額|amount/i,
  desc: /内容|摘要|利用店|ご?利用先|取引内容|明細|店名|店舗|加盟店|利用場所|詳細|取り?扱い?内容|description|merchant/i,
  balance: /残高|現在高|現在\(貸付\)高|balance/i,
  dir: /入払区分|入出金区分|入出区分|取引区分|入出金種別|利用区分|売上区分|取消区分|返品区分|取引種別|ステータス|状態|^区分$|^種別$|^種類$/,
};
// 金額の列にはならない見出し（支払方法・支払区分・利用者・手数料など）。「金額」「残高」を除いた残りで見る
var NOT_AMOUNT = /方法|区分|回数|手数料|日|時|名|者|種別|種類|番号|コード|内容|摘要|備考|メモ|先/;
// 年・月・日が別の列（PayPay銀行の「操作日(年)」など）
var SPLIT = { y: /(^|\()年\)?$/, m: /(^|\()月\)?$/, d: /(^|\()日\)?$/ };

export function guessMapping(rows) {
  var map = { header: false, date: -1, out: -1, in: -1, signed: -1, desc: -1, desc2: -1, balance: -1, dir: -1, dateY: -1, dateM: -1, dateD: -1 };
  if (!rows.length) return map;
  var width = Math.max.apply(null, rows.map(function (r) { return r.length; }));
  var hasDate = function (r) { return r.some(function (c) { return parseDate(c); }); };
  var heads = function (r) { return r.map(nfkc); };
  // 見出し行: 先頭 15 行のうち、日付の列名（か年・月・日の列）と、金額か内容の列名があり、日付の値を含まない行
  var isHead = function (r) {
    r = heads(r);
    var has = function (re) { return r.some(function (c) { return re.test(c); }); };
    var dateish = has(HEAD.date) || (has(SPLIT.y) && has(SPLIT.m) && has(SPLIT.d));
    return !hasDate(r) && dateish && (has(HEAD.out) || has(HEAD.in) || has(HEAD.signed) || has(HEAD.amount) || has(HEAD.desc));
  };
  var firstData = -1;
  for (var h = 0; h < Math.min(rows.length, 15); h++) if (isHead(rows[h])) { firstData = h + 1; break; }
  if (firstData < 0) { firstData = 0; while (firstData < rows.length && !hasDate(rows[firstData])) firstData++; }
  if (firstData >= rows.length) return map;
  map.header = firstData > 0;
  map.skip = firstData; // 見出し（と前置きの行）の数
  var head = map.header ? heads(rows[firstData - 1]) : [];
  var data = rows.slice(firstData);
  var used = {};
  var blank = function (c) { return c == null || /^[-−‐–—―ー]*$/.test(nfkc(c)); }; // 空欄の代わりに「-」を書く明細もある
  var ratio = function (i, f) {
    var n = 0, ok = 0;
    data.forEach(function (r) { var c = r[i]; if (!blank(c)) { n++; if (f(c)) ok++; } });
    return n ? ok / n : 0;
  };
  var filled = function (i) { var n = 0; data.forEach(function (r) { if (!blank(r[i])) n++; }); return data.length ? n / data.length : 0; };
  var isNum = function (i) { return ratio(i, function (c) { return parseAmount(c) !== null; }) >= 0.8; };
  // 金額の列か: 見出しが金額らしく（支払方法・利用者などではない）、中身が数字か空欄
  var amountCol = function (i) { return !NOT_AMOUNT.test(head[i].replace(/金額|残高|現在高/g, "")) && (filled(i) === 0 || isNum(i)); };
  var byHead = function (key, test) {
    for (var i = 0; i < head.length; i++) if (!used[i] && HEAD[key].test(head[i]) && (!test || test(i))) { used[i] = 1; return i; }
    return -1;
  };
  // 金額 1 列のときの向き: 銀行（入出金）は出金が多いのでマイナスが多い → ±（マイナスが出金）。
  // デビット・クレジットカードはプラスが利用でマイナスは返品・返金だけ → 出金の列（マイナスは入金になる）
  var mostlyNeg = function (k) {
    var neg = 0, pos = 0;
    data.forEach(function (r) { var v = parseAmount(r[k]); if (v < 0) neg++; else if (v > 0) pos++; });
    return neg > 0 && neg >= pos;
  };
  if (map.header) {
    // 年・月・日が別の列
    var sy = -1, sm = -1, sd = -1;
    head.forEach(function (c, i) { if (sy < 0 && SPLIT.y.test(c)) sy = i; else if (sm < 0 && SPLIT.m.test(c)) sm = i; else if (sd < 0 && SPLIT.d.test(c)) sd = i; });
    if (sy >= 0 && sm >= 0 && sd >= 0) { map.dateY = sy; map.dateM = sm; map.dateD = sd; used[sy] = used[sm] = used[sd] = 1; }
    else {
      map.date = byHead("date", function (i) { return ratio(i, parseDate) >= 0.5; });
      if (map.date < 0) map.date = byHead("date");
    }
    map.balance = byHead("balance", amountCol);
    map.signed = byHead("signed", function (i) { return amountCol(i) && filled(i) > 0; }); // 「入出金」は「出金」より先に見る
    var amountFilled = function (i) { return amountCol(i) && filled(i) > 0; };
    if (map.signed < 0) { map.out = byHead("out", amountFilled); map.in = byHead("in", amountFilled); }
    // 区分の列: ほとんどの値が入金／出金などと読める列。カードの「状態」「ステータス」（確定・取消）は、
    // 取消・返品の行が 1 つでもあれば区分の列とみなす（確定は向きなしで、金額の向きのまま）
    map.dir = byHead("dir", function (i) {
      return ratio(i, parseDirection) >= 0.8 || (/ステータス|状態|取消|返品|種別/.test(head[i]) && ratio(i, function (c) { return parseDirection(c) === "in"; }) > 0);
    });
    if (map.signed < 0 && map.out < 0 && map.in < 0) {
      // ただの「金額」の列: 区分の列があれば向きは区分で決める。無ければマイナスの多さで決める
      var a = byHead("amount", amountCol);
      if (a >= 0) { if (map.dir < 0 && mostlyNeg(a)) map.signed = a; else map.out = a; }
    }
    // 1 件も入っていない出金・入金の列は、ほかに金額の列が無いときと、片方だけのときに使う
    if (map.signed < 0) { if (map.out < 0) map.out = byHead("out", amountCol); if (map.in < 0) map.in = byHead("in", amountCol); }
    // 内容: 見出しが内容らしい文字の列を 2 つまで（摘要＋摘要内容、詳細１＋詳細２ など）
    map.desc = byHead("desc", function (i) { return !isNum(i); });
    map.desc2 = byHead("desc", function (i) { return !isNum(i) && filled(i) > 0; });
  }
  // 見出しで決まらなかった列は中身から推測する。日付の列（利用日のほかに計上日があるときなど）は、金額にも内容にもしない
  var isDate = function (i) { return ratio(i, parseDate) >= 0.8; };
  if (map.date < 0 && map.dateY < 0) {
    for (var i = 0; i < width; i++) if (!used[i] && isDate(i)) { map.date = i; used[i] = 1; break; }
  }
  if (map.out < 0 && map.in < 0 && map.signed < 0) {
    var nums = [];
    for (var j = 0; j < width; j++) if (!used[j] && j !== map.date && isNum(j) && !isDate(j)) nums.push(j);
    // 支払区分・回数のような小さな整数だけの列は、ほかに候補があれば金額にしない
    var big = nums.filter(function (k) { return data.some(function (r) { var v = parseAmount(r[k]); return v !== null && Math.abs(v) >= 100; }); });
    if (big.length) nums = big;
    var val = function (r, k) { var v = parseAmount(r[k]); return v !== null && v !== 0; };
    // 出金・入金の組: 同じ行に両方入ることがほとんど無く、合わせるとほぼ全部の行を埋める 2 列
    var pair = null;
    for (var p = 0; p < nums.length && !pair; p++) for (var p2 = p + 1; p2 < nums.length && !pair; p2++) {
      var both = 0, either = 0, a1 = false, a2 = false;
      data.forEach(function (r) { var x = val(r, nums[p]), y = val(r, nums[p2]); if (x && y) both++; if (x || y) either++; a1 = a1 || x; a2 = a2 || y; });
      if (a1 && a2 && both <= data.length * 0.1 && either >= data.length * 0.8) pair = [nums[p], nums[p2]];
    }
    if (pair) {
      map.out = pair[0]; map.in = pair[1];
      // 出金・入金の組の後ろにある、ほぼ毎行埋まった数字の列は残高
      if (map.balance < 0) {
        var rest = nums.filter(function (k) { return k > pair[1] && filled(k) >= 0.8; });
        if (rest.length) map.balance = rest[rest.length - 1];
      }
    } else if (nums.length) {
      // ほとんどが「-」の列は、手数料などのことが多いので後回しにする
      var one = nums.filter(function (k) { return filled(k) >= 0.5 || !data.some(function (r) { return blank(r[k]) && nfkc(r[k] == null ? "" : r[k]) !== ""; }); })[0];
      if (one === undefined) one = nums[0];
      if (mostlyNeg(one)) map.signed = one; else map.out = one;
      // 金額 1 列の後ろの、毎行埋まった数字の列は残高（銀行の貼り付けで出金の列だけのとき）
      if (map.balance < 0 && one !== nums[nums.length - 1] && filled(nums[nums.length - 1]) >= 0.8 && !headerless_card(nums)) map.balance = nums[nums.length - 1];
    }
    nums.forEach(function (k) { used[k] = 1; });
  }
  // 見出しの無いカードの明細は「利用金額 … 支払金額」と同じ額が並ぶ。そのときは残高とみなさない
  function headerless_card(ns) {
    var a = ns[0], b = ns[ns.length - 1], same = 0, n = 0;
    data.forEach(function (r) { var x = parseAmount(r[a]), y = parseAmount(r[b]); if (x !== null && y !== null) { n++; if (x === y) same++; } });
    return n > 0 && same / n >= 0.5;
  }
  if (map.desc < 0) {
    var best = -1, bestLen = 0;
    for (var k = 0; k < width; k++) {
      if (used[k] || k === map.date || isNum(k) || isDate(k)) continue;
      var len = 0; data.forEach(function (r) { len += (r[k] || "").length; });
      if (len > bestLen) { bestLen = len; best = k; }
    }
    map.desc = best;
  }
  return map;
}

export function toTransactions(rows, map) {
  var out = [];
  var start = map.header ? (map.skip || 1) : 0;
  var get = function (r, i) { return i != null && i >= 0 ? (r[i] || "") : ""; };
  var split = map.dateY >= 0 && map.dateM >= 0 && map.dateD >= 0;
  // 出金の列の額がほとんどマイナスなら、マイナスは向きの印（銀行）。そうでなければ返品・返金（カード）
  var neg = 0, pos = 0;
  rows.slice(start).forEach(function (r) { if (map.dir < 0 || !USAGE.test(nfkc(get(r, map.dir)))) return; var v = parseAmount(get(r, map.out)); if (v < 0) neg++; else if (v > 0) pos++; });
  for (var n = start; n < rows.length; n++) {
    var r = rows[n];
    var date = split ? ymd(+nfkc(get(r, map.dateY)), +nfkc(get(r, map.dateM)), +nfkc(get(r, map.dateD))) : parseDate(get(r, map.date));
    if (!date) continue;
    var amount = 0, deposit = 0;
    if (map.signed >= 0) {
      var v = parseAmount(get(r, map.signed)) || 0;
      // 入出金の区分の列（入金／出金）があれば、それで向きを決める
      var dir = map.dir >= 0 ? parseDirection(get(r, map.dir)) : null;
      if (dir === "in") deposit = Math.abs(v);
      else if (dir === "out") amount = Math.abs(v);
      else if (v < 0) amount = -v; else deposit = v;
    } else {
      // 出金の列のマイナス（返品・返金）は入金、入金の列のマイナスは出金として扱う
      var o = parseAmount(get(r, map.out)) || 0, d = parseAmount(get(r, map.in)) || 0;
      amount = (o > 0 ? o : 0) + (d < 0 ? -d : 0);
      deposit = (d > 0 ? d : 0) + (o < 0 ? -o : 0);
      // 区分の列が「入金」「返品」「取消」なら、出金の列の額でも入金（カードの返品・取消、区分つきの銀行）
      var dir2 = map.dir >= 0 ? parseDirection(get(r, map.dir)) : null;
      if (dir2 === "in" && amount && !deposit) { deposit = amount; amount = 0; }
      else if (dir2 === "out" && deposit && !amount && !(o < 0 && neg <= pos && USAGE.test(nfkc(get(r, map.dir))))) { amount = deposit; deposit = 0; }
    }
    if (!amount && !deposit) continue;
    var bal = parseAmount(get(r, map.balance));
    // 内容が 2 列（摘要＋摘要内容など）ならつなげる。同じ文字なら 1 つ
    var d1 = get(r, map.desc), d2 = get(r, map.desc2);
    var desc = d1 && d2 && d1 !== d2 ? d1 + " " + d2 : (d1 || d2);
    out.push({ date: date, amount: amount, deposit: deposit, description: desc, balance: bal });
  }
  return out;
}
