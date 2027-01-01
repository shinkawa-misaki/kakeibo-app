// 画面のテストの時計を決める（今日の日付で結果が変わらないように）
//   年は本当の今年のまま（サーバが作る空の家計簿の年と合わせる）。月日は 6月15日の昼に固定して、
//   1月 1〜10日（前の年の 12月を見せる期間）や月末などで、テストの前提が崩れないようにする
//   node 側の Date と、ブラウザで開く各ページの Date の両方を同じ時刻から進める
const RealDate = Date;
export const FIXED = new RealDate(`${new RealDate().getFullYear()}-06-15T12:00:00`).getTime();

// 渡した時刻から、本当の時計と同じ速さで進む Date を作るコード（node とブラウザで同じものを使う）
const shim = (T, S) => `{ const T = ${T}, S = ${S}, D = Date; Date = class extends D { constructor(...a) { super(...(a.length ? a : [T + (D.now() - S)])); } static now() { return T + (D.now() - S); } }; }`;

export function fixClock() {
  const start = RealDate.now();
  globalThis.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [FIXED + (RealDate.now() - start)])); } static now() { return FIXED + (RealDate.now() - start); } };
  return shim(FIXED, "Date.now()");
}
// CDP で、これから開くすべてのページの時計を固定する
export const fixPageClock = (cdp, source) => cdp("Page.addScriptToEvaluateOnNewDocument", { source });
