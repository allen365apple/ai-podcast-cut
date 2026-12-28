// 最後更新：2026-12-28 21:09（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：章節預設全部收合，標題旁加全部收合／全部展開
// 章節面板裡哪幾段是打開的。預設全部收著；面板換位置會重新掛載，所以記在這裡不記在元件裡。
// 只是看的習慣，不進專案檔，重新整理就回到全部收合。
import { create } from "zustand";

const NONE: ReadonlySet<string> = new Set();

/** 開著的換成關的，關著的換成開的。 */
export function flipped(open: ReadonlySet<string>, id: string): ReadonlySet<string> {
  const next = new Set(open);
  if (!next.delete(id)) next.add(id);
  return next;
}

interface FoldStore {
  open: Record<string, ReadonlySet<string>>;
  toggle: (mediaId: string, id: string) => void;
  /** 全部展開給全部的 id，全部收合給空的。 */
  setAll: (mediaId: string, ids: readonly string[]) => void;
}

export const useChapterFold = create<FoldStore>((set) => ({
  open: {},
  toggle: (mediaId, id) => set((s) => ({ open: { ...s.open, [mediaId]: flipped(s.open[mediaId] ?? NONE, id) } })),
  setAll: (mediaId, ids) => set((s) => ({ open: { ...s.open, [mediaId]: new Set(ids) } })),
}));

export const openChapters = (s: { open: Record<string, ReadonlySet<string>> }, mediaId: string | null): ReadonlySet<string> => (mediaId ? s.open[mediaId] : undefined) ?? NONE;
