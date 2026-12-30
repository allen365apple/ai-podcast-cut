// 最後更新：2026-12-30 13:56（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新檔：還沒有錄音就先加的音效配樂，等錄音開好再放進時間軸
// 不先放進專案：專案的第一個檔案決定暫存檔叫什麼、接不接得回上次剪的，那得是錄音。
import { create } from "zustand";

interface Waiting {
  paths: string[];
  add: (paths: readonly string[]) => void;
  remove: (path: string) => void;
  /** 全部拿走（拿走之後就是空的）。 */
  take: () => string[];
}

export const useWaiting = create<Waiting>((set, get) => ({
  paths: [],
  add: (paths) => set((s) => ({ paths: [...new Set([...s.paths, ...paths])] })),
  remove: (path) => set((s) => ({ paths: s.paths.filter((p) => p !== path) })),
  take: () => {
    const { paths } = get();
    if (paths.length) set({ paths: [] });
    return paths;
  },
}));
