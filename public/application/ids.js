// 行の ID（種類の接頭辞＋時刻＋通し番号＋乱数）。まとめて取り込んでも重ならないよう、通し番号を入れる
let n = 0;
const rand = () => Math.random().toString(36).slice(2, 10).padEnd(8, "0");
export const newId = p => `${p}${Date.now().toString(36)}${(n++).toString(36)}_${rand()}`;
