// 最後更新：2026-12-28 11:43（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：剪掉的那一串，接起來的地方在成品的哪裡
import type { CutRange } from "../analysis/cuts";
import { toOut, type Derived } from "../tracks/derive";

/** 聽接起來的樣子時，前後各播多久。 */
const AROUND_MS = 2000;
/** 一串字中間留了一段沒字的聲音（笑聲）就連著播完；隔得比這久，是後面那段被搬走了。 */
const NEAR_MS = 5000;

/** 剪掉 r 之後要播成品的哪一段；atMs = 接起來的那一點。 */
export function hearRange(d: Derived, r: CutRange): CutRange & { atMs: number } {
  const hit = d.cuts.filter((c) => c.endMs > r.startMs && c.startMs < r.endMs);
  const atMs = toOut(d, hit[0]?.startMs ?? r.startMs, "prev");
  const to = toOut(d, hit[hit.length - 1]?.endMs ?? r.endMs, "next");
  const end = to >= atMs && to - atMs < NEAR_MS ? to : atMs;
  return { startMs: Math.max(0, atMs - AROUND_MS), endMs: Math.min(d.outMs, end + AROUND_MS), atMs };
}
