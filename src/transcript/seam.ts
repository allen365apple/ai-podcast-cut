// 最後更新：2026-12-29 20:47（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：接起來的地方只看正片，不會認成精華裡的那一份
import type { Cut, CutRange } from "../analysis/cuts";
import { toOut, type Derived } from "../tracks/derive";
import { endOf, mainOf } from "../tracks/model";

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

export interface Seam {
  cut: Cut;
  /** 接起來的那兩段（片段 id）。 */
  left: string;
  right: string;
}

/** 可以微調的接點：剪掉的只有一塊，而且前後兩段在主軌上真的接在一起，中間沒有空白。 */
export function seamOf(d: Derived, r: CutRange): Seam | null {
  const hit = d.cuts.filter((c) => c.endMs > r.startMs && c.startMs < r.endMs);
  if (hit.length !== 1) return null;
  const [cut] = hit;
  const { clips } = mainOf(d.tl);
  const i = clips.findIndex((c, n) => {
    const next = clips[n + 1];
    if (d.copies.has(c.id) || (next && d.copies.has(next.id))) return false;
    return c.mediaId === d.mediaId && c.outMs === cut.startMs && next?.mediaId === d.mediaId && next.inMs === cut.endMs && next.startMs <= endOf(c);
  });
  return i < 0 ? null : { cut, left: clips[i].id, right: clips[i + 1].id };
}
