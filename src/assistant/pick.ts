// 最後更新：2026-12-29 18:21（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：勾選清單多一種：精華（勾好複製到最前面）
// 清單只記第幾句到第幾句；剪了沒、還有多長都從現在的時間軸算，所以復原、自己動手剪之後清單會跟著變。
import { coverage, type CutRange } from "../analysis/cuts";
import { cutRangeOf, spanOf } from "../analysis/outline";
import type { Transcript } from "../analysis/types";
import { teaserAtStart } from "../analysis/shownotes";
import { outAfterCut } from "../timeline/actions";
import type { Derived } from "../tracks/derive";
import type { CutItem, PickUse } from "./record";

/** 剪掉九成以上就當作不在了（跟 AI 工具同一個標準）。 */
export const GONE = 0.9;

export interface PickRow extends CutItem {
  /** open＝還可以勾；cut＝已經不在成品裡；front＝已經放到最前面了；stale＝逐字稿換過，對不上了。 */
  state: "open" | "cut" | "front" | "stale";
  range: CutRange;
  /** 現在成品裡還有多長。 */
  leftMs: number;
}

/** 精華頭尾多留一點，字才不會切到。 */
const BREATH_MS = 120;
/** 第 from 到 to 句拿去當精華的範圍：前後的停頓不帶，也不會碰到隔壁的句子。 */
export function clipRangeOf(t: Transcript, from: number, to: number): CutRange {
  const { startMs, endMs } = spanOf(t, from, to);
  return { startMs: Math.max(startMs - BREATH_MS, Math.min(startMs, t.sentences[from - 1]?.endMs ?? 0)), endMs: Math.min(endMs + BREATH_MS, Math.max(endMs, t.sentences[to + 1]?.startMs ?? t.durationMs)) };
}

/** 這一段在最前面的精華裡了沒。 */
function inFront(d: Derived, r: CutRange): boolean {
  const end = teaserAtStart(d.keeps)?.endMs ?? 0;
  const has = d.keeps.reduce((s, k) => (k.outStartMs < end ? s + Math.max(0, Math.min(k.srcEndMs, r.endMs) - Math.max(k.srcStartMs, r.startMs)) : s), 0);
  return end > 0 && has >= (r.endMs - r.startMs) * (1 - coverage(d.cuts, r)) * GONE;
}

export function pickRows(items: readonly CutItem[], t: Transcript | undefined, d: Derived, use?: PickUse): PickRow[] {
  return items.map((x) => {
    // 重新辨識過之後同一個編號是別句話：起點對不上就不能剪
    if (!t || !t.sentences[x.to] || t.sentences[x.from]?.startMs !== x.at) return { ...x, state: "stale", range: { startMs: 0, endMs: 0 }, leftMs: 0 };
    const range = use === "front" ? clipRangeOf(t, x.from, x.to) : cutRangeOf(t, x.from, x.to);
    const cut = coverage(d.cuts, spanOf(t, x.from, x.to)) >= GONE;
    return { ...x, state: cut ? "cut" : use === "front" && inFront(d, range) ? "front" : "open", range, leftMs: cut ? 0 : (range.endMs - range.startMs) * (1 - coverage(d.cuts, range)) };
  });
}

/** 把這幾段剪掉之後，成品多長。 */
export const outAfter = (mediaId: string, rows: readonly PickRow[], d: Derived): number => {
  const ranges = rows.filter((r) => r.state === "open").map((r) => r.range);
  return ranges.length ? outAfterCut(mediaId, ranges) : d.outMs;
};
