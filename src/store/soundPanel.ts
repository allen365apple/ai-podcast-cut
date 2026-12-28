// 最後更新：2026-12-29 07:42（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：聲音、效果分成兩塊，可以同時開；各自記開著沒
// 聲音、效果兩塊面板各自開著沒。這是個人習慣，存在 localStorage，不進專案檔。
// 停在哪裡改由 store/dock.ts 記；這裡的 dock、x、y 只剩讀舊版存檔時用。
import { create } from "zustand";

export type Dock = "right" | "left" | "float";
/** 面板裡放哪一頁：整集的聲音，或選的這一段的效果。 */
export type PanelTab = "sound" | "effect";

interface Place {
  open: boolean;
  tab: PanelTab;
  /** 另一頁也開著（聲音、效果後來分成兩塊，可以同時開）。舊版不認得這一欄，只會開 tab 那一頁。 */
  also: boolean;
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
  return { open: v.open === true, tab: v.tab === "effect" ? "effect" : "sound", also: v.open === true && v.also === true, dock: v.dock === "left" || v.dock === "float" ? v.dock : "right", x: num(v.x), y: num(v.y) };
}

interface SoundPanelStore {
  /** 聲音、效果至少開著一塊。 */
  open: boolean;
  /** 最後叫出來的那一塊。 */
  tab: PanelTab;
  /** 各自開著沒。 */
  sound: boolean;
  effect: boolean;
  /** 每次「叫它出來」加一：已經開著、被同一欄別的分頁蓋住的要翻到前面（store/dock.ts 在聽）。 */
  nonce: number;
  /** 開著就關掉，關著就打開。 */
  toggle: (tab?: PanelTab) => void;
  show: (tab?: PanelTab) => void;
  hide: (tab: PanelTab) => void;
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
    const { open, tab, sound, effect } = get();
    try {
      // 舊版記的位置留著不動：還沒升級過的資料要靠它搬到新的地方
      localStorage.setItem(KEY, JSON.stringify({ ...readPlace(stored()), open, tab, also: sound && effect }));
    } catch {
      /* 存不了就算了 */
    }
  };
  const other = (tab: PanelTab): PanelTab => (tab === "sound" ? "effect" : "sound");
  const init = readPlace(stored());
  return {
    open: init.open,
    tab: init.tab,
    sound: init.open && (init.tab === "sound" || init.also),
    effect: init.open && (init.tab === "effect" || init.also),
    nonce: 0,
    toggle: (tab = get().tab) => (get()[tab] ? get().hide(tab) : get().show(tab)),
    show: (tab = get().tab) => {
      set((s) => ({ [tab]: true, open: true, tab, nonce: s.nonce + 1 }) as Partial<SoundPanelStore>);
      keep();
    },
    hide: (tab) => {
      // 還有另一塊開著：它變成「最後叫出來的那一塊」，舊版讀這份存檔才會開對頁
      set((s) => ({ [tab]: false, open: s[other(tab)], tab: s[other(tab)] ? other(tab) : s.tab }) as Partial<SoundPanelStore>);
      keep();
    },
  };
});
