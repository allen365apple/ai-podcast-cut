// 最後更新：2026-12-26 00:49（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：存章節大綱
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
interface OutlineStore {
  byMedia: Record<string, Outline>;
  set: (mediaId: string, outline: Outline | null) => void;
  /** 載入專案用：不標記 dirty。 */
  load: (mediaId: string, outline: Outline | null) => void;
  /** AI 正在找接點的那幾段剪除（暫態）。 */
  joining: ReadonlySet<string>;
  setJoining: (cutId: string, on: boolean) => void;
}

export const useOutline = create<OutlineStore>((set) => {
  const write = (mediaId: string, outline: Outline | null, dirty: boolean) => {
    set((s) => {
      const byMedia = { ...s.byMedia };
      if (outline) byMedia[mediaId] = outline;
      else delete byMedia[mediaId];
      return { byMedia };
    });
    if (dirty) useProject.getState().markDirty();
  };
  return {
    byMedia: {},
    joining: new Set(),
    setJoining: (cutId, on) =>
      set((s) => {
        const joining = new Set(s.joining);
        if (on) joining.add(cutId);
        else joining.delete(cutId);
        return { joining };
      }),
    set: (mediaId, outline) => write(mediaId, outline, true),
    load: (mediaId, outline) => write(mediaId, outline, false),
  };
});

/** 這個媒體現在能用的大綱：逐字稿換過之後，舊的句子編號對不上，不能再用。 */
export function outlineOf(mediaId: string): Outline | null {
  const o = useOutline.getState().byMedia[mediaId];
  const t = useTranscript.getState().byMedia[mediaId];
  return o && t && o.transcript === transcriptKey(t) ? o : null;
}
