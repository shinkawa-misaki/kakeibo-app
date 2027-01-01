// 表示用の書式と DOM の小道具
export const $ = (s, el = document) => el.querySelector(s);
export const yen = v => (v == null || v === "" || isNaN(v)) ? "" : Math.round(Number(v)).toLocaleString("ja-JP");
export const sgn = v => v < 0 ? "neg" : "pos";
export const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
export const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); }; // この端末の日付
export const mLabel = m => `${Number(m.slice(5))}月`;
export const dLabel = d => `${Number(d.slice(5,7))}/${Number(d.slice(8))}`;
export const ymLabel = s => `${Number(s.slice(5))}月`;
export const yesterday = () => { const d = new Date(today() + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); };
