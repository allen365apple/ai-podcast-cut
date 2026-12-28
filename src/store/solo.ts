// 最後更新：2026-12-28 19:09（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：新增：分軌的獨聽（只影響播放，不存檔、不影響輸出）
import { create } from "zustand";

interface SoloStore {
  /** 每個錄音正在獨聽的是哪幾條。 */
  ids: Record<string, string[]>;
  toggle: (mediaId: string, laneId: string) => void;
  clear: (mediaId: string) => void;
}

/** 獨聽是「現在想聽哪一條」，不是剪輯的一部分：不進復原、不存進專案、輸出也不看它。 */
export const useSolo = create<SoloStore>((set) => ({
  ids: {},
  toggle: (mediaId, laneId) =>
    set((s) => {
      const now = s.ids[mediaId] ?? [];
      const next = now.includes(laneId) ? now.filter((x) => x !== laneId) : [...now, laneId];
      return { ids: { ...s.ids, [mediaId]: next } };
    }),
  clear: (mediaId) => set((s) => (s.ids[mediaId]?.length ? { ids: { ...s.ids, [mediaId]: [] } } : s)),
}));
