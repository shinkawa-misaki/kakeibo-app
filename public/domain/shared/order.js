// 一覧の並べ替え: from 番目の要素を取り出して to 番目に入れる（ほかの要素の並びは保つ）
//   to は範囲の外なら端に寄せる。from が範囲の外・整数でない・動かない（from === to）なら何もせず false
export function moveItem(list, from, to) {
  if (!Array.isArray(list) || !Number.isInteger(from) || !Number.isInteger(to) || from < 0 || from >= list.length) return false;
  const t = Math.min(Math.max(to, 0), list.length - 1);
  if (t === from) return false;
  list.splice(t, 0, list.splice(from, 1)[0]);
  return true;
}
