// 最後更新：2026-12-29 20:13（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：記住最近幾個錯誤，回報問題時可以附上
// 只留在這個分頁，重新整理還在（畫面壞掉時人會先重新整理），關掉就沒了。
const KEY = "aicut:errors";
const KEEP = 8;

export interface Trouble {
  at: number;
  text: string;
}

const load = (): Trouble[] => {
  try {
    const v: unknown = JSON.parse(sessionStorage.getItem(KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is Trouble => typeof x?.at === "number" && typeof x?.text === "string") : [];
  } catch {
    return [];
  }
};

let list: Trouble[] | null = null;

export const troubles = (): readonly Trouble[] => (list ??= load());

export function noteTrouble(text: string): void {
  const s = text.trim().slice(0, 400);
  if (!s) return;
  // 同一個錯一直冒出來只算一次，記最後的時間
  list = [...troubles().filter((x) => x.text !== s), { at: Date.now(), text: s }].slice(-KEEP);
  try {
    sessionStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    /* 不能存就只留在記憶體 */
  }
}
