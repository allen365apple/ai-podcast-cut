// 最後更新：2026-12-26 07:54（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：聲音面板
// 聲音面板開著沒、停在哪裡。這是個人習慣，存在 localStorage，不進專案檔。
import { create } from "zustand";

export type Dock = "right" | "left" | "float";

interface Place {
  open: boolean;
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
  return { open: v.open === true, dock: v.dock === "left" || v.dock === "float" ? v.dock : "right", x: num(v.x), y: num(v.y) };
}

interface SoundPanelStore extends Place {
  /** 拖到邊上、放開就會停在那裡。 */
  drop: "left" | "right" | null;
  toggle: () => void;
  show: () => void;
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
    const { open, dock, x, y } = get();
    try {
      localStorage.setItem(KEY, JSON.stringify({ open, dock, x, y }));
    } catch {
      /* 存不了就算了 */
    }
  };
  const open = (v: boolean) => {
    set({ open: v });
    keep();
  };
  return { ...readPlace(stored()), drop: null, toggle: () => open(!get().open), show: () => open(true), place: (p) => set(p), keep };
});
