// 最後更新：2026-12-31 05:05（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：找得到一個時間落在哪一段（逐字稿照成品順序排要用）
// 由時間軸算出來的唯讀資料：主錄音留下哪些段、剪掉哪些、來源時間與成品時間怎麼對照。
// 逐字稿、章節、字幕、輸出都看這一份，沒有第二份要同步。
import { cutWordIds, type Cut, type CutRange } from "../analysis/cuts";
import type { Word } from "../analysis/types";
import { copiesOf } from "./copies";
import { holesOf } from "./ops";
import { durationOf, endOf, lastStartingBy, type Timeline } from "./model";

/** 主錄音的一段，依成品順序編號。 */
export interface Keep {
  id: number;
  clipId: string;
  srcStartMs: number;
  srcEndMs: number;
  outStartMs: number;
  outEndMs: number;
}

export interface Derived {
  tl: Timeline;
  mediaId: string;
  /** 聽得到的段落，依成品順序。 */
  keeps: Keep[];
  /** 正片裡剪掉的。只有精華還留著的也算。 */
  cuts: Cut[];
  /** 哪些片段是複製出來的一份（精華）。 */
  copies: ReadonlySet<string>;
  /** 成品長度、來源長度、留下的長度。 */
  outMs: number;
  srcMs: number;
  keptMs: number;
  /** 依來源時間排，不含複製出來的；reach 是到這一筆為止最晚結束到哪，往回找時知道何時可以停。 */
  bySrc: { k: Keep; main: boolean; body: number }[];
  reach: number[];
}

/**
 * 只看成品的其中一段：從哪到哪、留下的段落（時間從這一段的開頭算起）。沒給範圍就是整集。
 * 輸出的聲音、字幕檔、上架台都走這裡，三邊的時間才會一樣。
 */
export function span(d: Pick<Derived, "keeps" | "outMs">, range?: CutRange | null): { from: number; to: number; keeps: Keep[] } {
  const from = Math.max(0, Math.round(range?.startMs ?? 0));
  const to = Math.min(d.outMs, Math.round(range?.endMs ?? d.outMs));
  if (!range) return { from, to, keeps: d.keeps };
  const keeps = d.keeps.flatMap((k) => {
    const a = Math.max(k.outStartMs, from);
    const b = Math.min(k.outEndMs, to);
    return b > a ? [{ ...k, srcStartMs: k.srcStartMs + a - k.outStartMs, srcEndMs: k.srcStartMs + b - k.outStartMs, outStartMs: a - from, outEndMs: b - from }] : [];
  });
  return { from, to, keeps };
}

/**
 * 同一段來源有好幾份時（精華複製到最前面、搬了一份到別處），哪一份是正片：照順序一路接下去的那一串最長的。
 * 回每一段所在的那一串有多長。
 */
export function bodyOf(keeps: readonly Keep[]): Map<Keep, number> {
  const res = new Map<Keep, number>();
  let run: Keep[] = [];
  const close = () => {
    const ms = run.reduce((s, k) => s + k.srcEndMs - k.srcStartMs, 0);
    for (const k of run) res.set(k, ms);
    run = [];
  };
  for (const k of [...keeps].sort((a, b) => a.outStartMs - b.outStartMs)) {
    // 交叉淡化會借一點聲音，前後兩段的來源可能疊到一點點，所以比開頭
    if (run.length && k.srcStartMs < run[run.length - 1].srcStartMs) close();
    run.push(k);
  }
  close();
  return res;
}

/** 主軌整條靜音只是不出聲：字、章節、長度都還在原位，所以照算。別條軌靜音的不算（同一份錄音另外疊的一份，關掉就是不要）。 */
export function derive(tl: Timeline, mediaId: string, srcMs: number, words: readonly Word[] = []): Derived {
  const all = tl.tracks.flatMap((t, row) => (t.muted && row ? [] : t.clips.filter((c) => c.mediaId === mediaId && !c.muted).map((c) => ({ c, main: row === 0 }))));
  all.sort((a, b) => a.c.startMs - b.c.startMs || Number(b.main) - Number(a.main));
  const list = all.map(({ c, main }, id) => ({ main, k: { id, clipId: c.id, srcStartMs: c.inMs, srcEndMs: c.outMs, outStartMs: c.startMs, outEndMs: endOf(c) } }));
  const body = bodyOf(list.filter((x) => x.main).map((x) => x.k));
  const copies = copiesOf(tl, mediaId);
  const bySrc = list.filter((x) => !copies.has(x.k.clipId)).map((x) => ({ ...x, body: body.get(x.k) ?? 0 })).sort((a, b) => a.k.srcStartMs - b.k.srcStartMs || Number(a.main) - Number(b.main));
  let far = 0;
  const reach = bySrc.map(({ k }) => (far = Math.max(far, k.srcEndMs)));
  const joins = new Map(tl.tracks[0].clips.flatMap((c) => (c.join && c.mediaId === mediaId ? [[c.inMs, c.join] as const] : [])));
  const cuts = holesOf(tl, mediaId, srcMs).map((r): Cut => {
    const join = joins.get(r.endMs);
    return { id: `cut:${r.startMs}`, ...r, wordIds: cutWordIds(words, r), ...(join ? { join } : {}) };
  });
  return { tl, mediaId, keeps: list.map((x) => x.k), cuts, copies, outMs: durationOf(tl), srcMs: Math.round(srcMs), keptMs: list.reduce((s, { k }) => s + k.srcEndMs - k.srcStartMs, 0), bySrc, reach };
}

/** 依來源時間排的那一串裡，開頭不晚於 srcMs 的最後一段是第幾個。 */
function lastBy({ bySrc }: Derived, srcMs: number): number {
  let lo = 0;
  let hi = bySrc.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (bySrc[mid].k.srcStartMs <= srcMs) lo = mid + 1;
    else hi = mid - 1;
  }
  return hi;
}

/** 這個來源時間聽得到的是哪一段（同一段內容有好幾份時是正片那一份）；剪掉了回 null。 */
export function hitOf(d: Derived, srcMs: number, snap: "next" | "prev" = "next", hi = lastBy(d, srcMs)): Keep | null {
  const { bySrc, reach } = d;
  let hit: Derived["bySrc"][number] | null = null;
  for (let i = hi; i >= 0 && reach[i] >= srcMs; i--) {
    const x = bySrc[i];
    const inside = snap === "next" ? srcMs < x.k.srcEndMs : srcMs > x.k.srcStartMs && srcMs <= x.k.srcEndMs;
    if (inside && (!hit || (x.main && !hit.main) || (x.main === hit.main && (x.body > hit.body || (x.body === hit.body && x.k.outStartMs < hit.k.outStartMs))))) hit = x;
  }
  return hit?.k ?? null;
}

/** 來源時間 → 成品時間。被剪掉的：next = 後面最近留下的開頭，prev = 前面最近留下的結尾。 */
export function toOut(d: Derived, srcMs: number, snap: "next" | "prev" = "next"): number {
  const { bySrc } = d;
  const hi = lastBy(d, srcMs);
  const hit = hitOf(d, srcMs, snap, hi);
  if (hit) return hit.outStartMs + srcMs - hit.srcStartMs;
  let before: Keep | null = null;
  if (snap === "next" && bySrc[hi + 1]) return bySrc[hi + 1].k.outStartMs;
  for (let i = hi; i >= 0; i--) if (bySrc[i].k.srcEndMs <= srcMs && (!before || bySrc[i].k.srcEndMs > before.srcEndMs)) before = bySrc[i].k;
  if (before) return before.outEndMs;
  return bySrc[0]?.k.outStartMs ?? 0;
}

/** 比這短的碎片（搬動、剪接留下的邊角）不拿來代表整段在哪裡。 */
const SCRAP_MS = 500;

/**
 * 來源的一段在成品的哪幾段，依成品順序，接得起來的併成一段；不含複製出來的。
 * 換算一段要用這個：頭尾各自換算（toOut），中間有片段搬走時會得到長度 0 或顛倒的範圍。
 */
export function outRuns(d: Derived, src: CutRange): CutRange[] {
  const res: CutRange[] = [];
  for (const k of d.keeps) {
    if (d.copies.has(k.clipId)) continue;
    const [a, b] = [Math.max(k.srcStartMs, src.startMs), Math.min(k.srcEndMs, src.endMs)];
    if (b <= a) continue;
    const r = { startMs: k.outStartMs + a - k.srcStartMs, endMs: k.outStartMs + b - k.srcStartMs };
    const last = res[res.length - 1];
    if (last && r.startMs <= last.endMs + 1) last.endMs = Math.max(last.endMs, r.endMs);
    else res.push(r);
  }
  return res;
}

/** 一段（一章、一句）在成品的哪裡開始。全部剪掉了就是後面最近留下的地方。 */
export function outStart(d: Derived, src: CutRange): number {
  const runs = outRuns(d, src);
  return (runs.find((r) => r.endMs - r.startMs >= SCRAP_MS) ?? runs[0])?.startMs ?? toOut(d, src.startMs);
}

/**
 * 來源的一段在成品上框起來是哪一塊。被搬成好幾處、中間隔著別的內容時，只框最長的那一處，不要把別人也框進去。
 */
export function outSpan(d: Derived, src: CutRange): CutRange | null {
  const all = outRuns(d, src);
  const runs = all.some((r) => r.endMs - r.startMs >= SCRAP_MS) ? all.filter((r) => r.endMs - r.startMs >= SCRAP_MS) : all;
  if (!runs.length) return null;
  const span = { startMs: runs[0].startMs, endMs: Math.max(...runs.map((r) => r.endMs)) };
  const mine = runs.reduce((s, r) => s + r.endMs - r.startMs, 0);
  // 框裡有別的內容（不是空白）：聽得到的比自己的多
  const heard = d.keeps.reduce((s, k) => s + Math.max(0, Math.min(k.outEndMs, span.endMs) - Math.max(k.outStartMs, span.startMs)), 0);
  return heard <= mine + SCRAP_MS ? span : runs.reduce((a, r) => (r.endMs - r.startMs > a.endMs - a.startMs ? r : a));
}

/** 成品時間 → 主錄音的來源時間。那裡不是主錄音（空白、配樂）就停在前一段的結尾。 */
export function toSrc(d: Derived, outMs: number): number {
  for (const t of d.tl.tracks) {
    const i = lastStartingBy(t.clips, outMs);
    for (let j = i; j >= Math.max(0, i - 1); j--) {
      const c = t.clips[j];
      if (c.mediaId === d.mediaId && outMs < endOf(c)) return c.inMs + outMs - c.startMs;
    }
  }
  let last: Keep | null = null;
  for (const k of d.keeps) if (k.outEndMs <= outMs && (!last || k.outEndMs >= last.outEndMs)) last = k;
  return last ? last.srcEndMs : (d.keeps[0]?.srcStartMs ?? 0);
}

/** 成品的一段對應到主錄音的哪幾段（依成品順序，前後接得起來的併成一段）。bodyOnly：不算複製出來的。 */
export function srcRanges(d: Derived, out: CutRange, bodyOnly = false): CutRange[] {
  const res: CutRange[] = [];
  for (const k of d.keeps) {
    if (bodyOnly && d.copies.has(k.clipId)) continue;
    const a = Math.max(k.outStartMs, out.startMs);
    const b = Math.min(k.outEndMs, out.endMs);
    if (b <= a) continue;
    const r = { startMs: k.srcStartMs + a - k.outStartMs, endMs: k.srcStartMs + b - k.outStartMs };
    const last = res[res.length - 1];
    if (last && last.endMs === r.startMs) last.endMs = r.endMs;
    else res.push(r);
  }
  return res;
}
