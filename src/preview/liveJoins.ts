// 最後更新：2026-12-26 02:30（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：播放的接點跟輸出看同一份
// 剪輯清單 → 播放時要跳過的範圍，以及每個接點淡多長。
import type { Edl } from "../analysis/edl/build";
import { MIN_HALF_MS, type LiveJoin } from "./joinCover";

/**
 * 跟輸出看同一份：剪掉的範圍就是保留段之間的空隙，淡化長度就是接點上寫的那個。
 *
 * 用保留段推、不用剪除清單：兩刀之間剩不到 80 ms 又沒有字的碎片，輸出時會一起拿掉，
 * 只看剪除清單的話播放會多播那一小片。段落重排過（貼上 / 搬移）才退回剪除清單。
 */
export function liveJoins(edl: Edl, durationMs: number): LiveJoin[] {
  if (edl.rearranged) return edl.removals.map((r) => ({ startMs: r.startMs, endMs: r.endMs, halfMs: MIN_HALF_MS }));
  const out: LiveJoin[] = [];
  const add = (startMs: number, endMs: number, halfMs: number) => {
    if (endMs - startMs > 1) out.push({ startMs, endMs, halfMs: Math.min(halfMs, (endMs - startMs) / 2) });
  };
  let cursor = 0;
  const joinAfter = new Map(edl.joins.map((j) => [j.afterKeepId, j]));
  edl.keeps.forEach((k, i) => {
    const prev = edl.keeps[i - 1];
    add(cursor, k.srcStartMs, (prev && joinAfter.get(prev.id)?.handleMs) || MIN_HALF_MS);
    cursor = k.srcEndMs;
  });
  add(cursor, durationMs, MIN_HALF_MS);
  return out;
}
