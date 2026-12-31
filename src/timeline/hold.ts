// 最後更新：2026-12-31 08:04（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新檔：按住拖才算拖，點一下照舊；Esc 取消；拖到邊邊自動捲
import type { PointerEvent as ReactPointerEvent } from "react";

export interface Point {
  clientX: number;
  clientY: number;
}

interface Hold {
  /** 真的開始拖了。回 false 就不拖。 */
  start: () => boolean;
  /** 滑鼠動了，或畫面自己捲了。 */
  move: (p: Point) => void;
  /** 每一格畫面叫一次：靠近邊邊就捲，有捲到回 true。 */
  scroll: (p: Point) => boolean;
  /** 放開是 true；按 Esc、系統中斷是 false。 */
  end: (ok: boolean, p: Point) => void;
}

/** 手抖這麼多還算點一下。 */
const SLOP_PX = 4;
/** 離邊邊這麼近就開始捲。 */
const EDGE_PX = 36;

/** 離邊邊多近、該捲多快。中間是 0。 */
export const edgePull = (v: number, a: number, b: number): number => {
  const over = v < a + EDGE_PX ? v - a - EDGE_PX : v > b - EDGE_PX ? v - b + EDGE_PX : 0;
  return Math.max(-18, Math.min(18, over / 3));
};

/** 拖過的那一下，放開時瀏覽器還會送一個點擊，吃掉它。 */
function eatClick() {
  const eat = (ev: MouseEvent) => {
    ev.preventDefault();
    ev.stopPropagation();
  };
  window.addEventListener("click", eat, true);
  setTimeout(() => window.removeEventListener("click", eat, true), 0);
}

/** 按在一個點得下去的東西上：沒動就是點一下，動了才是拖。回一個「現在就停」。 */
export function hold(e: ReactPointerEvent, on: Hold): () => void {
  const id = e.pointerId;
  const from: Point = { clientX: e.clientX, clientY: e.clientY };
  let last = from;
  let state: "wait" | "drag" | "over" = "wait";
  let raf = 0;
  const step = () => {
    raf = requestAnimationFrame(step);
    if (on.scroll(last)) on.move(last);
  };
  const finish = (ok: boolean) => {
    if (state !== "drag") return;
    state = "over";
    cancelAnimationFrame(raf);
    on.end(ok, last);
  };
  const off = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", stop);
    window.removeEventListener("blur", stop);
    window.removeEventListener("keydown", key, true);
  };
  const stop = () => {
    finish(false);
    off();
  };
  const move = (ev: PointerEvent) => {
    if (ev.pointerId !== id) return;
    last = { clientX: ev.clientX, clientY: ev.clientY };
    if (state === "wait") {
      if (Math.hypot(last.clientX - from.clientX, last.clientY - from.clientY) < SLOP_PX) return;
      if (!on.start()) {
        state = "over";
        return;
      }
      state = "drag";
      raf = requestAnimationFrame(step);
    }
    if (state === "drag") on.move(last);
  };
  const up = (ev: PointerEvent) => {
    if (ev.pointerId !== id) return;
    if (state !== "wait") eatClick();
    finish(true);
    off();
  };
  // 按了 Esc 之後手還按著，要等放開才算完，不然放開那一下會變成點擊
  const key = (ev: KeyboardEvent) => {
    if (ev.key !== "Escape" || state !== "drag") return;
    ev.preventDefault();
    ev.stopPropagation();
    finish(false);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", stop);
  window.addEventListener("blur", stop);
  window.addEventListener("keydown", key, true);
  return stop;
}
