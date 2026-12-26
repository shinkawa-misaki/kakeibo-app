// 入力欄に書かれた式の計算（例: 1200+800 → 2000、(3000-500)/2 → 1250、3.5万 → 35000）
// eval は使わず、数字と + − × ÷ （ ） だけを読む小さな構文解析で計算する。
// 全角の数字・記号、カンマ・円記号・「円」・空白、先頭の「=」も受け付ける。読めなければ null。

const FULL = { "＋": "+", "－": "-", "−": "-", "ー": "-", "×": "*", "＊": "*", "÷": "/", "／": "/", "（": "(", "）": ")", "．": ".", "＝": "=" };

function normalize(s) {
  return String(s ?? "")
    .replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[＋－−ー×＊÷／（）．＝]/g, c => FULL[c])
    .replace(/[,，¥￥円\s]/g, "")
    .replace(/^=/, "");
}

// 計算のある入力なら、残しておく式（先頭に「=」を付ける）。ただの数（1,200・-500・3.5万・=5000）なら null
export function formulaOf(input) {
  return evalArithmetic(input) !== null && /[-+*/]/.test(normalize(input).replace(/^[-+]+/, "")) ? "=" + String(input).trim().replace(/^[=＝]\s*/, "") : null;
}

export function evalArithmetic(input) {
  const s = normalize(input);
  if (s === "") return null;
  let i = 0;
  const peek = () => s[i];
  function number() {
    const m = /^(\d+(?:\.\d*)?|\.\d+)(万|千)?/.exec(s.slice(i));
    if (!m) throw 0;
    i += m[0].length;
    return Number(m[1]) * (m[2] === "万" ? 10000 : m[2] === "千" ? 1000 : 1);
  }
  function factor() {
    const c = peek();
    if (c === "+") { i++; return factor(); }
    if (c === "-") { i++; return -factor(); }
    if (c === "(") { i++; const v = expr(); if (peek() !== ")") throw 0; i++; return v; }
    return number();
  }
  function term() {
    let v = factor();
    for (let c = peek(); c === "*" || c === "/"; c = peek()) {
      i++; const r = factor();
      if (c === "*") v *= r; else { if (r === 0) throw 0; v /= r; }
    }
    return v;
  }
  function expr() {
    let v = term();
    for (let c = peek(); c === "+" || c === "-"; c = peek()) { i++; v = c === "+" ? v + term() : v - term(); }
    return v;
  }
  try {
    const v = expr();
    if (i !== s.length || !isFinite(v)) return null;
    return Math.round(v * 1e10) / 1e10; // 0.1+0.2 のような小数の誤差を消す
  } catch { return null; }
}
