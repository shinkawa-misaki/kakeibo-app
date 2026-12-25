// 2 台の端末で別々に直した家計簿を 1 つにまとめる（3 者間マージ）
//   base  前に同期したときの内容、local  この端末の内容、remote  もう一方の端末から届いた内容
// 違う場所の変更は両方残す。同じ場所を両方で直したときは、最後に家計簿を直した端末のほうを使う（localWins）
// 片方が消し、もう片方が直した行は、入力が消えないように残す

const isObj = v => v !== null && typeof v === "object" && !Array.isArray(v);

// 中身が同じか（キーの順と、値が undefined のキーの有無は問わない）
export function equal(a, b) {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => equal(x, b[i]));
  if (!isObj(a) || !isObj(b)) return false;
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].every(k => equal(a[k], b[k]));
}

// 並びの要素を見分ける鍵。行は id、住民税の設定は適用年度（from）、ラベルや月は文字そのもの
const KEYS = [x => isObj(x) ? x.id : undefined, x => isObj(x) ? x.from : undefined, x => typeof x === "string" ? x : undefined];
const keyFor = lists => KEYS.find(key => lists.every(l => {
  const ks = l.map(key);
  return ks.every(k => k !== undefined && k !== null && k !== "") && (key !== KEYS[1] || new Set(ks).size === ks.length);
}));
// 並びを [鍵, 要素] にする。同じ鍵が 2 回目以降に出たら何番目かを付けて、別の行として扱う（ID が重なっても行を失わないように）
function keyed(list, key) {
  const seen = new Map();
  return list.map(x => { const k = key(x), c = (seen.get(k) || 0) + 1; seen.set(k, c); return [c === 1 ? k : JSON.stringify([k, c]), x]; });
}

function mergeList(b, l, r, localWins) {
  const key = keyFor([b, l, r]);
  if (!key) return localWins ? l : r; // 行を見分けられない表（税額表など）は丸ごと
  const kl = keyed(l, key), kr = keyed(r, key), B = new Map(keyed(b, key)), L = new Map(kl), R = new Map(kr), rows = [];
  for (const [k, x] of kr) {
    if (L.has(k)) rows.push([k, merge(B.get(k), L.get(k), x, localWins)]);
    else if (!B.has(k) || !equal(B.get(k), x)) rows.push([k, x]); // 向こうで足した行・こちらが消したが向こうで直した行
  }
  kl.forEach(([k, x], i) => {
    if (R.has(k) || (B.has(k) && equal(B.get(k), x))) return;
    // こちらで足した行は、こちらで 1 つ前にあった行のうしろに入れる
    let at = -1;
    for (let j = i - 1; j >= 0 && at < 0; j--) at = rows.findIndex(o => o[0] === kl[j][0]);
    rows.splice(at < 0 ? (i === 0 ? 0 : rows.length) : at + 1, 0, [k, x]);
  });
  const out = rows.map(o => o[1]);
  if (out.every(x => typeof x === "string" && /^\d{4}-\d\d$/.test(x))) out.sort();
  if (key === KEYS[1]) out.sort((x, y) => x.from - y.from);
  return out;
}

export function merge(b, l, r, localWins) {
  if (equal(l, r) || equal(r, b)) return l;
  if (equal(l, b)) return r;
  if (isObj(l) && isObj(r)) {
    const out = {};
    for (const k of new Set([...Object.keys(l), ...Object.keys(r)])) {
      const v = merge(isObj(b) ? b[k] : undefined, l[k], r[k], localWins);
      if (v !== undefined) out[k] = v;
    }
    return out;
  }
  if (Array.isArray(l) && Array.isArray(r)) return mergeList(Array.isArray(b) ? b : [], l, r, localWins);
  if (l === undefined && typeof r === "object") return r;
  if (r === undefined && typeof l === "object") return l;
  return localWins ? l : r;
}
