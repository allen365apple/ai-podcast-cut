// 最後更新：2026-12-26 03:20（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：時間軸改成片段：新增座標換算、波形、繪製與片段動作
// 時間軸的座標：畫面上是剪完之後的時間，一個保留段就是一個片段。
// 剪輯紀錄存的一律是來源時間，要換算都走這裡。純函式，不碰 store。
import type { CutRange } from "../analysis/cuts";
import type { Edl, KeepSegment } from "../analysis/edl/build";
import { isRearrangedKeeps, mapSrcToOut, type SnapDirection } from "../analysis/edl/map";

export interface Axis {
  /** 片段，依畫面順序。 */
  keeps: KeepSegment[];
  /** 剪完的總長。 */
  durMs: number;
  /** 原始錄音的長度。 */
  srcMs: number;
  /** 有貼上 / 搬移：同一段來源可能出現兩次，這時不能修剪。 */
  rearranged: boolean;
}

export const EMPTY_AXIS: Axis = { keeps: [], durMs: 0, srcMs: 0, rearranged: false };

/** 沒有剪輯資料（還沒探測）時整個檔案當成一個片段。 */
export function makeAxis(edl: Edl | null, srcMs: number): Axis {
  if (edl) return { keeps: edl.keeps, durMs: edl.stats.outMs, srcMs, rearranged: isRearrangedKeeps(edl.keeps) };
  if (srcMs <= 0) return EMPTY_AXIS;
  return { keeps: [{ id: 0, srcStartMs: 0, srcEndMs: srcMs, outStartMs: 0, outEndMs: srcMs, gainDb: 0 }], durMs: srcMs, srcMs, rearranged: false };
}

/** 最後一個 key <= v 的位置；都比 v 大就回 -1。 */
function lastAtOrBefore(keeps: readonly KeepSegment[], key: "srcStartMs" | "outStartMs", v: number): number {
  let lo = 0;
  let hi = keeps.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (keeps[mid][key] <= v) lo = mid + 1;
    else hi = mid - 1;
  }
  return hi;
}

/** 來源時間 → 畫面時間。落在剪掉的地方：next 靠到後一段開頭，prev 靠到前一段結尾。 */
export function toOut(a: Axis, srcMs: number, snap: SnapDirection = "next"): number {
  const { keeps } = a;
  if (!keeps.length) return 0;
  if (a.rearranged) return mapSrcToOut(keeps, srcMs, snap);
  const i = lastAtOrBefore(keeps, "srcStartMs", srcMs);
  if (i < 0) return keeps[0].outStartMs;
  const k = keeps[i];
  if (snap === "prev" && srcMs === k.srcStartMs && i > 0) return keeps[i - 1].outEndMs;
  if (srcMs <= k.srcEndMs) return Math.min(k.outEndMs, k.outStartMs + (srcMs - k.srcStartMs));
  return snap === "next" && i + 1 < keeps.length ? keeps[i + 1].outStartMs : k.outEndMs;
}

/** 畫面時間 → 來源時間。正好在兩段之間時算後一段的開頭；在留白裡也是。 */
export function toSrc(a: Axis, outMs: number): number {
  const { keeps } = a;
  if (!keeps.length) return 0;
  const i = lastAtOrBefore(keeps, "outStartMs", outMs);
  if (i < 0) return keeps[0].srcStartMs;
  const k = keeps[i];
  if (outMs <= k.outEndMs || i + 1 >= keeps.length) return Math.min(k.srcEndMs, k.srcStartMs + (outMs - k.outStartMs));
  return keeps[i + 1].srcStartMs;
}

/** 畫面時間落在第幾個片段；留白或結尾之後回 -1。 */
export function clipAt(a: Axis, outMs: number): number {
  const i = lastAtOrBefore(a.keeps, "outStartMs", outMs);
  return i >= 0 && outMs <= a.keeps[i].outEndMs ? i : -1;
}

/** 碰得到 [fromMs, toMs]（畫面時間）的片段：[第一個, 最後一個 + 1)。 */
export function clipsBetween(a: Axis, fromMs: number, toMs: number): [number, number] {
  let from = Math.max(0, lastAtOrBefore(a.keeps, "outStartMs", fromMs));
  // 交叉淡化時前後段會重疊一點點，前一段可能也還看得到
  if (from > 0 && a.keeps[from - 1].outEndMs > fromMs) from -= 1;
  else if (a.keeps[from] && a.keeps[from].outEndMs <= fromMs) from += 1;
  return [from, Math.max(from, lastAtOrBefore(a.keeps, "outStartMs", toMs) + 1)];
}

/** 這段來源時間是不是整段都剪掉了。 */
export function isCutAt(a: Axis, srcMs: number): boolean {
  return !a.keeps.some((k) => k.srcStartMs <= srcMs && srcMs <= k.srcEndMs);
}

// ---- 選取片段 ----
//
// 片段的編號每剪一刀就整個重排，所以選取記的是來源範圍，要用的時候再對回現在的片段。

/** 選取對到哪幾個片段：蓋住一半以上才算（修剪過、切過都還認得）。 */
export function pickClips(a: Axis, ranges: readonly CutRange[]): number[] {
  if (!ranges.length) return [];
  const out: number[] = [];
  a.keeps.forEach((k, i) => {
    let cover = 0;
    for (const r of ranges) cover += Math.max(0, Math.min(r.endMs, k.srcEndMs) - Math.max(r.startMs, k.srcStartMs));
    if (cover * 2 > k.srcEndMs - k.srcStartMs) out.push(i);
  });
  return out;
}

/** 片段編號 → 來源範圍。相鄰的併成一段。 */
export function clipRanges(a: Axis, idx: readonly number[]): CutRange[] {
  const out: CutRange[] = [];
  let prev = -2;
  for (const i of [...idx].sort((x, y) => x - y)) {
    const k = a.keeps[i];
    if (!k || i === prev) continue;
    const last = out[out.length - 1];
    if (last && i === prev + 1 && !a.rearranged) last.endMs = k.srcEndMs;
    else out.push({ startMs: k.srcStartMs, endMs: k.srcEndMs });
    prev = i;
  }
  return out;
}

/** 選取的片段是連在一起的就回整段範圍；中間有跳過的回 null。 */
export function solidRange(a: Axis, idx: readonly number[]): CutRange | null {
  if (!idx.length || idx[idx.length - 1] - idx[0] !== idx.length - 1) return null;
  const r = clipRanges(a, idx);
  return r.length === 1 ? r[0] : null;
}

// ---- 修剪 ----

export interface Edge {
  /** 第幾個片段。 */
  clip: number;
  side: "head" | "tail";
}

/** 片段修到最短剩這麼長。 */
export const MIN_CLIP_MS = 100;
/** 離邊緣這麼近就是要修剪。 */
export const EDGE_PX = 7;
/** 比這個窄的片段不給修剪，不然整塊都是把手，點不到。 */
export const MIN_TRIM_PX = 26;

/** 滑鼠底下是哪個片段的哪一邊；不在邊緣回 null。 */
export function edgeAt(a: Axis, outMs: number, pxPerMs: number): Edge | null {
  if (a.rearranged || !a.keeps.length) return null;
  const last = a.keeps.length - 1;
  let i = clipAt(a, outMs);
  // 最後一段的右邊是空的，從外側靠近也算
  if (i < 0 && outMs > a.keeps[last].outEndMs) i = last;
  if (i < 0) return null;
  const k = a.keeps[i];
  if ((k.outEndMs - k.outStartMs) * pxPerMs < MIN_TRIM_PX) return null;
  if (Math.abs(outMs - k.outStartMs) * pxPerMs <= EDGE_PX) return { clip: i, side: "head" };
  if (Math.abs(outMs - k.outEndMs) * pxPerMs <= EDGE_PX) return { clip: i, side: "tail" };
  return null;
}

/** 這一邊外面被剪掉的範圍（來源時間）；刀片切開的地方長度是 0。 */
export function gapBeside(a: Axis, e: Edge): CutRange {
  const k = a.keeps[e.clip];
  return e.side === "head"
    ? { startMs: a.keeps[e.clip - 1]?.srcEndMs ?? 0, endMs: k.srcStartMs }
    : { startMs: k.srcEndMs, endMs: a.keeps[e.clip + 1]?.srcStartMs ?? Math.max(a.srcMs, k.srcEndMs) };
}

/** 這一邊可以拉到哪裡（來源時間）：往外到剪掉的都放回來為止，往內留 MIN_CLIP_MS。 */
export function clampEdge(a: Axis, e: Edge, srcMs: number): number {
  const k = a.keeps[e.clip];
  const gap = gapBeside(a, e);
  const [lo, hi] = e.side === "head" ? [gap.startMs, Math.max(k.srcStartMs, k.srcEndMs - MIN_CLIP_MS)] : [Math.min(k.srcEndMs, k.srcStartMs + MIN_CLIP_MS), gap.endMs];
  return Math.min(hi, Math.max(lo, srcMs));
}

/** 邊緣拉到 srcMs 時整條時間軸的樣子：這一段變長變短，後面的跟著移。 */
export function withEdgeAt(a: Axis, e: Edge, srcMs: number): Axis {
  const k = a.keeps[e.clip];
  const delta = e.side === "head" ? k.srcStartMs - srcMs : srcMs - k.srcEndMs;
  const keeps = a.keeps.map((x, i) => {
    if (i < e.clip) return x;
    if (i > e.clip) return { ...x, outStartMs: x.outStartMs + delta, outEndMs: x.outEndMs + delta };
    return { ...x, ...(e.side === "head" ? { srcStartMs: srcMs } : { srcEndMs: srcMs }), outEndMs: x.outEndMs + delta };
  });
  return { ...a, keeps, durMs: a.durMs + delta };
}

/** 離得夠近就貼到片段邊緣（時間尺找位置用）。 */
export function snapToClip(a: Axis, outMs: number, tolMs: number): number {
  const i = lastAtOrBefore(a.keeps, "outStartMs", outMs);
  let best = outMs;
  let d = tolMs;
  for (const p of [a.keeps[i]?.outStartMs, a.keeps[i]?.outEndMs, a.keeps[i + 1]?.outStartMs]) {
    if (p !== undefined && Math.abs(p - outMs) <= d) {
      d = Math.abs(p - outMs);
      best = p;
    }
  }
  return best;
}

/** 往前 / 往後最近的一個接點（畫面時間）；沒有就到頭 / 尾。 */
export function nextEdit(a: Axis, outMs: number, dir: 1 | -1): number {
  if (dir > 0) return a.keeps.find((k) => k.outStartMs > outMs + 5)?.outStartMs ?? a.durMs;
  for (let i = a.keeps.length - 1; i >= 0; i--) if (a.keeps[i].outStartMs < outMs - 5) return a.keeps[i].outStartMs;
  return 0;
}
