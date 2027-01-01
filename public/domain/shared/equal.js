// 2 つの値の中身が同じか

const isObj = v => v !== null && typeof v === "object" && !Array.isArray(v);

// 中身が同じか（キーの順と、値が undefined のキーの有無は問わない）
export function equal(a, b) {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => equal(x, b[i]));
  if (!isObj(a) || !isObj(b)) return false;
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].every(k => equal(a[k], b[k]));
}
