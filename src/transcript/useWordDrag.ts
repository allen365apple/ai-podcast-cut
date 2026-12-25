// 最後更新：2026-12-26 00:39（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：在逐字稿上拖著選字
import { useEffect, useMemo, useRef } from "react";

/** 離上下邊這麼近就開始捲。 */
const EDGE_PX = 36;

const idOf = (el: Element | null | undefined): number | null => {
  const v = el?.closest<HTMLElement>("[data-wid]")?.dataset.wid;
  return v == null ? null : Number(v);
};

/** 這一列裡離 (x, y) 最近的字：同一行裡最後一個在游標左邊的，都不是就取第一個。 */
function nearestInRow(row: Element, x: number, y: number): number | null {
  let best: number | null = null;
  for (const el of row.querySelectorAll<HTMLElement>("[data-wid]")) {
    const r = el.getBoundingClientRect();
    if (r.top > y) break;
    if (best === null || r.left <= x || r.bottom < y) best = Number(el.dataset.wid);
  }
  return best ?? idOf(row.querySelector("[data-wid]"));
}

/**
 * 在逐字稿上按住拖過去選一段字，拖到上下邊會自動捲。
 *
 * 事件掛在 window：拖到逐字稿外面（甚至視窗外面）放開也收得到，不會卡在「還在拖」。
 */
export function useWordDrag(scrollRef: React.RefObject<HTMLElement>, on: { extend: (from: number, to: number) => void; done: () => void }) {
  const cb = useRef(on);
  cb.current = on;
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  return useMemo(
    () => ({
      dragging: () => stop.current !== null,
      onPointerDown: (e: React.PointerEvent) => {
        const from = idOf(e.target as Element);
        const box = scrollRef.current;
        if (e.button !== 0 || e.shiftKey || from === null || !box) return;
        let x = e.clientX;
        let y = e.clientY;
        let last = from;
        let raf = 0;

        const update = () => {
          const r = box.getBoundingClientRect();
          const cx = Math.max(r.left + 4, Math.min(r.right - 20, x));
          const cy = Math.max(r.top + 4, Math.min(r.bottom - 4, y));
          const el = document.elementFromPoint(cx, cy);
          const row = el?.closest("[data-sid]");
          const to = idOf(el) ?? (row ? nearestInRow(row, cx, cy) : null);
          if (to === null || to === last) return;
          last = to;
          cb.current.extend(from, to);
        };
        const scroll = () => {
          const r = box.getBoundingClientRect();
          const over = y < r.top + EDGE_PX ? y - (r.top + EDGE_PX) : y > r.bottom - EDGE_PX ? y - (r.bottom - EDGE_PX) : 0;
          if (over) {
            box.scrollTop += Math.max(-24, Math.min(24, over / 3));
            update();
          }
          raf = requestAnimationFrame(scroll);
        };
        const move = (ev: PointerEvent) => {
          x = ev.clientX;
          y = ev.clientY;
          update();
        };
        const end = () => {
          cancelAnimationFrame(raf);
          window.removeEventListener("pointermove", move);
          window.removeEventListener("pointerup", end);
          window.removeEventListener("pointercancel", end);
          stop.current = null;
          if (last !== from) cb.current.done();
        };
        stop.current = end;
        raf = requestAnimationFrame(scroll);
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", end);
        window.addEventListener("pointercancel", end);
      },
    }),
    [scrollRef],
  );
}
