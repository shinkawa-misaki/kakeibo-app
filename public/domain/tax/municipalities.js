// 自治体ごとの個人住民税の税率・均等割（自治体を選ぶと自治体設定に入れる値）
// 住民税はその年の 1月1日に住民票がある市区町村の税率でかかる（会社の所在地ではない）。
//   所得割  一般の市町村: 市 6%・県 4%、政令指定都市: 市 8%・県 2%
//   均等割  市 3,000円・県 1,000円 ＋ 国の森林環境税 1,000円（2024年度〜。この家計簿では県の均等割に含める）
// そのうえに、県や市が独自に上乗せしている税（超過課税: 森林税・水源環境税・みどり税など）を足す。
// 値は令和8年度（2026年度）時点の公表資料から。課税期間が終わったら見直すこと。

import { PREFECTURES, DESIGNATED_CITIES, OTHER_CITIES } from "./municipalityData.js";
import { MUNICIPALITIES } from "./municipalityList.js";
import { allValues, valueAt } from "../shared/fetchedValues.js";

export const FOREST_TAX = 1000; // 国の森林環境税（均等割と一緒に課税）
// 標準税率（組み込みの値）。自治体の税率は、ここからの上乗せ・引き下げの分を標準税率に足して出す
const STANDARD = { city: 6, pref: 4, desCity: 8, desPref: 2, flatCity: 3000, flatPref: 1000, forest: FOREST_TAX };
// 総務省のページから取った標準税率（from の年度から使う。null なら組み込みの値だけ）
let F = null;
export function setFetchedStandard(v) { F = allValues(v).filter(x => x.from >= 2024 && Object.keys(STANDARD).every(k => x[k] >= 0)); }

export const PREF_NAMES = PREFECTURES.map(p => p.name);

// その都道府県の市区町村（総務省の団体コード表の順）
export function citiesOf(pref) { return MUNICIPALITIES[pref] || []; }

// 都道府県・市区町村 → 自治体設定の値。指定都市・独自の税率の市町村以外は一般の市町村の値になる。
// 2023年度までは森林環境税の代わりに復興特別税（市・県 500円ずつ）がかかっていた（合計は同じ 1,000円）
export function municipalityPreset(pref, city, fiscal = 9999) {
  const p = PREFECTURES.find(x => x.name === pref);
  if (!p) return null;
  const name = (city || "").trim();
  const d = DESIGNATED_CITIES.find(x => x.pref === pref && x.name === name);
  const o = d ? null : OTHER_CITIES.find(x => x.pref === pref && x.name === name);
  return { pref, city: name, ...residentValues(fiscal, !!d, d || o || {}, p) };
}

// 税率・均等割: その年度の標準（取った値か組み込みの値）に、市町村（c）・都道府県（p）の上乗せを足す
function residentValues(fiscal, designated, c = {}, p = {}) {
  const fukko = fiscal <= 2023, s = valueAt(F, fiscal) || STANDARD;
  const stdCity = designated ? "desCity" : "city";
  return {
    designated,
    cityRate: round3(s[stdCity] + (c.cityRate == null ? 0 : c.cityRate - STANDARD[stdCity])),
    prefRate: round3((designated ? s.desPref : s.pref) + (p.rateAdd || 0)),
    flatCity: s.flatCity + (c.flatCity == null ? 0 : c.flatCity - STANDARD.flatCity) + (fukko ? 500 : 0),
    flatPref: s.flatPref + (p.flatAdd || 0) + (fukko ? 500 : s.forest),
  };
}
const round3 = x => Math.round(x * 1000) / 1000;

// 自治体をまだ選んでいないときに使う、一般の市町村の標準の税率・均等割
export function standardResidentSetting(fiscal = 9999, designated = false) { return residentValues(fiscal, designated); }

// 自治体の上乗せの課税期間がその年度より前に終わる予定なら、確かめるよう知らせる文を返す
export function presetWarnings(pref, city, fiscal) {
  const p = PREFECTURES.find(x => x.name === pref), name = (city || "").trim();
  const c = [...DESIGNATED_CITIES, ...OTHER_CITIES].find(x => x.pref === pref && x.name === name);
  const out = [];
  if (p && p.until && fiscal > p.until) out.push(`${pref}の上乗せ（均等割 +${p.flatAdd}円${p.rateAdd ? `・所得割 +${p.rateAdd}%` : ""}）は ${p.until}年度までの予定です`);
  if (c && c.until && fiscal > c.until) out.push(`${name}の${c.note || "上乗せ"}は ${c.until}年度までの予定です`);
  return out;
}
