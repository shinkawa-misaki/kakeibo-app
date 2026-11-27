// 行の ID（種類の接頭辞＋時刻＋乱数）
export const newId = p => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
