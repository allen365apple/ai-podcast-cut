// 最後更新：2026-12-31 08:28（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：改時間軸時可以連章節分界一起存成一筆復原
// 目前的時間軸，以及由它算出來的唯讀資料。同樣的輸入回同一個物件，畫面不會白白重畫。
import { useMemo } from "react";
import type { Word } from "../analysis/types";
import { useEdits } from "../store/edits";
import { useProject } from "../store/project";
import { useTranscript } from "../store/transcript";
import { derive, type Derived } from "./derive";
import { newTimeline, type Timeline } from "./model";
import type { Section } from "./sections";

/** 錄音本身多長（毫秒）。 */
export function sourceMs(mediaId: string): number {
  return useProject.getState().media.find((m) => m.id === mediaId)?.probe?.duration_ms ?? useTranscript.getState().byMedia[mediaId]?.durationMs ?? 0;
}

const blanks = new Map<string, { ms: number; tl: Timeline }>();

/** 這個錄音的時間軸；還沒剪過就是整份錄音放在主軌。 */
export function timelineOf(mediaId: string): Timeline {
  const saved = useEdits.getState().timelines[mediaId];
  if (saved) return saved;
  const ms = sourceMs(mediaId);
  const hit = blanks.get(mediaId);
  if (hit?.ms === ms) return hit.tl;
  const tl = newTimeline(mediaId, ms);
  blanks.set(mediaId, { ms, tl });
  return tl;
}

const NO_WORDS: Word[] = [];
const cache = new Map<string, { words: Word[]; ms: number; d: Derived }>();

export function derivedOf(mediaId: string): Derived {
  const tl = timelineOf(mediaId);
  const ms = sourceMs(mediaId);
  const words = useTranscript.getState().byMedia[mediaId]?.words ?? NO_WORDS;
  const hit = cache.get(mediaId);
  if (hit && hit.d.tl === tl && hit.words === words && hit.ms === ms) return hit.d;
  const d = derive(tl, mediaId, ms, words);
  cache.set(mediaId, { words, ms, d });
  return d;
}

/** 改時間軸（一筆復原）。沒有變化回 false。 */
export function editTimeline(mediaId: string, label: string, fn: (tl: Timeline) => Timeline, follow = true, merge?: string, sections?: Section[]): boolean {
  const before = timelineOf(mediaId);
  const after = fn(before);
  return after !== before && useEdits.getState().commit(mediaId, label, { timeline: after, ...(sections ? { sections } : {}) }, follow, merge);
}

const EMPTY = derive({ autoJoin: true, tracks: [{ id: "main", kind: "main", clips: [] }] }, "", 0);

/** 畫面用：時間軸、逐字稿、錄音長度任何一個變了就更新。 */
export function useDerived(mediaId: string | null): Derived {
  const tl = useEdits((s) => (mediaId ? s.timelines[mediaId] : undefined));
  const words = useTranscript((s) => (mediaId ? s.byMedia[mediaId]?.words : undefined));
  const ms = useProject((s) => (mediaId ? s.media.find((m) => m.id === mediaId)?.probe?.duration_ms : undefined));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => (mediaId ? derivedOf(mediaId) : EMPTY), [mediaId, tl, words, ms]);
}
