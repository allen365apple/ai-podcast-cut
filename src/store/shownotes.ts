// 最後更新：2026-12-29 02:30（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：新增：上架台的資料——每一集填的補充資料與寫好的文案（存進專案檔）、匯入的上架規則包（存在這台電腦的瀏覽器）
import { create } from "zustand";
import { EMPTY_META, GENERIC_PACK, parsePack, sanitizeMeta, sanitizeShownotes, type Meta, type Pack, type Shownotes } from "../analysis/shownotes";
import { useProject } from "./project";

export interface PublishState {
  meta: Meta;
  result: Shownotes | null;
  /** 挑了第幾個標題。 */
  picked: number;
}

const EMPTY: PublishState = { meta: EMPTY_META, result: null, picked: 0 };

/** 規則包放在瀏覽器裡：它是這台電腦上這個人的設定，不跟著專案檔走，也不進設定檔（幾萬字，每存一次設定都要帶著）。 */
const PACK_KEY = "publish.pack";

function storedPack(): Pack | null {
  try {
    const text = globalThis.localStorage?.getItem(PACK_KEY);
    const r = text ? parsePack(text) : null;
    return r && "pack" in r ? r.pack : null;
  } catch {
    return null;
  }
}

interface PublishStore {
  byMedia: Record<string, PublishState>;
  running: Record<string, boolean>;
  pack: Pack | null;
  setMeta: (mediaId: string, patch: Partial<Meta>) => void;
  setResult: (mediaId: string, result: Shownotes | null) => void;
  /** 使用者直接改文案、換標題。 */
  edit: (mediaId: string, patch: Partial<Pick<Shownotes, "description" | "post">> & { picked?: number }) => void;
  /** 載入專案用：不標記 dirty。 */
  load: (mediaId: string, raw: unknown) => void;
  /** 匯入規則包；不是規則包回給人看的原因。 */
  importPack: (text: string) => string | null;
  clearPack: () => void;
}

export const usePublish = create<PublishStore>((set) => {
  const touch = (mediaId: string, f: (s: PublishState) => PublishState) => {
    set((s) => ({ byMedia: { ...s.byMedia, [mediaId]: f(s.byMedia[mediaId] ?? EMPTY) } }));
    useProject.getState().markDirty();
  };
  return {
    byMedia: {},
    running: {},
    pack: storedPack(),
    setMeta: (mediaId, patch) => touch(mediaId, (s) => ({ ...s, meta: { ...s.meta, ...patch } })),
    setResult: (mediaId, result) => touch(mediaId, (s) => ({ ...s, result, picked: 0 })),
    edit: (mediaId, { picked, ...text }) => touch(mediaId, (s) => ({ ...s, picked: picked ?? s.picked, result: s.result ? { ...s.result, ...text } : s.result })),
    load: (mediaId, raw) =>
      set((s) => {
        const r = (raw && typeof raw === "object" ? raw : null) as Record<string, unknown> | null;
        const next = { ...s.byMedia };
        if (!r) delete next[mediaId];
        else {
          const result = sanitizeShownotes(r.result);
          const picked = typeof r.picked === "number" && result && r.picked >= 0 && r.picked < result.titles.length ? Math.trunc(r.picked) : 0;
          next[mediaId] = { meta: sanitizeMeta(r.meta), result, picked };
        }
        return { byMedia: next };
      }),
    importPack: (text) => {
      const r = parsePack(text);
      if ("error" in r) return r.error;
      try {
        globalThis.localStorage?.setItem(PACK_KEY, text);
      } catch {
        // 存不進去（空間滿了、無痕視窗）：這次照用，重開要再匯入一次
      }
      set({ pack: r.pack });
      return null;
    },
    clearPack: () => {
      try {
        globalThis.localStorage?.removeItem(PACK_KEY);
      } catch {
        // 一樣不擋
      }
      set({ pack: null });
    },
  };
});

export const publishOf = (mediaId: string): PublishState => usePublish.getState().byMedia[mediaId] ?? EMPTY;
/** 存檔用：什麼都沒填、也沒寫過的不存。 */
export function storedPublish(mediaId: string): PublishState | null {
  const s = usePublish.getState().byMedia[mediaId];
  return s && (s.result || Object.values(s.meta).some((v) => v.trim())) ? s : null;
}
export const packOrGeneric = (): Pack => usePublish.getState().pack ?? GENERIC_PACK;
