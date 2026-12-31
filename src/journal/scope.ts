// 最後更新：2026-12-30 16:26（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：只輸出入點到出點時，剪輯經驗只算那一段
// 時間軸後面常放著備用片段，用入出點框住正片輸出。剪輯經驗要對應輸出的那一段：外面的不算剪掉，也不算留下。純函式。
import { cutWordIds, type Cut, type CutRange } from "../analysis/cuts";
import type { Word } from "../analysis/types";
import { derive, type Derived } from "../tracks/derive";
import { endOf, type Clip, type Timeline } from "../tracks/model";
import { minus, union } from "./model";

export interface Scope {
  /** 這一段剪掉的（來源時間）。 */
  cuts: Cut[];
  /** 跟這一段無關的來源範圍：放在外面的片段，和只跟它們相鄰的空隙。整集就是空的。 */
  outside: CutRange[];
  /** 這一段多長。 */
  outMs: number;
}

/** 外面的片段有這麼多在正片裡也有，就是備份或精華的複製，不是暫放。跟 tracks/copies.ts 同一個標準。 */
const COPY = 0.2;

const srcOf = (c: Clip): CutRange => ({ startMs: c.inMs, endMs: c.outMs });
const total = (rs: readonly CutRange[]) => rs.reduce((s, r) => s + r.endMs - r.startMs, 0);

/** 只留成品這一段裡的片段，跨過頭尾的裁掉。 */
function within(tl: Timeline, from: number, to: number): Timeline {
  const trim = (c: Clip): Clip[] => {
    const a = Math.max(c.startMs, from);
    const b = Math.min(endOf(c), to);
    if (b <= a) return [];
    if (a === c.startMs && b === endOf(c)) return [c];
    const cut = { ...c, inMs: c.inMs + a - c.startMs, outMs: c.inMs + b - c.startMs, startMs: a };
    // 頭被裁掉了，前面就不是原本的接點
    if (a > c.startMs) delete cut.join;
    return [cut];
  };
  return { autoJoin: tl.autoJoin, tracks: tl.tracks.map((t) => ({ ...t, clips: t.clips.flatMap(trim) })) };
}

export function scopeOf(d: Derived, words: readonly Word[], range?: CutRange | null): Scope {
  if (!range) return { cuts: d.cuts, outside: [], outMs: d.outMs };
  const from = Math.max(0, range.startMs);
  const to = Math.min(d.outMs, range.endMs);
  const all = [{ startMs: 0, endMs: d.srcMs }];
  const holes = derive(within(d.tl, from, to), d.mediaId, d.srcMs, words).cuts;
  const inside = minus(all, holes);
  const others = [within(d.tl, 0, from), within(d.tl, to, d.outMs)].flatMap((tl) => tl.tracks.flatMap((t) => t.clips.filter((c) => c.mediaId === d.mediaId).map(srcOf)));
  const parked = minus(union(others.filter((r) => total([r]) - total(minus([r], inside)) < total([r]) * COPY)), inside);
  const cuts = holes.flatMap((h) =>
    minus([h], parked)
      // 兩邊都是外面的片段：那一刀不在這一段裡
      .filter((r) => inside.some((k) => k.endMs === r.startMs || k.startMs === r.endMs))
      .map((r): Cut => ({ id: `cut:${r.startMs}`, ...r, wordIds: cutWordIds(words, r), ...(h.join && r.endMs === h.endMs ? { join: h.join } : {}) })),
  );
  return { cuts, outside: minus(all, union([...inside, ...cuts])), outMs: to - from };
}
