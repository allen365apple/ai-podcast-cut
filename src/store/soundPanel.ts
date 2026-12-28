// 最後更新：2026-12-28 21:17（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：章節與聲音／效果改用同一套可拖曳停靠的外框
// 聲音／效果面板開著沒、開哪一頁。這是個人習慣，存在 localStorage，不進專案檔。
// 停在哪裡改由 store/dock.ts 記；這裡的 dock、x、y 只剩讀舊版存檔時用。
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

interface SoundPanelStore {
  open: boolean;
  tab: PanelTab;
  /** 同一頁再按一次是關掉；按另一頁是換過去。 */
  toggle: (tab?: PanelTab) => void;
  show: (tab?: PanelTab) => void;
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
    const { open, tab } = get();
    try {
      // 舊版記的位置留著不動：還沒升級過的資料要靠它搬到新的地方
      localStorage.setItem(KEY, JSON.stringify({ ...readPlace(stored()), open, tab }));
    } catch {
      /* 存不了就算了 */
    }
  };
  const open = (v: boolean, tab: PanelTab) => {
    set({ open: v, tab });
    keep();
  };
  const init = readPlace(stored());
  return {
    open: init.open,
    tab: init.tab,
    toggle: (tab = get().tab) => open(!(get().open && get().tab === tab), tab),
    show: (tab = get().tab) => open(true, tab),
  };
});
