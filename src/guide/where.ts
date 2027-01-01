// 最後更新：2027-01-02 04:44（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新檔：教學要亮哪裡：找得到的按鈕、時間軸上的片段和接點
import { useProject } from "../store/project";
import { pxPerSecOf, useTimeline } from "../store/timeline";
import { timelineOf } from "../tracks/current";
import { endOf } from "../tracks/model";
import type { Box } from "./place";

/** 畫面上第一個看得到的。被蓋在別的分頁後面的不算。 */
export function el(q: string): HTMLElement | null {
  for (const x of document.querySelectorAll<HTMLElement>(q)) {
    if (x.closest("[data-behind], [inert]")) continue;
    const r = x.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) return x;
  }
  return null;
}

/** 上面寫著這幾個字的按鈕。 */
export const byText = (root: string, ...words: string[]): HTMLElement | null => [...document.querySelectorAll<HTMLElement>(`${root} button`)].find((b) => b.getBoundingClientRect().width > 0 && words.some((w) => b.textContent?.includes(w))) ?? null;

export const main = () => {
  const id = useProject.getState().activeMediaId;
  return id ? timelineOf(id).tracks[0] : null;
};

/** 主軌在時間軸上的一段（成品時間）。 */
export function onTrack(startMs: number, endMs: number): Box | null {
  const cv = el("[data-testid=timeline-canvas]");
  const row = main() && el(`[data-track="${main()!.id}"]`);
  if (!cv || !row) return null;
  const [c, r, s] = [cv.getBoundingClientRect(), row.getBoundingClientRect(), useTimeline.getState()];
  const x = (ms: number) => Math.max(c.left, Math.min(c.right, c.left + ((ms - s.viewStartMs) / 1000) * pxPerSecOf(s)));
  return { left: x(startMs), top: r.top, width: Math.max(0, x(endMs) - x(startMs)), height: r.height };
}

export function clipBox(i: number): Box | null {
  const c = main()?.clips[i];
  return c ? onTrack(c.startMs, endOf(c)) : null;
}

/** 第 i 段和它前一段中間，寬一點才看得到。 */
export function jointBox(i: number, half = 14): Box | null {
  const c = main()?.clips[i];
  const b = c && onTrack(c.startMs, c.startMs);
  return b ? { ...b, left: b.left - half, width: half * 2 } : null;
}

/** 疊在一起的地方：第幾段跟前一段疊著、疊多長。 */
export function laps(): { i: number; ms: number }[] {
  const cs = main()?.clips ?? [];
  return cs.flatMap((c, i) => (i && endOf(cs[i - 1]) - c.startMs > 1 ? [{ i, ms: endOf(cs[i - 1]) - c.startMs }] : []));
}
