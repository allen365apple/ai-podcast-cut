// 最後更新：2026-12-28 22:12（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：交代 AI 之後：合併的那一刀接回去、復原後名字跟著回來、沒改分段時只換名字
import { create } from "zustand";
import { basisOf, transcriptKey, type Outline } from "../analysis/outline";
import type { Transcript } from "../analysis/types";
import type { Section } from "../tracks/sections";
import { useEdits } from "./edits";
import { useProject } from "./project";
import { useTranscript } from "./transcript";

/**
 * 章節大綱。跟節目筆記一樣不進 undo：它是 AI 讀完整集寫出來的東西，不是編輯。
 * 存進專案檔，重開不用再等 AI 讀一次。
 *
 * 哪些章節刪掉了**不記在這裡**，由剪除範圍推出來 —— 記兩份的話，按復原之後兩邊就對不起來。
 */
/** 章節面板看哪一種：照使用者塗的顏色，或 AI 自己從頭分的。 */
export type OutlineView = "color" | "free";

interface OutlineStore {
  byMedia: Record<string, Outline>;
  /** 塗了顏色之後另外留著的「AI 自己分的」那一份：兩種可以切著看，不用重跑。 */
  free: Record<string, Outline>;
  /** 現在看哪一種（個人當下的選擇，不存進專案）。 */
  view: Record<string, OutlineView>;
  /**
   * 被換掉的舊大綱（最近幾份，不存檔）。大綱不進 undo，但章節的範圍會：重新分段之後按復原，
   * 章節回到舊的範圍，就從這裡把對得上的那一份找回來（見 pickOutline），名字和小重點才不會張冠李戴。
   */
  past: Record<string, Outline[]>;
  keep: (mediaId: string, outline: Outline) => void;
  set: (mediaId: string, outline: Outline | null) => void;
  setFree: (mediaId: string, outline: Outline | null) => void;
  setView: (mediaId: string, view: OutlineView) => void;
  /** 載入專案用：不標記 dirty。 */
  load: (mediaId: string, outline: Outline | null, free?: Outline | null) => void;
  /** AI 正在找接點的那幾段剪除（暫態）。 */
  joining: ReadonlySet<string>;
  setJoining: (cutId: string, on: boolean) => void;
}

const PAST_MAX = 8;

/**
 * 現在該用哪一份：存著的那份如果跟章節現在的範圍對得上就用它；對不上（多半是剛按了復原或重做），
 * 而被換掉的舊大綱裡有對得上的，就用那一份。都對不上還是用存著的，面板會提醒要重新分析。
 */
export function pickOutline(stored: Outline | null, past: readonly Outline[] | undefined, sections: readonly Section[], t: Transcript): Outline | null {
  if (!stored || !past?.length) return stored;
  const basis = basisOf(sections, t);
  if (stored.basis === basis) return stored;
  for (let i = past.length - 1; i >= 0; i--) if (past[i].transcript === stored.transcript && past[i].basis === basis) return past[i];
  return stored;
}

export const useOutline = create<OutlineStore>((set) => {
  const write = (slot: "byMedia" | "free", mediaId: string, outline: Outline | null, dirty: boolean) => {
    set((s) => {
      const next = { ...s[slot] };
      if (outline) next[mediaId] = outline;
      else delete next[mediaId];
      return { [slot]: next };
    });
    if (dirty) useProject.getState().markDirty();
  };
  return {
    byMedia: {},
    free: {},
    view: {},
    past: {},
    keep: (mediaId, outline) => set((s) => ({ past: { ...s.past, [mediaId]: [...(s.past[mediaId] ?? []), outline].slice(-PAST_MAX) } })),
    joining: new Set(),
    setJoining: (cutId, on) =>
      set((s) => {
        const joining = new Set(s.joining);
        if (on) joining.add(cutId);
        else joining.delete(cutId);
        return { joining };
      }),
    set: (mediaId, outline) => write("byMedia", mediaId, outline, true),
    setFree: (mediaId, outline) => write("free", mediaId, outline, true),
    setView: (mediaId, view) => set((s) => ({ view: { ...s.view, [mediaId]: view } })),
    load: (mediaId, outline, free = null) => {
      set((s) => ({ past: { ...s.past, [mediaId]: [] } }));
      write("byMedia", mediaId, outline, false);
      write("free", mediaId, free, false);
    },
  };
});

/** 這個媒體現在能用的大綱：逐字稿換過之後，舊的句子編號對不上，不能再用。 */
export function outlineOf(mediaId: string): Outline | null {
  const { byMedia, past } = useOutline.getState();
  const o = byMedia[mediaId];
  const t = useTranscript.getState().byMedia[mediaId];
  return o && t && o.transcript === transcriptKey(t) ? pickOutline(o, past[mediaId], useEdits.getState().sections[mediaId] ?? [], t) : null;
}

/** 另外留著的「AI 自己分的」那一份（同樣要是這份逐字稿的才算）。 */
export function freeOutlineOf(mediaId: string): Outline | null {
  const o = useOutline.getState().free[mediaId];
  const t = useTranscript.getState().byMedia[mediaId];
  return o && t && o.transcript === transcriptKey(t) ? o : null;
}
