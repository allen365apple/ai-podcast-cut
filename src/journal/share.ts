// 最後更新：2026-12-29 17:22（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：傳成之後重讀剪輯守則
// 傳去哪裡、有沒有金鑰、這次傳得怎麼樣。舊的主程式沒有這些指令：repo 是 null，畫面就只有存檔。
import { create } from "zustand";
import { api, type NotesOutcome } from "../api";
import { readGuide } from "./guide";

interface ShareStore {
  repo: string | null;
  hasToken: boolean;
  sending: boolean;
  /** 最近一次傳的結果；還沒傳過是 null。 */
  sent: NotesOutcome | null;
  load: () => Promise<void>;
  /** 存金鑰；回 ok 才是真的存了。 */
  setToken: (token: string) => Promise<NotesOutcome>;
  send: (name: string, text: string) => Promise<void>;
  reset: () => void;
}

export const useShare = create<ShareStore>((set, get) => ({
  repo: null,
  hasToken: false,
  sending: false,
  sent: null,
  load: async () => {
    const s = await api.notesStatus().catch(() => null);
    set({ repo: s?.repo ?? null, hasToken: s?.has_token ?? false });
  },
  setToken: async (token) => {
    const r = await api.notesSetToken(token).catch((): NotesOutcome => "failed");
    if (r === "ok") {
      set({ hasToken: true });
      void readGuide();
    }
    return r;
  },
  send: async (name, text) => {
    if (get().sending) return;
    set({ sending: true, sent: null });
    const sent = await api.notesSend(name, text).catch((): NotesOutcome => "failed");
    // 鑰匙圈裡其實沒有（被刪掉、或讀取時按了拒絕）：讓人再貼一次
    // 傳成的時候主程式順便抓了最新的剪輯守則
    if (sent === "ok") void readGuide();
    set({ sending: false, sent, ...(sent === "no_token" ? { hasToken: false } : {}) });
  },
  reset: () => set({ sent: null }),
}));

/** 沒傳成的原因，i18n 的 key。 */
export const OUTCOME_TEXT: Record<Exclude<NotesOutcome, "ok">, string> = {
  no_repo: "這台電腦沒有設定要傳去哪裡",
  no_token: "還沒貼金鑰",
  bad_token: "金鑰不對，或是過期了",
  no_access: "這把金鑰不能寫入這個 repo",
  public: "這個 repo 是公開的，所以沒有傳：裡面有被剪掉的話",
  offline: "連不上 GitHub",
  failed: "GitHub 沒有收下",
};

/** 換一把金鑰才有用的那幾種。 */
export const needsKey = (o: NotesOutcome | null): boolean => o === "no_token" || o === "bad_token" || o === "no_access";
