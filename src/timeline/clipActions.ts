// 最後更新：2026-12-26 03:20（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：時間軸改成片段：新增座標換算、波形、繪製與片段動作
// 時間軸上對「片段」做的事：剪掉、修剪邊緣、剪到上一刀 / 下一刀、跳到接點。
// 直接操作 store，滑鼠、快捷鍵、右鍵選單共用。片段的座標算法在 axis.ts。
import { MIN_CUT_MS, type CutRange } from "../analysis/cuts";
import { isActiveState, type Candidate } from "../analysis/types";
import { edlFor } from "../pipeline/rules";
import { jumpTo } from "../preview/playerRef";
import { useDecisions } from "../store/decisions";
import { usePlayback } from "../store/playback";
import { useProject } from "../store/project";
import { useTimeline } from "../store/timeline";
import { useTranscript } from "../store/transcript";
import { clampEdge, clipAt, clipRanges, gapBeside, makeAxis, nextEdit, pickClips, toOut, toSrc, type Axis, type Edge } from "./axis";
import { cutRanges, toCut } from "./selectionActions";

/** 播放線離片段邊緣不到這麼近，就當作已經在邊上了。 */
const AT_EDGE_MS = 20;

/** 目前剪輯的座標。畫面還沒重畫之前 store 裡的是舊的，會改東西的動作一律用這個。 */
export function liveAxis(mediaId: string): Axis {
  const media = useProject.getState().media.find((m) => m.id === mediaId);
  return makeAxis(edlFor(mediaId), media?.probe?.duration_ms ?? useTranscript.getState().byMedia[mediaId]?.durationMs ?? 0);
}

function active(): { mediaId: string; axis: Axis } | null {
  const mediaId = useProject.getState().activeMediaId;
  return mediaId ? { mediaId, axis: liveAxis(mediaId) } : null;
}

/** 造成這段空缺的剪除（手動的與規則剪的都算）。 */
export function cutsInGap(mediaId: string, gap: CutRange): Candidate[] {
  const d = useDecisions.getState();
  return (d.candidates[mediaId] ?? []).filter((c) => isActiveState(d.decisions[mediaId]?.[c.id]?.state) && c.startMs < gap.endMs && c.endMs > gap.startMs);
}

/**
 * 剪掉第 from 到第 to 個片段要剪的範圍。
 *
 * 頭尾貼到隔壁那一刀的邊上：剪字的時候會在字的外面多留幾十毫秒，
 * 照片段的邊緣剪就會跟那一刀中間隔著一條縫，變成兩刀。
 */
function wholeRange(mediaId: string, axis: Axis, from: number, to: number): CutRange {
  const before = cutsInGap(mediaId, gapBeside(axis, { clip: from, side: "head" })).map((c) => c.endMs);
  const after = cutsInGap(mediaId, gapBeside(axis, { clip: to, side: "tail" })).map((c) => c.startMs);
  return {
    startMs: Math.min(axis.keeps[from].srcStartMs, ...(before.length ? [Math.max(...before)] : [])),
    endMs: Math.max(axis.keeps[to].srcEndMs, ...(after.length ? [Math.min(...after)] : [])),
  };
}

/** 連在一起的編號併成一串一串。 */
function runs(idx: readonly number[]): [number, number][] {
  const out: [number, number][] = [];
  for (const i of idx) {
    const last = out[out.length - 1];
    if (last && i === last[1] + 1) last[1] = i;
    else out.push([i, i]);
  }
  return out;
}

const wholeRanges = (mediaId: string, axis: Axis, idx: readonly number[]) => runs(idx).map(([a, b]) => wholeRange(mediaId, axis, a, b));

/** 剪掉選取的片段，後面的自動接上（一筆 undo）。 */
export function cutClips(): boolean {
  const c = active();
  if (!c) return false;
  const idx = pickClips(c.axis, useTimeline.getState().clips);
  useTimeline.getState().setClips([]);
  return idx.length > 0 && cutRanges(c.mediaId, wholeRanges(c.mediaId, c.axis, idx));
}

/** 只留下選取的片段。回傳剪掉幾個片段。 */
export function keepOnlyClips(): number {
  const c = active();
  if (!c) return 0;
  const keep = new Set(pickClips(c.axis, useTimeline.getState().clips));
  const rest = c.axis.keeps.map((_, i) => i).filter((i) => !keep.has(i));
  if (!keep.size || !rest.length) return 0;
  cutRanges(c.mediaId, wholeRanges(c.mediaId, c.axis, rest), "只保留選取");
  useTimeline.getState().setClips([]);
  return rest.length;
}

/** 選取來源時間 ms 所在的片段。 */
export function selectClipAt(ms: number): boolean {
  const c = active();
  const i = c ? clipAt(c.axis, toOut(c.axis, ms)) : -1;
  if (!c || i < 0) return false;
  useTimeline.getState().setClips(clipRanges(c.axis, [i]));
  return true;
}

export function selectAllClips(): void {
  const c = active();
  if (c) useTimeline.getState().setClips(clipRanges(c.axis, c.axis.keeps.map((_, i) => i)));
}

/**
 * 把片段的一邊拉到來源時間 ms：往內是多剪一點，往外是把剪掉的放回來。
 * 另一側那一刀的位置不動；接順過的接點拉過之後就照人拉的位置。
 */
export function trimEdge(axis: Axis, e: Edge, ms: number): boolean {
  const mediaId = useProject.getState().activeMediaId;
  const k = axis.keeps[e.clip];
  if (!mediaId || !k || axis.rearranged) return false;
  const at = Math.round(clampEdge(axis, e, ms));
  if (Math.abs(at - (e.side === "head" ? k.srcStartMs : k.srcEndMs)) < 1) return false;
  const gap = gapBeside(axis, e);
  const old = cutsInGap(mediaId, gap);
  // 另一側照原本那一刀記的邊界（剪字時會比空缺窄一點，外面多留的幾十毫秒由 EDL 自己加）
  const cut =
    e.side === "head"
      ? { startMs: old.length ? Math.min(...old.map((c) => c.startMs)) : gap.startMs, endMs: at }
      : { startMs: at, endMs: old.length ? Math.max(...old.map((c) => c.endMs)) : gap.endMs };
  const transcript = useTranscript.getState().byMedia[mediaId] ?? null;
  useDecisions.getState().editCuts(mediaId, old.map((c) => c.id), cut.endMs - cut.startMs >= MIN_CUT_MS ? [toCut(transcript, cut)] : [], "修剪");
  return true;
}

/** 剪掉播放線到這一段開頭（before）或結尾（after）之間的內容，後面自動接上。沒有東西可剪回 false。 */
export function cutToEditPoint(side: "before" | "after"): boolean {
  const c = active();
  if (!c) return false;
  const out = toOut(c.axis, usePlayback.getState().currentMs);
  const i = clipAt(c.axis, out);
  if (i < 0) return false;
  const at = toSrc(c.axis, out);
  const k = c.axis.keeps[i];
  if ((side === "before" ? at - k.srcStartMs : k.srcEndMs - at) < AT_EDGE_MS) return false;
  const whole = wholeRange(c.mediaId, c.axis, i, i);
  return cutRanges(c.mediaId, [side === "before" ? { startMs: whole.startMs, endMs: at } : { startMs: at, endMs: whole.endMs }]);
}

/** 往前 / 往後跳到最近的接點；沒有就到頭 / 尾。 */
export function stepEditPoint(dir: 1 | -1): void {
  const c = active();
  if (c) jumpTo(toSrc(c.axis, nextEdit(c.axis, toOut(c.axis, usePlayback.getState().currentMs), dir)));
}
