// 最後更新：2026-12-31 05:10（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：把主軌的一段搬到另一個地方（手動的「搬到…」和 AI 的搬移走同一份）
import type { CutRange } from "../analysis/cuts";
import { endOf, type Timeline } from "./model";
import { moveOnMain, splitAt } from "./ops";

/** 主軌上在這幾段裡的片段，先在頭尾切開。回切好的時間軸，和每一段裡的片段 id（依時間）。 */
export function carveOut(tl: Timeline, runs: readonly CutRange[]): { tl: Timeline; ids: string[][] } {
  const inside = (x: Timeline, r: CutRange) => x.tracks[0].clips.filter((c) => endOf(c) > r.startMs && c.startMs < r.endMs);
  let next = tl;
  for (const r of runs) for (const ms of [r.startMs, r.endMs]) next = splitAt(next, ms, inside(next, r).map((c) => c.id));
  // 離邊緣太近的切不動，所以認片段時放寬一點
  return { tl: next, ids: runs.map((r) => inside(next, r).filter((c) => c.startMs >= r.startMs - 40 && endOf(c) <= r.endMs + 40).map((c) => c.id)) };
}

/** 要插進東西的地方落在片段中間就先切開；離邊緣太近切不開的，放到那個邊。 */
export function openAt(tl: Timeline, atMs: number): { tl: Timeline; at: number } {
  const under = tl.tracks[0].clips.find((c) => c.startMs < atMs && endOf(c) > atMs);
  if (!under) return { tl, at: atMs };
  const open = splitAt(tl, atMs, [under.id]);
  return { tl: open, at: open !== tl ? atMs : atMs - under.startMs < endOf(under) - atMs ? under.startMs : endOf(under) };
}

/** 把成品的 run 這一段搬到 atMs。 */
export function moveRun(tl: Timeline, run: CutRange, atMs: number): Timeline {
  const cut = carveOut(tl, [run]);
  const { tl: open, at } = openAt(cut.tl, atMs);
  const next = moveOnMain(open, cut.ids[0], at);
  return next === open ? tl : next;
}
