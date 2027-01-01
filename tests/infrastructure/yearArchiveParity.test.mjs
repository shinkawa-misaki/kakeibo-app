// 年末のバックアップ: server.py の版（data_repository.py）と、ブラウザの版（domain/ledger/yearArchive.js）が同じ結果か:
//   node tests/infrastructure/yearArchiveParity.test.mjs   （python3 を使う。通信はしない）
import { execFileSync } from "node:child_process";
import { spec, ROOT } from "../lib/spec.mjs";
import { extractYear, hasYear } from "../../public/domain/ledger/yearArchive.js";

const { describe, it, eq, done } = spec("infrastructure/yearArchiveParity");

// 元の文書は Python のテスト（tests/infrastructure/yearly_backup_test.py）の DOC に、資産・振替・式を足したもの
const py = JSON.parse(execFileSync("python3", ["-c", `
import json, sys
sys.path[:0] = ["tests/infrastructure", "tests/lib", "."]
import yearly_backup_test as t
from data_repository import extract_year, has_year
doc = {**json.loads(json.dumps(t.DOC)), "budget": {"items": []}}
doc["assets"] = [{"id": "p", "name": "P", "balance": 500, "asOf": "2025-06-30"}, {"id": "q", "name": "Q", "asOf": ""}, {"id": "r", "name": "R", "balance": 9, "asOf": "2026-07-01"}]
for t_, a_, b_ in zip(doc["transactions"], "pqpr", ["q", None, "r", "p"]): t_.update({"asset": a_, **({"transfer": b_} if b_ else {})})
for box in [doc["fixed"]["refunds"], doc["fixed"]["items"][0]["values"], doc["overview"]["incomes"][0]["values"]]:
    box["formulas"] = {k: "=1+1" for k in box}
print(json.dumps({"doc": doc, "years": {str(y): [has_year(doc, y), extract_year(doc, y)] for y in range(2024, 2029)}}))`], { cwd: ROOT, encoding: "utf8" }));

describe("年末の 1 年分（Python 版との照合）", () => {
  for (const yr of Object.keys(py.years)) it(`${yr}年の 1 年分が Python 版と同じ`, () => eq([hasYear(py.doc, +yr), extractYear(py.doc, +yr)], py.years[yr]));
  it("1 年分には、その年の金額の式だけ残る", () => {
    const has = JSON.stringify(extractYear(py.doc, 2026));
    eq([has.includes('"formulas":{"2026-'), /"formulas":\{[^}]*"202[57]-0[3-9]/.test(has)], [true, false]);
  });
});

await done();
