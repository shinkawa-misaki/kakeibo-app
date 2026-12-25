// 全国平均の支出（1 世帯当たり 1 か月・円）。予算の初期値と、予算・実績との比較に使う
// 出典: 総務省統計局「家計調査報告（家計収支編）2025年（令和7年）平均結果の概要」表Ⅱ－１－２
//   https://www.stat.go.jp/data/kakei/2025np/pdf/summary.pdf
// 新しい年の結果（毎年 2月ごろ公表）が出たら、AVERAGE_YEAR と金額を直す
export const AVERAGE_YEAR = 2025;
export const AVERAGE_URL = "https://www.stat.go.jp/data/kakei/2025np/pdf/summary.pdf";
export const HOUSEHOLDS = { all: "すべての世帯（平均 2.15人）", single: "単身世帯", family: "二人以上の世帯（平均 2.87人）" };

// 10 大費目。labels は、その費目の実績として数える明細ラベル
// rate は「通常」の予算から節約・超節約を出す率。住居・医療・教育は、すぐには減らせず削ると暮らしに障るので減らさない。
//   超節約は、生きるのに要る最低限の目安。単身世帯の平均に掛けると、住居・医療・教育を除いて約 7.6万円になり、
//   生活保護の生活扶助（家賃・医療・教育は別に出る）の 1級地-1・50代単身 77,240円（令和7年10月〜）とほぼ同じ水準
//   https://www.city.shinagawa.tokyo.jp/kenko/seikatsushien/1009752/1003063.html
//   率そのものはこのアプリで決めた目安で、公的な値ではない
const ITEMS = [
  { key: "food", name: "食費", labels: ["食費", "外食費"], all: 77394, single: 49321, family: 94895, rate: { saving: 0.85, super: 0.7 } },
  { key: "housing", name: "住居", labels: ["住居費"], all: 19824, single: 21667, family: 18678, rate: { saving: 1, super: 1 } },
  { key: "utilities", name: "水道光熱費", labels: ["光熱費"], all: 20245, single: 13333, family: 24547, rate: { saving: 0.95, super: 0.85 } },
  { key: "household", name: "家具・日用品", labels: ["日用品"], all: 10400, single: 6120, family: 13068, rate: { saving: 0.8, super: 0.5 } },
  { key: "clothing", name: "衣服・履物", labels: ["被服費"], all: 8084, single: 4908, family: 10063, rate: { saving: 0.7, super: 0.4 } },
  { key: "medical", name: "保健医療", labels: ["医療費"], all: 13132, single: 8754, family: 15863, rate: { saving: 1, super: 1 } },
  { key: "transport", name: "交通・通信", labels: ["交通費", "通信費"], all: 35597, single: 19334, family: 45730, rate: { saving: 0.8, super: 0.5 } },
  { key: "education", name: "教育", labels: ["教育費"], all: 7372, single: 37, family: 11939, rate: { saving: 1, super: 1 } },
  { key: "leisure", name: "趣味・娯楽", labels: ["娯楽費", "課金"], all: 27921, single: 21173, family: 32125, rate: { saving: 0.6, super: 0.2 } },
  { key: "other", name: "その他（交際費など）", labels: ["その他"], all: 39912, single: 28396, family: 47093, rate: { saving: 0.7, super: 0.4 } },
];
const householdOf = B => B.household in HOUSEHOLDS ? B.household : "all";

// 予算項目の全国平均。平均と結びついていない項目（自分で足したもの）は null
export const averageOf = (B, item) => ITEMS.find(a => a.key === item.avg)?.[householdOf(B)] ?? null;

// 節約・超節約の率。全国平均の費目か、明細ラベル（無ければ項目名）が当てはまる費目のもの。どの費目か分からない項目は減らさない（1）
export function rateOf(item, pattern) {
  const a = ITEMS.find(x => x.key === item.avg) || ITEMS.find(x => (item.labels?.length ? item.labels : [item.name]).some(l => x.labels.includes(l)));
  return a?.rate[pattern] ?? 1;
}
export const RATES = ITEMS.map(a => ({ name: a.name, ...a.rate }));

// 予算項目が空なら、全国平均の 10 費目を「通常」に入れる（節約・超節約は通常から計算する）。
// 実績を数えるのに要る明細ラベルも足す。入れたら true
export function fillAverageBudget(doc, newId) {
  const B = doc.budget;
  if (B.items.length) return false;
  const h = B.household = householdOf(B);
  B.items = ITEMS.map(a => ({ id: newId(), name: a.name, normal: a[h], labels: [...a.labels], avg: a.key }));
  const add = ITEMS.flatMap(a => a.labels).filter(l => !doc.labels.includes(l));
  const at = doc.labels.indexOf("その他"); // 「その他」「計上済」は最後のまま
  doc.labels.splice(at < 0 ? doc.labels.length : at, 0, ...add);
  return true;
}

// 前の版は節約・超節約にも平均額を入れていた。平均額のままなら消して、通常から計算するようにする。変えたら true
export function dropCopiedAverages(B) {
  const old = B.items.filter(it => averageOf(B, it) !== null && it.saving === averageOf(B, it) && it.super === averageOf(B, it));
  for (const it of old) { delete it.saving; delete it.super; }
  return old.length > 0;
}

// 比べる世帯を変える。平均額のままの予算は新しい世帯の平均に合わせ、自分で直した予算は変えない
export function changeHousehold(B, h) {
  const before = B.items.map(it => averageOf(B, it));
  B.household = h;
  B.items.forEach((it, i) => {
    if (before[i] !== null && it.normal === before[i]) it.normal = averageOf(B, it);
  });
}
