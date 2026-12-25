// 最後更新：2026-12-26 07:54（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：聲音面板
// 使用者選來當噪音樣本的那一段。範圍降噪的底噪預設用它。存在專案檔，不進復原。
import { create } from "zustand";
import type { NoisePrint } from "../analysis/levels";
import { useProject } from "./project";

interface NoisePrintStore {
  byMedia: Record<string, NoisePrint>;
  set: (mediaId: string, p: NoisePrint) => void;
  /** 讀專案檔用：不算修改。 */
  load: (mediaId: string, p: NoisePrint | null) => void;
}

export const useNoisePrint = create<NoisePrintStore>((set) => ({
  byMedia: {},
  set: (id, p) => {
    set((s) => ({ byMedia: { ...s.byMedia, [id]: p } }));
    useProject.getState().markDirty();
  },
  load: (id, p) =>
    set((s) => {
      const byMedia = { ...s.byMedia };
      if (p) byMedia[id] = p;
      else delete byMedia[id];
      return { byMedia };
    }),
}));
