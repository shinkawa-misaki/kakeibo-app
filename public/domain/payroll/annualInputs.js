// 税金タブの年額（給与収入・社会保険料・源泉徴収税額・払った住民税）を、給与タブの値と手入力のどちらにするか
//   - 給与タブか計算から額が出るなら、それを使う（画面では直せない）
//   - 給与の明細がその年の 12 か月分そろっていなくて、年額を手で入れてあるときは、手入力を使う
//     （途中までの明細の合計で、入れてある年額を置きかえないため）
//   - 12月の給与まであるのに 12 か月分そろっていない年（途中から付けはじめた年・途中で入社した年）は、明細の合計を見せながら、手でも入れられる
//   - 国民健康保険・国民年金は給与から引かれないので、社会保険料の欄には自分で納めた額を入れ、給与から引かれた額（雇用保険）に足す
//   - 額が出ないとき（明細の無い年の給与収入など）は、手入力
import { nz } from "../shared/rounding.js";

export const FROM_PAYROLL = ["salary", "social", "withheld"];

// 返り値: auto（自動の額。無ければ null）・locked（自動の額を使うので直せない）
export function annualInput(manual, auto, full) {
  const m = nz(manual), a = auto ?? null, locked = a !== null && (full || m === null);
  return { auto: a, locked };
}

// 税金の計算に渡す入力。自動の額を使う項目は、手入力を外す（データからは消さない）
//   auto.short: 12月の給与まであるのに 12 か月分そろっていない。auto.ownSocial: 社会保険料を自分で納めている
export function resolveInputs(inp, auto) {
  const out = {...inp}, from = {};
  for (const k of FROM_PAYROLL) {
    from[k] = annualInput(inp[k], auto?.[k], auto?.months === 12);
    if (from[k].locked || (from[k].auto !== null && nz(inp[k]) === null)) delete out[k];
    if (auto?.short) from[k].locked = false;
    if (k === "social" && auto?.ownSocial) {
      from[k] = { auto: from[k].auto, locked: false, add: true };
      if (nz(inp[k]) !== null) out[k] = nz(inp[k]) + (from[k].auto ?? 0);
    }
  }
  return { inp: out, from };
}
