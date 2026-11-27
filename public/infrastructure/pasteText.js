// 銀行の Web 画面などからコピーした明細のテキストを読む（外のデータ形式 → 明細の形）
// 1 行 1 件、タブ・カンマ区切り。列は自動判定: 日付・金額・内容。
// 金額が 2 つあれば 1 つ目を出金、2 つ目を入金として扱う（残高らしき最後の数値は無視）
const parseNum = s => { s = String(s ?? "").replace(/[,¥￥\s]/g, ""); if (s === "") return null; const v = Number(s); return isNaN(v) ? null : v; };

export function parsePastedText(text){
  const out = [];
  for (const line of text.split(/\r?\n/)){
    if (!line.trim()) continue;
    const cols = line.includes("\t") ? line.split("\t") : line.split(",");
    let date = null; const nums = []; const texts = [];
    for (let c of cols){
      c = c.trim().replace(/^"|"$/g, "");
      const dm = c.match(/^(\d{4})[\/\-.年](\d{1,2})[\/\-.月](\d{1,2})日?$/);
      if (dm && !date){ date = `${dm[1]}-${dm[2].padStart(2,"0")}-${dm[3].padStart(2,"0")}`; continue; }
      if (/^[-¥￥\d,.\s]+$/.test(c) && c.replace(/\D/g, "")) { nums.push(parseNum(c)); continue; }
      if (c === "") { nums.push(null); continue; }
      texts.push(c);
    }
    if (!date) continue;
    const vals = nums.filter(v => v != null);
    // 先頭からの「出金, 入金」の空欄も位置として扱う
    let amount = 0, deposit = 0, balance = null;
    if (nums.length >= 3) { amount = nums[0] || 0; deposit = nums[1] || 0; balance = vals.length >= 2 ? vals.at(-1) : null; }
    else if (vals.length === 2) { amount = vals[0]; balance = vals[1]; }
    else if (vals.length === 1) { amount = vals[0]; }
    if (amount < 0) { deposit = 0; amount = -amount; }
    const description = texts.join(" ");
    out.push({date, amount, deposit, description, balance});
  }
  return out;
}
