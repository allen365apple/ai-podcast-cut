// 最後更新：2026-12-29 06:24（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：下標記也閃：從時間尺一路亮到底
import { useState } from "react";
import { pxPerSecOf, useTimeline } from "../store/timeline";

/** 閃光多寬。播放線連暈圈、把手是 16px，要比它寬才看得到。 */
const W = 56;

/**
 * 切一刀、下標記的回饋。動的地方通常正好被播放線蓋住，畫面上看不出多了一刀或一個標記，
 * 所以在那裡亮一道光往兩邊散開；下標記的那道從時間尺一路亮到底。動畫播完自己消失，不擋滑鼠。
 */
export default function CutFlash({ top, height }: { top: number; height: number }) {
  const flash = useTimeline((s) => s.flash);
  const px = useTimeline(pxPerSecOf);
  const viewStartMs = useTimeline((s) => s.viewStartMs);
  // 換了一集再回來，上一次的閃光不重播
  const [gone, setGone] = useState(() => useTimeline.getState().flash?.n ?? 0);
  if (!flash || flash.n === gone) return null;
  const x = ((flash.ms - viewStartMs) / 1000) * px;
  return (
    <span
      key={flash.n}
      data-testid="cut-flash"
      className="cut-flash pointer-events-none absolute z-[8]"
      style={{ left: Math.round(x) - W / 2, top: flash.whole ? 0 : top, width: W, height: flash.whole ? top + height : height }}
      onAnimationEnd={() => setGone(flash.n)}
      aria-hidden
    />
  );
}
