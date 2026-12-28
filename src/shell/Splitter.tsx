// 最後更新：2026-12-28 14:43（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：調高度的把手兩邊各多 3px 也抓得到
import type { PointerEvent as ReactPointerEvent } from "react";

// 拖曳把手：axis "x" → 直立細條（調左右）、"y" → 水平細條（調上下）。上下的看起來很細，兩邊各多 3px 也抓得到；左右的旁邊是捲軸，不加。
export default function Splitter({ axis, onPointerDown }: { axis: "x" | "y"; onPointerDown: (e: ReactPointerEvent) => void }) {
  return (
    <div
      onPointerDown={onPointerDown}
      role="separator"
      aria-orientation={axis === "x" ? "vertical" : "horizontal"}
      className={
        "relative shrink-0 bg-fg/10 hover:bg-accent/60 active:bg-accent transition-colors " +
        (axis === "x" ? "w-1 cursor-col-resize" : "h-1 cursor-row-resize before:absolute before:z-10 before:content-[''] before:inset-x-0 before:-inset-y-[3px]")
      }
    />
  );
}
