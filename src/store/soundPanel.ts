// 最後更新：2026-12-28 17:44（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：左上角加節目標誌與名稱；效果與修復從選單搬到右上角的效果面板
// 右邊的面板（聲音、效果）開著沒、開哪一頁、停在哪裡。這是個人習慣，存在 localStorage，不進專案檔。
import { create } from "zustand";

export type Dock = "right" | "left" | "float";
/** 面板裡放哪一頁：整集的聲音，或選的這一段的效果。 */
export type PanelTab = "sound" | "effect";

interface Place {
  open: boolean;
  tab: PanelTab;
  dock: Dock;
  /** 浮動時的左上角。 */
  x: number;
  y: number;
}

const KEY = "aicut:soundPanel";

export function readPlace(raw: string | null): Place {
  let v: Partial<Place> = {};
  try {
    v = (JSON.parse(raw ?? "{}") as Partial<Place>) ?? {};
  } catch {
    /* 壞掉就用預設 */
  }
  const num = (n: unknown) => (typeof n === "number" && Number.isFinite(n) ? n : 80);
  return { open: v.open === true, tab: v.tab === "effect" ? "effect" : "sound", dock: v.dock === "left" || v.dock === "float" ? v.dock : "right", x: num(v.x), y: num(v.y) };
}

interface SoundPanelStore extends Place {
  /** 拖到邊上、放開就會停在那裡。 */
  drop: "left" | "right" | null;
  /** 同一頁再按一次是關掉；按另一頁是換過去。 */
  toggle: (tab?: PanelTab) => void;
  show: (tab?: PanelTab) => void;
  place: (p: Partial<Pick<Place, "dock" | "x" | "y">> & { drop?: "left" | "right" | null }) => void;
  /** 記住現在的位置。 */
  keep: () => void;
}

const stored = () => {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
};

export const useSoundPanel = create<SoundPanelStore>((set, get) => {
  const keep = () => {
    const { open, tab, dock, x, y } = get();
    try {
      localStorage.setItem(KEY, JSON.stringify({ open, tab, dock, x, y }));
    } catch {
      /* 存不了就算了 */
    }
  };
  const open = (v: boolean, tab: PanelTab) => {
    set({ open: v, tab });
    keep();
  };
  return {
    ...readPlace(stored()),
    drop: null,
    toggle: (tab = get().tab) => open(!(get().open && get().tab === tab), tab),
    show: (tab = get().tab) => open(true, tab),
    place: (p) => set(p),
    keep,
  };
});
