// 自治体ごとの個人住民税の税率・均等割（自治体を選ぶと自治体設定に入れる値）
// 住民税はその年の 1月1日に住民票がある市区町村の税率でかかる（会社の所在地ではない）。
//   所得割  一般の市町村: 市 6%・県 4%、政令指定都市: 市 8%・県 2%
//   均等割  市 3,000円・県 1,000円 ＋ 国の森林環境税 1,000円（2024年度〜。この家計簿では県の均等割に含める）
// そのうえに、県や市が独自に上乗せしている税（超過課税: 森林税・水源環境税・みどり税など）を足す。
// 値は令和8年度（2026年度）時点の公表資料から。課税期間が終わったら見直すこと。

import { PREFECTURES, DESIGNATED_CITIES, OTHER_CITIES } from "./municipalityData.js";

export const FOREST_TAX = 1000; // 国の森林環境税（均等割と一緒に課税）
export const PREF_NAMES = PREFECTURES.map(p => p.name);

// その都道府県で選べる市（指定都市と、独自の上乗せがある市町村）。それ以外は「その他の市町村」
export function citiesOf(pref) {
  return [...DESIGNATED_CITIES, ...OTHER_CITIES].filter(c => c.pref === pref).map(c => c.name);
}

// 都道府県・市区町村 → 自治体設定の値。市区町村が空か一覧に無ければ一般の市町村として扱う。
// 2023年度までは森林環境税の代わりに復興特別税（市・県 500円ずつ）がかかっていた（合計は同じ 1,000円）
export function municipalityPreset(pref, city, fiscal = 9999) {
  const p = PREFECTURES.find(x => x.name === pref);
  if (!p) return null;
  const name = (city || "").trim();
  const d = DESIGNATED_CITIES.find(x => x.pref === pref && x.name === name);
  const o = d ? null : OTHER_CITIES.find(x => x.pref === pref && x.name === name);
  const c = d || o || {};
  const designated = !!d, fukko = fiscal <= 2023;
  return {
    pref, city: name, designated,
    cityRate: c.cityRate ?? (designated ? 8 : 6),
    prefRate: round3((designated ? 2 : 4) + (p.rateAdd || 0)),
    flatCity: (c.flatCity ?? 3000) + (fukko ? 500 : 0),
    flatPref: 1000 + (p.flatAdd || 0) + (fukko ? 500 : FOREST_TAX),
  };
}
const round3 = x => Math.round(x * 1000) / 1000;

// 自治体の上乗せの課税期間がその年度より前に終わる予定なら、確かめるよう知らせる文を返す
export function presetWarnings(pref, city, fiscal) {
  const p = PREFECTURES.find(x => x.name === pref), name = (city || "").trim();
  const c = [...DESIGNATED_CITIES, ...OTHER_CITIES].find(x => x.pref === pref && x.name === name);
  const out = [];
  if (p && p.until && fiscal > p.until) out.push(`${pref}の上乗せ（均等割 +${p.flatAdd}円${p.rateAdd ? `・所得割 +${p.rateAdd}%` : ""}）は ${p.until}年度までの予定です`);
  if (c && c.until && fiscal > c.until) out.push(`${name}の${c.note || "上乗せ"}は ${c.until}年度までの予定です`);
  return out;
}
