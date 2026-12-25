// 最後更新：2026-12-26 04:21（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：播放時逐字稿什麼時候該捲、什麼時候放手的規則
// 逐字稿跟著播放走的規則。純函式，不碰 DOM；事件與捲動在 useFollow.ts。
import type { FollowMode } from "../store/playback";

/** 正在播的那一列看不看得到：整列 / 只露一部分 / 看不到。 */
export type Seen = "full" | "part" | "out";

/** 使用者把畫面拿去用了（捲走、選字）：在他還回來之前不准動捲軸。 */
export interface Hold {
  on: boolean;
  /** 動手選過字：播放追上來也不還，手上的事可能還沒做完。 */
  picked: boolean;
  /** 正在播的那一列離開過畫面。沒離開過就不算「追上」。 */
  left: boolean;
  atMs: number;
}

export const FREE: Hold = { on: false, picked: false, left: false, atMs: 0 };

/** 手停多久才算捲完了。 */
export const SETTLE_MS = 1500;

/** 使用者捲動（scroll）或在字上按下去（pick）。 */
export function grab(h: Hold, how: "scroll" | "pick", nowMs: number): Hold {
  return { on: true, picked: (h.on && h.picked) || how === "pick", left: h.on && h.left, atMs: nowMs };
}

/** 播到下一句時問一次：只是捲到別處、播放又追上來了，就接著跟。 */
export function catchUp(h: Hold, seen: Seen, nowMs: number): Hold {
  if (!h.on) return h;
  if (seen === "out") return h.left ? h : { ...h, left: true };
  return h.left && !h.picked && nowMs - h.atMs >= SETTLE_MS ? FREE : h;
}

/**
 * 播放中換到下一句（或使用者跳到別處）時，畫面要不要動。
 *
 * "page"（預設）：整列都還看得到就不動，讀到底才翻一頁。跳過來的那一列只要露出一部分就不動 ——
 * 通常是剛點了它，畫面一跳，雙擊的第二下會落在別的字上。
 * "center"：每一句都拉回正中間。
 */
export function followMove(mode: FollowMode, seen: Seen, jumped: boolean): "none" | "center" | "page" {
  if (mode === "off") return "none";
  if (mode === "center") return "center";
  if (jumped) return seen === "out" ? "center" : "none";
  return seen === "full" ? "none" : "page";
}
