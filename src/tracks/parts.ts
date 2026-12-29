// 最後更新：2026-12-29 19:30（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：時間軸上的一段可以自己取名（例如「開頭精華」），跟正片的章節分開
// 章節記的是錄音的來源時間，複製到開頭的精華跟正片是同一段來源，分不開；所以名字直接記在片段上。
import type { CutRange } from "../analysis/cuts";
import { endOf, type Timeline } from "./model";
import type { Run } from "./sections";

/** 取過名字的一段：主軌上前後相連、名字一樣的幾個片段。 */
export interface NamedPart extends CutRange {
  name: string;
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
    open = c.name ? { name: c.name, ids: [c.id], startMs: c.startMs, endMs: endOf(c) } : null;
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
