// 最後更新：2026-12-30 04:19（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：取過名字的一段可以有自己的顏色，也查得到是從哪裡複製來的
// 章節記的是錄音的來源時間，複製到開頭的精華跟正片是同一段來源，分不開；所以名字直接記在片段上。
import type { CutRange } from "../analysis/cuts";
import { COLORS } from "./colors";
import type { Derived } from "./derive";
import { endOf, type Timeline } from "./model";
import { ORDER, type Run } from "./sections";

/** 取過名字的一段：主軌上前後相連、名字一樣的幾個片段。 */
export interface NamedPart extends CutRange {
  name: string;
  /** 自己的顏色；沒有就照章節的。 */
  color?: number;
  ids: string[];
}

export function namedParts(tl: Timeline): NamedPart[] {
  const out: NamedPart[] = [];
  let open: NamedPart | null = null;
  for (const c of tl.tracks[0]?.clips ?? []) {
    if (open && c.name === open.name && c.startMs <= open.endMs + 1) {
      open.ids.push(c.id);
      open.endMs = Math.max(open.endMs, endOf(c));
      continue;
    }
    open = c.name ? { name: c.name, ...(c.color !== undefined ? { color: c.color } : {}), ids: [c.id], startMs: c.startMs, endMs: endOf(c) } : null;
    if (open) out.push(open);
  }
  return out;
}

/** 另外取過名字的地方不算章節的：那裡顯示它自己的名字。 */
export function withoutParts(runs: readonly Run[], parts: readonly CutRange[]): Run[] {
  return parts.reduce<Run[]>(
    (list, p) =>
      list.flatMap((r) =>
        r.endMs <= p.startMs || r.startMs >= p.endMs
          ? [r]
          : [
              { ...r, endMs: p.startMs },
              { ...r, startMs: p.endMs },
            ].filter((x) => x.endMs > x.startMs),
      ),
    [...runs],
  );
}

/** 自動挑的顏色：從章節最晚才會用到的挑起，用得最少的那一個。先放精華、之後才分章節也不會撞色。 */
const PART_ORDER = [14, 11, 10, ...[...ORDER].reverse()];

export function partColor(sections: readonly { color: number }[], not?: number): number {
  const used = COLORS.map((_, i) => sections.filter((s) => s.color === i).length);
  return PART_ORDER.filter((i) => i !== not).reduce((a, b) => (used[b] < used[a] ? b : a));
}

/** 複製出來的一段，原本在哪裡。 */
export interface Origin {
  /** 原本那裡是哪一章；沒分章節是空的。 */
  title: string;
  /** 原本那一段現在在成品的哪裡；正片裡剪掉了是 null。 */
  atMs: number | null;
}

/** 同一章裡，前後隔不到這麼久的算同一段（中間剪掉的贅字）。 */
const SAME_MS = 60_000;

/** 這一份是從哪幾段複製來的，照它自己的順序。只是搬過來、不是複製的，沒有「原本」。 */
export function originsOf(d: Derived, part: Pick<NamedPart, "ids">, chapters: readonly (CutRange & { title: string })[]): Origin[] {
  const out: Origin[] = [];
  const over = (a: CutRange, b: CutRange) => Math.min(a.endMs, b.endMs) - Math.max(a.startMs, b.startMs);
  let last: { chapter: unknown; endMs: number } | null = null;
  for (const c of d.tl.tracks[0]?.clips ?? []) {
    if (!part.ids.includes(c.id) || !d.copies.has(c.id)) continue;
    const src = { startMs: c.inMs, endMs: c.outMs };
    const chapter = chapters.reduce<(typeof chapters)[number] | null>((a, b) => (over(b, src) > Math.max(0, a ? over(a, src) : 0) ? b : a), null);
    const more = last && last.chapter === chapter && src.startMs >= last.endMs - 1 && src.startMs - last.endMs <= SAME_MS;
    last = { chapter, endMs: src.endMs };
    const home = d.bySrc.find(({ k }) => k.srcStartMs < src.endMs && k.srcEndMs > src.startMs)?.k;
    const atMs = home ? home.outStartMs + Math.max(0, src.startMs - home.srcStartMs) : null;
    if (!more) out.push({ title: chapter?.title ?? "", atMs });
    else if (out[out.length - 1].atMs === null) out[out.length - 1].atMs = atMs;
  }
  return out;
}
