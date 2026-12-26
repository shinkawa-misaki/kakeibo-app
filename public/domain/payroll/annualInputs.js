// 税金タブの年額（給与収入・社会保険料・源泉徴収税額・払った住民税）を、給与タブの値と手入力のどちらにするか
//   - 給与タブか計算から額が出るなら、それを使う（画面では直せない）
//   - 給与の明細がその年の 12 か月分そろっていなくて、年額を手で入れてあるときは、手入力を使う
//     （途中までの明細の合計で、入れてある年額を置きかえないため）
//   - 額が出ないとき（明細の無い年の給与収入など）は、手入力
import { nz } from "../shared/rounding.js";

export const FROM_PAYROLL = ["salary", "social", "withheld"];

// 返り値: auto（自動の額。無ければ null）・locked（自動の額を使うので直せない）・unused（使わない手入力。あれば額）
export function annualInput(manual, auto, full) {
  const m = nz(manual), a = auto ?? null, locked = a !== null && (full || m === null);
  return { auto: a, locked, unused: locked && m !== null && m !== a ? m : null };
}

// 税金の計算に渡す入力。自動の額を使う項目は、手入力を外す（データからは消さない）
export function resolveInputs(inp, auto) {
  const out = {...inp}, from = {};
  for (const k of FROM_PAYROLL) {
    from[k] = annualInput(inp[k], auto?.[k], auto?.months === 12);
    if (from[k].locked) delete out[k];
  }
  return { inp: out, from };
}
