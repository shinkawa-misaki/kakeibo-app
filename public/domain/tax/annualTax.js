// 1 年分（所得の年 y）の所得税・年末調整と、翌年度の住民税・ふるさと納税の上限目安
// ふるさと納税はワンストップ特例（確定申告なし）を前提にする。
import { floor, f100, f1000, pick } from "../shared/rounding.js";
import { kyuyoShotoku, basicIT, lifeIT, lifeMaxIT, quakeMaxIT, bracket, incomeTax } from "./incomeTax.js";
import { basicRT, lifeRT } from "./residentTax.js";
import { disabilityDeduction } from "./disability.js";
import { personalDeductions } from "./personalDeductions.js";
import { standardResidentSetting } from "./municipalities.js";

// inp: 税金タブの入力、auto: 給与タブから集計した年額（無ければ null）、rs: 翌年度の自治体の設定
export function taxYear(y, inp, auto, rs) {
  const r = { year: y, fiscal: y + 1 };
  r.salary = pick(inp.salary, auto ? auto.salary : null);
  if (r.salary === null) return null;
  r.social = pick(inp.social, auto ? auto.social : 0);
  r.withheld = pick(inp.withheld, auto ? auto.withheld : 0);
  const other = pick(inp.otherDed, 0);
  const dis = disabilityDeduction(inp.disability, y);
  r.gIT = kyuyoShotoku(r.salary, y, false);
  r.gRT = kyuyoShotoku(r.salary, y, true);
  const pd = personalDeductions(y, inp, r.gIT, r.gRT);
  r.persIT = pd.it; r.persRT = pd.rt;
  // 所得税
  r.lifeIT = Math.min(lifeMaxIT(y), lifeIT(inp.lifeGeneral, y) + lifeIT(inp.lifeKaigo, y) + lifeIT(inp.lifePension, y));
  r.quakeIT = Math.min(quakeMaxIT(y), pick(inp.quake, 0));
  r.basicIT = basicIT(y, r.gIT);
  r.disabIT = dis.it;
  r.dedIT = r.social + r.lifeIT + r.quakeIT + r.basicIT + r.disabIT + pd.it.total + other;
  r.taxableIT = f1000(Math.max(0, r.gIT - r.dedIT));
  r.incomeTax = incomeTax(r.taxableIT, y);
  r.yearEnd = r.withheld - r.incomeTax; // プラスなら還付
  // 住民税（翌年度）
  r.lifeRT = Math.min(70000, lifeRT(inp.lifeGeneral) + lifeRT(inp.lifeKaigo) + lifeRT(inp.lifePension));
  r.quakeRT = Math.min(25000, floor(pick(inp.quake, 0) / 2));
  r.basicRT = basicRT(r.gRT);
  r.disabRT = dis.rt;
  r.dedRT = r.social + r.lifeRT + r.quakeRT + r.basicRT + r.disabRT + pd.rt.total + other;
  r.taxableRT = f1000(Math.max(0, r.gRT - r.dedRT));
  // 税率・均等割の欄が空なら、標準の率・額で計算する
  const normal = standardResidentSetting(y + 1, !!rs.designated), set = k => pick(rs[k], normal[k]);
  const cr = set("cityRate") / 100, pr = set("prefRate") / 100;
  r.preCity = floor(r.taxableRT * cr);
  r.prePref = floor(r.taxableRT * pr);
  // 調整控除（人的控除差: 基礎控除の差 5万円 ＋ 障害者・配偶者・扶養・ひとり親などの差）。合計所得 2,500万円を超えると無い
  const diff = 50000 + dis.diff + pd.diff;
  const adj = r.gRT > 25000000 ? 0 : r.taxableRT <= 2000000 ? Math.min(diff, r.taxableRT) * 0.05 : Math.max(diff - (r.taxableRT - 2000000), 50000) * 0.05;
  const cShare = rs.designated ? 0.8 : 0.6; // 市の取り分（指定都市 8:2、一般 6:4）
  r.adjCity = Math.min(r.preCity, floor(adj * cShare));
  r.adjPref = Math.min(r.prePref, floor(adj * (1 - cShare)));
  // 非課税（地方税法 24条の5・295条）。所得の額で、所得割だけ・均等割も 0 になる
  const ex = residentExempt(r.gRT, pd.people, dis.rt > 0 || !!inp.single);
  r.exempt = ex.flat ? "all" : ex.wari ? "wari" : "";
  const aftC = ex.wari ? 0 : r.preCity - r.adjCity, aftP = ex.wari ? 0 : r.prePref - r.adjPref;
  // ふるさと納税
  const D = pick(inp.furusato, 0), base = Math.max(0, D - 2000);
  const b = bracket(Math.max(0, r.taxableRT - diff), y), itr = r.taxableRT - diff > 0 ? b[1] / 100 * 1.021 : 0;
  r.itRate = r.taxableRT - diff > 0 ? b[1] : 0;
  const tok = base * (0.9 - itr);
  const tC = Math.min(floor(tok * cShare), floor(aftC * 0.2)), tP = Math.min(floor(tok * (1 - cShare)), floor(aftP * 0.2));
  const ratio = itr / (0.9 - itr);
  r.furuCity = floor(base * 0.1 * cShare) + tC + floor(tC * ratio);
  r.furuPref = floor(base * 0.1 * (1 - cShare)) + tP + floor(tP * ratio);
  r.wariCity = f100(Math.max(0, aftC - r.furuCity));
  r.wariPref = f100(Math.max(0, aftP - r.furuPref));
  r.flatCity = ex.flat ? 0 : set("flatCity"); r.flatPref = ex.flat ? 0 : set("flatPref");
  r.resident = r.wariCity + r.wariPref + r.flatCity + r.flatPref;
  r.residentMonthly = f100(r.resident / 12);
  r.residentFirst = r.resident - r.residentMonthly * 11;
  r.furusatoLimit = f1000((aftC + aftP) * 0.2 / (0.9 - itr) + 2000);
  r.rs = rs;
  return r;
}

// 住民税の非課税の判定（1級地の額。2級地・3級地の自治体は、均等割の基準がもう少し低い）
//   障害者・寡婦・ひとり親で合計所得 135万円以下: 所得割・均等割とも非課税
//   均等割: 合計所得 ≦ 35万円 × 人数 ＋ 10万円（＋ 同一生計配偶者か扶養親族がいれば 21万円）
//   所得割: 総所得金額等 ≦ 35万円 × 人数 ＋ 10万円（＋ 同一生計配偶者か扶養親族がいれば 32万円）
//   people: 本人＋同一生計配偶者＋扶養親族（16歳未満の子は入力が無いので数えない）
export function residentExempt(total, people, special) {
  if (special && total <= 1350000) return { flat: true, wari: true };
  const base = 350000 * people + 100000, family = people > 1;
  return { flat: total <= base + (family ? 210000 : 0), wari: total <= base + (family ? 320000 : 0) };
}
