// 国税庁から取った控除の金額（server.py が年 1 回 deduction_rates.json に書く）を読む・今すぐ取り直させる
export const deductionRatesApi = {
  async load() {
    const r = await fetch("/api/deduction-rates");
    return r.ok ? r.json() : {};
  },
  async refresh() {
    const r = await fetch("/api/deduction-rates/refresh", { method: "POST" });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || r.statusText);
    return j;
  },
};
