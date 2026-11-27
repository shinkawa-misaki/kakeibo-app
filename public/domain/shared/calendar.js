// 年月（"YYYY-MM"）と日付（"YYYY-MM-DD"）の扱い

const pad2 = n => String(n).padStart(2, "0");

export const ymOf = date => date.slice(0, 7);

// "YYYY-MM" の n か月後
export function addMonths(ym, n) {
  let [y, m] = ym.split("-").map(Number);
  m += n;
  while (m > 12) { m -= 12; y++; }
  while (m < 1) { m += 12; y--; }
  return `${y}-${pad2(m)}`;
}

// 支払日: 各月 27日 → 翌月 10日（収支概要の列の並び）
export function payDates(year) {
  const out = [];
  for (let m = 1; m <= 12; m++) {
    out.push(`${year}-${pad2(m)}-27`);
    const ny = m === 12 ? year + 1 : year, nm = m === 12 ? 1 : m + 1;
    out.push(`${ny}-${pad2(nm)}-10`);
  }
  return out;
}
