// 最後更新：2026-12-28 19:57（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：多存一份 AI 自己分的章節，並記住現在看哪一種
import { create } from "zustand";
import { transcriptKey, type Outline } from "../analysis/outline";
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
  set: (mediaId: string, outline: Outline | null) => void;
  setFree: (mediaId: string, outline: Outline | null) => void;
  setView: (mediaId: string, view: OutlineView) => void;
  /** 載入專案用：不標記 dirty。 */
  load: (mediaId: string, outline: Outline | null, free?: Outline | null) => void;
  /** AI 正在找接點的那幾段剪除（暫態）。 */
  joining: ReadonlySet<string>;
  setJoining: (cutId: string, on: boolean) => void;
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
      write("byMedia", mediaId, outline, false);
      write("free", mediaId, free, false);
    },
  };
});

/** 這個媒體現在能用的大綱：逐字稿換過之後，舊的句子編號對不上，不能再用。 */
export function outlineOf(mediaId: string): Outline | null {
  const o = useOutline.getState().byMedia[mediaId];
  const t = useTranscript.getState().byMedia[mediaId];
  return o && t && o.transcript === transcriptKey(t) ? o : null;
}

/** 另外留著的「AI 自己分的」那一份（同樣要是這份逐字稿的才算）。 */
export function freeOutlineOf(mediaId: string): Outline | null {
  const o = useOutline.getState().free[mediaId];
  const t = useTranscript.getState().byMedia[mediaId];
  return o && t && o.transcript === transcriptKey(t) ? o : null;
}
