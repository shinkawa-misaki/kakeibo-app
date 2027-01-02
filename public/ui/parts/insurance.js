// 社会保険の設定の行（給与タブの「計算の設定」と、初期設定の「社会保険」の段で使う）
import { esc } from "../format.js";
import { rcell, fixedCell } from "../cells.js";
import { KYOKAI, UNION, SEAMEN, OTHER, NHI, HEALTH_KINDS, CARE_KINDS, EMPLOY_KINDS, healthKindOf, unionNames } from "../../domain/payroll/payrollTables.js";
import { PREF_NAMES } from "../../domain/tax/municipalities.js";

const HINT = {
  [KYOKAI]: "都道府県を選ぶと、料率が自動で入ります",
  [UNION]: "一覧にある組合なら、料率が自動で入ります。無ければ「一覧に無い組合」を選んで、料率を入れてください",
  [SEAMEN]: "船員保険の料率が自動で入ります",
  [OTHER]: "共済組合（公務員・教職員など）や、ほかの制度。料率を入れてください",
  [NHI]: "国民健康保険と国民年金は、給与から引かれません（自分で納めます）。給与の計算では 0 にします。納めた額は、給与から引かれた雇用保険と合わせて、税金タブの「社会保険料」に入れてください",
};

// S: 給与の設定、q: その月の料率（ratesFor）。choose: まだ種類を選んでいなければ「選んでください」を出す（初期設定）
export function insuranceRows(S, q, choose = false) {
  const kind = healthKindOf(S), none = choose && !S.healthKind;
  const sel = (k, opts, label, cur = S[k] || "") => `<select class="c" data-path="salary|settings|${k}" aria-label="${esc(label)}">${opts.map(([v, n]) => `<option value="${esc(v)}" ${cur === v ? "selected" : ""}>${esc(n)}</option>`).join("")}</select>`;
  const rate = k => q.auto[k] ? fixedCell(`salary|settings|${k}`, String(q[k]), "公式の資料から自動で入れた値") : rcell(`salary|settings|${k}`, S[k]);
  const kinds = [...(none ? [["", "選んでください"]] : []), ...HEALTH_KINDS.map(k => [k, k])];
  const preset = kind === UNION && unionNames().includes(S.healthUnion), careOk = kind === KYOKAI || kind === SEAMEN || preset;
  const rows = [
    `<tr><td class="t">健康保険</td><td class="t">${sel("healthKind", kinds, "健康保険の種類", none ? "" : kind)}</td><td class="t hint">${none ? "保険証・資格情報に書いてある保険者を選んでください" : HINT[kind]}</td></tr>`,
    kind === KYOKAI && !none ? `<tr><td class="t">支部</td><td class="t">${sel("healthPref", [["", "都道府県を選ぶ"], ...PREF_NAMES.map(p => [p, p])], "協会けんぽの支部")}</td><td class="t hint">勤め先の支部の都道府県（保険証・資格情報の「全国健康保険協会 ○○支部」）</td></tr>` : "",
    kind === UNION && !none ? `<tr><td class="t">組合</td><td class="t">${sel("healthUnion", [["", "一覧に無い組合（料率を手入力）"], ...unionNames().map(n => [n, n])], "健康保険組合")}</td><td class="t hint">保険証・資格情報の保険者名</td></tr>` : "",
    careOk && !none ? `<tr><td class="t">介護保険</td><td class="t">${sel("care", CARE_KINDS.map(k => [k, k || "対象外（40歳未満・65歳以上）"]), "介護保険")}</td><td class="t hint">40〜64歳は健康保険料に足される</td></tr>` : "",
    kind === NHI || none ? "" : `<tr><td class="t">健康保険料率 %</td><td>${rate("healthRate")}</td><td class="t hint">${q.auto.healthRate ? "公表されている料率（本人負担）から" : "本人負担の料率。子ども・子育て支援金は含めない（明細の「健保＋支援金」の料率から支援金率を引いた値）。介護保険（40歳〜）があれば足す"}</td></tr>`,
    none ? "" : `<tr><td class="t">厚生年金保険料率 %</td><td>${rate("pensionRate")}</td><td class="t hint">${kind === NHI ? "国民年金は給与から引かれないので 0" : "18.3% の半分"}</td></tr>`,
    `<tr><td class="t">雇用保険料率 %</td><td>${rate("employRate")}</td><td class="t hint">${sel("employKind", EMPLOY_KINDS.map(k => [k, k || "一般の事業"]), "雇用保険の事業の種類")} 総支給＋通勤手当にかける</td></tr>`,
    none ? "" : `<tr><td class="t">子ども・子育て支援金率 %</td><td>${rate("childRate")}</td><td class="t hint">${kind === NHI ? "国民健康保険と一緒に納めるので、給与からは 0" : "2026年5月支給分から"}</td></tr>`,
  ];
  return rows.join("");
}
