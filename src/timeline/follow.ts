// 最後更新：2026-12-28 14:38（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：從 TrackHeaders 搬出來，時間軸的分隔線也要用
import type { PointerEvent as ReactPointerEvent } from "react";

/** 按住之後一路跟到放開。 */
export function follow(e: ReactPointerEvent, move: (ev: PointerEvent) => void, end: (ok: boolean) => void) {
  const done = (ok: boolean) => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", cancel);
    end(ok);
  };
  const up = () => done(true);
  const cancel = () => done(false);
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", cancel);
  e.preventDefault();
}
