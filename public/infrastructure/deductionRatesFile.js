// 税率と控除の金額を、アプリといっしょに置いてあるファイル（rates.json。GitHub Pages に置くときに、週 1 回取り直す）から読む
const read = async () => {
  const r = await fetch("rates.json", { cache: "no-store" });
  if (!r.ok) throw new Error("税率のファイルを読めません");
  return r.json();
};
export const deductionRatesFile = { load: read, refresh: read, ensureThisYear: read };
