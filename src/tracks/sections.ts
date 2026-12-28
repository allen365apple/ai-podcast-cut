// 最後更新：2026-12-28 21:11（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：章節顏色從八個加到十六個，自動選色十六段以內都不重複
// 章節：時間軸上塗成同一個顏色的一段，可以取名字。
//
// 位置記的是主錄音的來源時間，所以剪掉、搬動、放回來之後顏色都還在原本的內容上。
// 清單依時間排、互不重疊。「聽得到多少」由呼叫的人給（heard），已經剪掉的不算。
import type { CutRange } from "../analysis/cuts";
import { COLORS } from "./colors";
import type { Derived } from "./derive";
import { sectionId } from "./model";

export interface Section extends CutRange {
  id: string;
  /** COLORS 的編號。 */
  color: number;
  /** 使用者取的名字，空的就是還沒取。 */
  title: string;
}

export type Heard = (r: CutRange) => number;

/** 剩下聽得到的不到這麼多，就當作沒有。 */
export const SLIVER_MS = 500;

/** 自動選色的順序：前後兩段的顏色差很多，一眼分得開。十六段以內每段都不一樣。 */
export const ORDER = [0, 5, 2, 6, 3, 7, 4, 1, 9, 12, 14, 8, 11, 13, 10, 15];

const overlaps = (a: CutRange, b: CutRange) => a.startMs < b.endMs && b.startMs < a.endMs;
const inside = (s: Section, ms: number) => s.startMs <= ms && ms < s.endMs;

/** 來源的這一段，剪完之後還聽得到多長。 */
export function heardIn(d: Derived, r: CutRange): number {
  let ms = 0;
  for (const k of d.keeps) ms += Math.max(0, Math.min(k.srcEndMs, r.endMs) - Math.max(k.srcStartMs, r.startMs));
  return ms;
}

/** 把 r 這一段的顏色拿掉。被挖成兩半的，後半變成另一個同名的章節。 */
export function erase(list: readonly Section[], r: CutRange, heard: Heard): Section[] {
  return list.flatMap((s) => {
    if (!overlaps(s, r)) return [s];
    const parts = [
      { ...s, endMs: r.startMs },
      { ...s, startMs: r.endMs },
    ].filter((x) => x.endMs > x.startMs && heard(x) >= SLIVER_MS);
    return parts.map((x, i) => (i ? { ...x, id: sectionId() } : x));
  });
}

/**
 * 塗一段。整個章節都塗到 = 換顏色，名字留著；塗到一部分 = 從那裡切開；
 * 緊貼著同顏色的 = 接上去變成同一個章節。中間已經剪掉的地方一起算進來，放回來才不會變成沒有顏色。
 */
export function paint(list: readonly Section[], range: CutRange, color: number, heard: Heard): { list: Section[]; id: string } {
  const r = { startMs: Math.round(range.startMs), endMs: Math.round(range.endMs) };
  // 兩邊只剩一點點的，一起塗掉
  for (const s of list) {
    if (!overlaps(s, r)) continue;
    if (s.startMs < r.startMs && heard({ startMs: s.startMs, endMs: r.startMs }) < SLIVER_MS) r.startMs = s.startMs;
    if (s.endMs > r.endMs && heard({ startMs: r.endMs, endMs: s.endMs }) < SLIVER_MS) r.endMs = s.endMs;
  }
  const whole = list.filter((s) => s.startMs >= r.startMs && s.endMs <= r.endMs).sort((a, b) => Number(!!b.title) - Number(!!a.title) || heard(b) - heard(a))[0];
  const rest = erase(list, r, heard);
  let mine: Section = { id: whole?.id ?? sectionId(), title: whole?.title ?? "", color, ...r };
  let prev = rest.filter((s) => s.endMs <= r.startMs).pop();
  let next = rest.find((s) => s.startMs >= r.endMs);
  if (prev && heard({ startMs: prev.endMs, endMs: mine.startMs }) >= SLIVER_MS) prev = undefined;
  if (next && heard({ startMs: mine.endMs, endMs: next.startMs }) >= SLIVER_MS) next = undefined;
  if (prev) mine.startMs = prev.endMs;
  else if (heard({ startMs: 0, endMs: mine.startMs }) < SLIVER_MS) mine.startMs = 0;
  if (next) mine.endMs = next.startMs;
  const gone = new Set<string>();
  if (!whole) {
    if (prev?.color === color) {
      mine = { ...prev, endMs: mine.endMs };
      gone.add(prev.id);
    }
    if (next?.color === color) {
      mine = { ...mine, title: mine.title || next.title, endMs: next.endMs };
      gone.add(next.id);
    }
  }
  return { list: [...rest.filter((s) => !gone.has(s.id)), mine].sort((a, b) => a.startMs - b.startMs), id: mine.id };
}

/** 塗 r 的時候自動挑的顏色：用得最少的，而且跟前後（和原本的）都不一樣。 */
export function nextColor(list: readonly Section[], r: CutRange): number {
  const near = new Set([...list.filter((s) => overlaps(s, r)), list.filter((s) => s.endMs <= r.startMs).pop(), list.find((s) => s.startMs >= r.endMs)].map((s) => s?.color));
  const used = COLORS.map((_, i) => list.filter((s) => s.color === i).length);
  const free = ORDER.filter((i) => !near.has(i));
  return (free.length ? free : ORDER).reduce((a, b) => (used[b] < used[a] ? b : a));
}

/** 從上一個章節結束的地方到 ms。ms 已經在章節裡就回那個章節。 */
export function upTo(list: readonly Section[], ms: number): { range: CutRange } | { at: Section } {
  const at = list.find((s) => inside(s, ms));
  if (at) return { at };
  const prev = list.filter((s) => s.endMs <= ms).pop();
  return { range: { startMs: prev?.endMs ?? 0, endMs: ms } };
}

/** 移動章節的頭或尾。跟隔壁貼著的就一起移，不會蓋過去。 */
export function moveEdge(list: readonly Section[], id: string, side: "start" | "end", to: number, heard: Heard): Section[] {
  const i = list.findIndex((s) => s.id === id);
  const s = list[i];
  if (!s) return list as Section[];
  const other = list[side === "start" ? i - 1 : i + 1];
  const touching = !!other && heard(side === "start" ? { startMs: other.endMs, endMs: s.startMs } : { startMs: s.endMs, endMs: other.startMs }) < SLIVER_MS;
  const [min, max] =
    side === "start"
      ? [other ? (touching ? other.startMs + SLIVER_MS : other.endMs) : 0, s.endMs - SLIVER_MS]
      : [s.startMs + SLIVER_MS, other ? (touching ? other.endMs - SLIVER_MS : other.startMs) : Infinity];
  const ms = Math.round(Math.max(min, Math.min(max, to)));
  return list.map((x) => {
    if (x === s) return side === "start" ? { ...x, startMs: ms } : { ...x, endMs: ms };
    if (x === other && touching) return side === "start" ? { ...x, endMs: ms } : { ...x, startMs: ms };
    return x;
  });
}

/** 章節在剪完之後的位置。 */
export interface Run extends CutRange {
  id: string;
  color: number;
}

/** 每個章節在成品裡是哪幾段。片段被搬到別的地方，同一個章節就會有好幾段。 */
export function sectionRuns(d: Derived, list: readonly Section[]): Run[] {
  const out: Run[] = [];
  if (!list.length) return out;
  let open = null as Run | null;
  let done = 0;
  for (const k of d.keeps) {
    // 別條軌上疊著的同一份錄音不重複算
    if (k.outEndMs <= done) continue;
    let at = k.srcStartMs;
    for (const s of list) {
      const a = Math.max(s.startMs, k.srcStartMs);
      const b = Math.min(s.endMs, k.srcEndMs);
      if (b <= a) continue;
      if (a > at) open = null;
      const endMs = k.outStartMs + b - k.srcStartMs;
      if (open?.id === s.id) open.endMs = Math.max(open.endMs, endMs);
      else {
        const startMs = Math.max(done, k.outStartMs + a - k.srcStartMs);
        if (endMs > startMs) out.push((open = { id: s.id, color: s.color, startMs, endMs }));
      }
      done = Math.max(done, endMs);
      at = b;
    }
    if (at < k.srcEndMs) open = null;
    done = Math.max(done, k.outEndMs);
  }
  return out;
}
