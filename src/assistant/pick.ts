// 最後更新：2026-12-29 18:00（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：AI 列的「可以剪的段落」清單，每一段現在的狀態與剪完多長
// 清單只記第幾句到第幾句；剪了沒、還有多長都從現在的時間軸算，所以復原、自己動手剪之後清單會跟著變。
import { coverage, type CutRange } from "../analysis/cuts";
import { cutRangeOf, spanOf } from "../analysis/outline";
import type { Transcript } from "../analysis/types";
import { outAfterCut } from "../timeline/actions";
import type { Derived } from "../tracks/derive";
import type { CutItem } from "./record";

/** 剪掉九成以上就當作不在了（跟 AI 工具同一個標準）。 */
export const GONE = 0.9;

export interface PickRow extends CutItem {
  /** open＝還可以剪；cut＝已經不在成品裡；stale＝逐字稿換過，對不上了。 */
  state: "open" | "cut" | "stale";
  range: CutRange;
  /** 現在成品裡還有多長。 */
  leftMs: number;
}

export function pickRows(items: readonly CutItem[], t: Transcript | undefined, d: Derived): PickRow[] {
  return items.map((x) => {
    // 重新辨識過之後同一個編號是別句話：起點對不上就不能剪
    if (!t || !t.sentences[x.to] || t.sentences[x.from]?.startMs !== x.at) return { ...x, state: "stale", range: { startMs: 0, endMs: 0 }, leftMs: 0 };
    const range = cutRangeOf(t, x.from, x.to);
    const cut = coverage(d.cuts, spanOf(t, x.from, x.to)) >= GONE;
    return { ...x, state: cut ? "cut" : "open", range, leftMs: cut ? 0 : (range.endMs - range.startMs) * (1 - coverage(d.cuts, range)) };
  });
}

/** 把這幾段剪掉之後，成品多長。 */
export const outAfter = (mediaId: string, rows: readonly PickRow[], d: Derived): number => {
  const ranges = rows.filter((r) => r.state === "open").map((r) => r.range);
  return ranges.length ? outAfterCut(mediaId, ranges) : d.outMs;
};
