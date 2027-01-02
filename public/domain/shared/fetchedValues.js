// 取ってきた税率・控除の値 { from: 何年から, …, past: 変わる前の値の一覧 } から、その年に使うものを選ぶ
export const allValues = v => v ? [...(Array.isArray(v.past) ? v.past : []), v].filter(x => Number.isInteger(x?.from)).sort((a, b) => a.from - b.from) : [];
export const valueAt = (list, year) => list?.findLast(v => year >= v.from) ?? null;
