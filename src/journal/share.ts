// 最後更新：2026-12-30 16:24（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：多記「問到了沒」，還沒問到前不當成不能傳
// 能不能傳、這次傳得怎麼樣。舊的主程式沒有這些指令：on 是 false，畫面就只有存檔。
import { create } from "zustand";
import { api, type NotesOutcome } from "../api";
import { readGuide } from "./guide";

interface ShareStore {
  /** 這台電腦能不能傳。 */
  on: boolean;
  /** 問過主程式了沒；還沒問到之前 on 不算數。 */
  known: boolean;
  sending: boolean;
  /** 最近一次傳的結果；還沒傳過是 null。 */
  sent: NotesOutcome | null;
  load: () => Promise<void>;
  send: (text: string) => Promise<void>;
  reset: () => void;
}

export const useShare = create<ShareStore>((set, get) => ({
  on: false,
  known: false,
  sending: false,
  sent: null,
  load: async () => set({ on: await api.notesOn().catch(() => false), known: true }),
  send: async (text) => {
    if (get().sending) return;
    set({ sending: true, sent: null });
    const sent = await api.notesSend(text).catch((): NotesOutcome => "failed");
    // 傳成的時候主程式順便抓了最新的剪輯守則
    if (sent === "ok") void readGuide();
    set({ sending: false, sent });
  },
  reset: () => set({ sent: null }),
}));

/** 沒傳成的原因，i18n 的 key。 */
export const OUTCOME_TEXT: Record<Exclude<NotesOutcome, "ok">, string> = {
  off: "這台電腦沒有設定要傳去哪裡",
  busy: "剛剛傳太多次了，過一分鐘再傳",
  closed: "團隊的 GitHub 金鑰過期了，跟管理節目的人說",
  public: "團隊的 repo 是公開的，所以沒有傳：裡面有被剪掉的話",
  offline: "連不上網路",
  failed: "GitHub 沒有收下",
};
