// 最後更新：2026-12-28 21:14（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：新增：照 AI 分的章節把主軌切開、每段上不同的顏色
// AI 分好的大段 → 時間軸上的章節：每一段一個顏色，主軌在段落交界切開。
// 這裡只算，不碰任何 store。
import type { OutlinePart } from "../analysis/outline";
import type { Transcript } from "../analysis/types";
import { sectionId, type Timeline } from "./model";
import { splitAt } from "./ops";
import { ORDER, type Section } from "./sections";

/**
 * 每一大段變成一個章節。從 0 蓋到結尾、一段接一段沒有縫；交界放在前後兩句中間的停頓，
 * 所以每一句剛好落在自己那一段裡。名字留空，畫面上用 AI 取的。
 */
export function sectionsOfParts(parts: readonly Pick<OutlinePart, "from" | "to">[], t: Transcript, endMs: number): Section[] {
  const s = t.sentences;
  const mid = (i: number) => (s[i].startMs + s[i].endMs) / 2;
  const list = parts.filter((p) => s[p.from] && s[p.to] && p.to >= p.from);
  const edges = list.map((p, i) => {
    if (!i) return 0;
    const at = Math.round((s[p.from - 1].endMs + s[p.from].startMs) / 2);
    // 兩句疊在一起的時候，還是要讓前一句歸前面、這一句歸後面
    return Math.min(Math.floor(mid(p.from)), Math.max(Math.floor(mid(p.from - 1)) + 1, at));
  });
  const end = Math.round(Math.max(endMs, s[s.length - 1]?.endMs ?? 0));
  const out: Section[] = [];
  list.forEach((_, i) => {
    const startMs = Math.max(edges[i], out[out.length - 1]?.endMs ?? 0);
    const to = i + 1 < list.length ? edges[i + 1] : end;
    if (to > startMs) out.push({ id: sectionId(), startMs, endMs: to, color: ORDER[out.length % ORDER.length], title: "" });
  });
  return out;
}

/**
 * 主軌上的主錄音，在這幾個來源時間切開。聲音不會變：切開的兩半還是連著的。
 * 主軌鎖著就不切；離片段邊緣太近、已經剪掉的地方切不了，跳過。
 */
export function splitMainAt(tl: Timeline, mediaId: string, srcMs: readonly number[]): Timeline {
  if (!tl.tracks[0] || tl.tracks[0].locked) return tl;
  let next = tl;
  for (const ms of srcMs) {
    const tried = new Set<string>();
    for (;;) {
      const c = next.tracks[0].clips.find((x) => x.mediaId === mediaId && x.inMs < ms && ms < x.outMs && !tried.has(x.id));
      if (!c) break;
      tried.add(c.id);
      next = splitAt(next, c.startMs + ms - c.inMs, [c.id]);
    }
  }
  return next;
}
