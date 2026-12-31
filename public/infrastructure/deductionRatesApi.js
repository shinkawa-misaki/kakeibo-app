// 国税庁・総務省から取った税率と控除の金額（server.py が年 1 回 deduction_rates.json に書く）を読む・取り直させる
const post = async path => {
  const r = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" } }); // JSON と名乗らない書き込みは、サーバーが断る（ほかのサイトからの要求を防ぐ）
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j;
};
export const deductionRatesApi = {
  async load() {
    const r = await fetch("/api/deduction-rates");
    return r.ok ? r.json() : {};
  },
  refresh: () => post("/api/deduction-rates/refresh"),          // 今すぐ取り直す
  ensureThisYear: () => post("/api/deduction-rates/this-year"), // 今年の分がまだ無いときだけ取る
};
