// 画面の入力セルからの値の書き込み（data-path="a|b|c" で文書の中の場所を指す）

export const parseNum = s => { s = String(s ?? "").replace(/[,¥￥\s]/g, ""); if (s === "") return null; const v = Number(s); return isNaN(v) ? null : v; };

// 数値の項目は空欄なら消す（自動計算に戻す）。文字の項目はそのまま入れる
export function setPath(doc, path, raw, isText){
  const keys = path.split("|"); let o = doc;
  for (let i = 0; i < keys.length - 1; i++){ const k = keys[i]; o[k] ??= {}; o = o[k]; }
  const last = keys.at(-1);
  if (isText) o[last] = raw;
  else { const v = parseNum(raw); if (v == null) delete o[last]; else o[last] = v; }
}
