// 最後更新：2026-12-29 19:22（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：接回去的時候，另外取過名字的那一段不併進隔壁
// AI 分好的大段 → 時間軸上的章節：每一段一個顏色，主軌在段落交界切開。
// 這裡只算，不碰任何 store。
import type { OutlinePart } from "../analysis/outline";
import type { Transcript } from "../analysis/types";
import { continuous, sectionId, type Timeline } from "./model";
import { mergeWithNext, splitAt } from "./ops";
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

/** 原本的一段：從第幾句到第幾句，以及它在時間軸上的章節。 */
export interface OldBlock {
  from: number;
  to: number;
  section: Section;
}

/**
 * 照使用者交代重新分過之後的章節。跟 sectionsOfParts 一樣整集蓋滿，但盡量不動沒被改到的：
 * - 新的一段開頭那一句跟原本某一段一樣：沿用那一段的起點（手拉過的位置留著）和顏色；
 * - 頭尾都一樣（整段沒變）：名字也沿用；
 * - 其他（拆出來的後半、新切的地方）才放在兩句中間，拿一個還沒用過的顏色。
 */
export function sectionsOfRevision(parts: readonly Pick<OutlinePart, "from" | "to">[], t: Transcript, endMs: number, old: readonly OldBlock[]): Section[] {
  const s = t.sentences;
  const list = parts.filter((p) => s[p.from] && s[p.to] && p.to >= p.from);
  const fresh = sectionsOfParts(list, t, endMs);
  // 有哪一段沒有長度被丟掉，就對不上了：照全新的算
  if (fresh.length !== list.length) return fresh;
  const same = list.map((p) => old.find((o) => o.from === p.from));
  const taken = new Set(same.flatMap((o) => (o ? [o.section.color] : [])));
  const spare = ORDER.filter((c) => !taken.has(c));
  let n = 0;
  const out: Section[] = [];
  fresh.forEach((sec, i) => {
    const o = same[i];
    // 起點要還夾在前後兩段之間才沿用
    const lo = out[i - 1]?.startMs ?? -1;
    const hi = Math.floor((s[list[i].from].startMs + s[list[i].from].endMs) / 2);
    const startMs = i && o && o.section.startMs > lo && o.section.startMs <= hi ? o.section.startMs : sec.startMs;
    const color = o ? o.section.color : (spare[n++] ?? ORDER[i % ORDER.length]);
    out.push({ ...sec, startMs, color, title: o && o.to === list[i].to ? o.section.title : "" });
  });
  return out.map((sec, i) => ({ ...sec, endMs: out[i + 1]?.startMs ?? sec.endMs }));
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

/**
 * 章節合併之後，原本在交界切的那一刀接回去（來源時間）。只接「切開但聽起來還連著」的；
 * 中間有剪掉東西、音量不一樣、有淡入淡出的不動。主軌鎖著也不動。
 */
export function rejoinMainAt(tl: Timeline, mediaId: string, srcMs: readonly number[]): Timeline {
  if (!tl.tracks[0] || tl.tracks[0].locked) return tl;
  let next = tl;
  for (const ms of srcMs) {
    const clips = next.tracks[0].clips;
    const i = clips.findIndex((c, k) => c.mediaId === mediaId && c.outMs === ms && !!clips[k + 1] && c.name === clips[k + 1].name && continuous(c, clips[k + 1]));
    if (i >= 0) next = mergeWithNext(next, clips[i].id);
  }
  return next;
}
