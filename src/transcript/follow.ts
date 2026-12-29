// 最後更新：2026-12-29 06:28（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：正在播的句子維持在中段；只捲一點、還看得到的時候手停了就接著跟
// 逐字稿跟著播放走的規則。純函式，不碰 DOM；事件與捲動在 useFollow.ts。
import type { FollowMode } from "../store/playback";

/** 正在播的那一句看不看得到：整句都在中段 / 整句看得到但貼著上下緣 / 只露一部分 / 看不到。 */
export type Seen = "mid" | "edge" | "part" | "out";

/** 中段：離上緣這麼多、離下緣這麼多之間（佔視窗高度的比例）。下面留得多，眼睛才看得到接下來要唸的。 */
export const BAND_TOP = 0.1;
export const BAND_BOTTOM = 0.3;

interface Span {
  top: number;
  bottom: number;
}

/** 這一句在視窗的哪一帶。視窗太矮或這一句太長、放不進中段的時候，整句看得到就當作在中段。 */
export function seenOf(row: Span, box: Span): Seen {
  if (row.bottom <= box.top || row.top >= box.bottom) return "out";
  if (row.top < box.top || row.bottom > box.bottom) return "part";
  const h = box.bottom - box.top;
  const [a, b] = [box.top + h * BAND_TOP, box.bottom - h * BAND_BOTTOM];
  if (row.bottom - row.top > b - a) return "mid";
  return row.top >= a && row.bottom <= b ? "mid" : "edge";
}

/** 使用者把畫面拿去用了（捲走、選字）：在他還回來之前不准動捲軸。 */
export interface Hold {
  on: boolean;
  /** 動手選過字：播放追上來也不還，手上的事可能還沒做完。 */
  picked: boolean;
  atMs: number;
}

export const FREE: Hold = { on: false, picked: false, atMs: 0 };

/** 手停多久才算捲完了。 */
export const SETTLE_MS = 1500;

/** 使用者捲動（scroll）或在字上按下去（pick）。 */
export function grab(h: Hold, how: "scroll" | "pick", nowMs: number): Hold {
  return { on: true, picked: (h.on && h.picked) || how === "pick", atMs: nowMs };
}

/**
 * 播到下一句時問一次，要不要接著跟。
 *
 * 正在播的那句還看得到（只捲了一點，或捲到別處之後播放追上來了）、手也停夠久了：接著跟。
 * 看不到了：他是捲去看別的地方，留在那裡，等他按「回到正在播的地方」或播放追上來。
 */
export function catchUp(h: Hold, seen: Seen, nowMs: number): Hold {
  if (!h.on || seen === "out") return h;
  return !h.picked && nowMs - h.atMs >= SETTLE_MS ? FREE : h;
}

/**
 * 播放中換到下一句（或使用者跳到別處）時，畫面要不要動。
 *
 * 跳過來的那一列只要露出一部分就不動：通常是剛點了它，畫面一跳，雙擊的第二下會落在別的字上。
 * "page"（預設）：還在中段就不動，快唸到上下緣就翻一頁，唸的地方不會貼著視窗的天地。
 * "center"：每一句都拉回正中間。
 */
export function followMove(mode: FollowMode, seen: Seen, jumped: boolean): "none" | "center" | "page" {
  if (mode === "off") return "none";
  if (jumped) return seen === "out" ? "center" : "none";
  if (mode === "center") return "center";
  return seen === "mid" ? "none" : "page";
}
