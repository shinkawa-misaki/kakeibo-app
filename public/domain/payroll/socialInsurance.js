// 社会保険の規則: 標準報酬月額・厚生年金の上限

// 標準報酬月額の表 [[標準報酬月額, 報酬月額の下限], ...] から等級を引く
export function stdMonthly(table, pay) {
  let s = table[0][0];
  for (let i = 0; i < table.length; i++) if (pay >= table[i][1]) s = table[i][0];
  return s;
}

// 厚生年金の標準報酬月額の上限（2025年改正法: 2027年9月 68万、2028年9月 71万、2029年9月 75万）
// 保険料は翌月の給与で引かれる前提で、支給月で判定する
export function pensionCap(ym) {
  return ym >= "2029-10" ? 750000 : ym >= "2028-10" ? 710000 : ym >= "2027-10" ? 680000 : 650000;
}
