// 最後更新：2026-12-31 03:00（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：播放速率有哪幾種放在這裡，AI 用同一份
// J / K / L 轉盤（shuttle）的狀態機。
//
// L 一直按往前加速、J 一直按往回加速、K 停。每按一次加 0.5 倍：
// 1x → 1.5x → 2x → … → 5x，到 5x 再按一次回到 1x（不用先停下來重來）。
// **J 與 L 互相抵銷** —— 順向 3x 的時候按 J 不是立刻倒帶，是先降到 2.5x。
// 這是找位置時最重要的手感：衝過頭了就反手點一下，而不是停下來重新拖。
//
// 純狀態機，不碰 DOM：實際播放在 engine/player.ts。
export interface ShuttleState {
  /** -1 倒退、0 停、1 前進。 */
  dir: -1 | 0 | 1;
  /** 速率倍數（0 = 停）。慢速是 0.5。 */
  rate: number;
}

export const SHUTTLE_STOPPED: ShuttleState = { dir: 0, rate: 0 };

export const SHUTTLE_MAX = 5;
export const SHUTTLE_STEP = 0.5;

const SPEEDS = Array.from({ length: Math.round((SHUTTLE_MAX - 1) / SHUTTLE_STEP) + 1 }, (_, i) => 1 + i * SHUTTLE_STEP);

/** 階梯。每按一次 J / L 就在這上面走一格。 */
export const SHUTTLE_LADDER: readonly number[] = [...SPEEDS.map((x) => -x).reverse(), 0, ...SPEEDS];

export const SLOW_RATE = 0.5;

/** 播放速率選單上有的。 */
export const RATES: readonly number[] = [1, 1.25, 1.5, 2];

function valueOf(s: ShuttleState): number {
  return s.dir * s.rate;
}

function toState(v: number): ShuttleState {
  if (v === 0) return SHUTTLE_STOPPED;
  return { dir: v > 0 ? 1 : -1, rate: Math.abs(v) };
}

/**
 * 往階梯的某個方向走一格：取「嚴格大於（或小於）目前值」的第一格。
 *
 * 不用「找最近的一格再 ±1」—— 慢速 0.5x 剛好卡在 0 與 1 中間，最近的一格是平手，
 * 往哪邊解都會有一邊錯（從順向 0.5x 按 J 應該是停下來，不是直接倒退 1x）。
 */
function step(v: number, up: boolean): number {
  if (up) {
    for (const x of SHUTTLE_LADDER) if (x > v + 1e-9) return x;
    return 1; // 已經最快：回到 1x
  }
  for (let i = SHUTTLE_LADDER.length - 1; i >= 0; i--) if (SHUTTLE_LADDER[i] < v - 1e-9) return SHUTTLE_LADDER[i];
  return -1;
}

export interface ShuttleOpts {
  /** 按住 K 再點 J / L：慢速（0.5x）。 */
  slow?: boolean;
}

export function nextShuttle(state: ShuttleState, key: "J" | "K" | "L", opts: ShuttleOpts = {}): ShuttleState {
  if (key === "K") return SHUTTLE_STOPPED;
  if (opts.slow) return { dir: key === "L" ? 1 : -1, rate: SLOW_RATE };
  return toState(step(valueOf(state), key === "L"));
}

/** 傳輸列顯示用。 */
export function shuttleLabel(s: ShuttleState): string {
  if (!s.dir || !s.rate) return "";
  const arrows = s.dir < 0 ? "◀◀" : "▶▶";
  return `${arrows} ${s.rate}x`;
}
