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

// その月の day 日。無い日（2月の 30日など）は月末にする
export function dayOf(ym, day) {
  const [y, m] = ym.split("-").map(Number);
  return `${ym}-${pad2(Math.min(day, new Date(y, m, 0).getDate()))}`;
}

// 収支概要の金額を入れておく欄の名前（1 か月に 2 つ: その月の給料日の欄 "-27"、固定費最終引き落とし日の欄 "翌月-10"）。
// 名前は日付の形をしているが、実際の日は設定で変わる（cashflow.js の slotDate）。設定を変えても入れた金額が動かないよう、名前は変えない
export function payDates(year) {
  const out = [];
  for (let m = 1; m <= 12; m++) {
    out.push(`${year}-${pad2(m)}-27`);
    const ny = m === 12 ? year + 1 : year, nm = m === 12 ? 1 : m + 1;
    out.push(`${ny}-${pad2(nm)}-10`);
  }
  return out;
}
