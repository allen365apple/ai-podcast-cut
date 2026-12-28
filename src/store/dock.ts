// 最後更新：2026-12-28 21:17（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：新增：章節、聲音／效果可以拖到最左、最右、逐字稿右邊，或浮著
// 可以拖著換位置的面板（章節、聲音／效果）各停在哪裡。個人習慣，存在 localStorage，不進專案檔。
import { create } from "zustand";
import { readPlace } from "./soundPanel";

/** tools = 聲音／效果那一塊。 */
export type PanelId = "tools" | "chapters";
/** left、right：最左、最右，從工具列下面一路到底（跟時間軸並排）。inner：上半部，逐字稿的右邊。 */
export type Zone = "left" | "inner" | "right";
export type Dock = Zone | "float";

export interface Spot {
  dock: Dock;
  /** 浮動時的左上角。 */
  x: number;
  y: number;
  /** 浮起來之前停在哪；點兩下標題就回去。 */
  home: Zone;
}

export const PANELS: readonly PanelId[] = ["tools", "chapters"];

/** 同一區有兩塊時誰排前面（左到右）。聲音靠外側；在上半部時聲音夾在逐字稿和章節中間。 */
export const ORDER: Record<Dock, readonly PanelId[]> = {
  left: ["tools", "chapters"],
  inner: ["tools", "chapters"],
  right: ["chapters", "tools"],
  float: ["chapters", "tools"],
};

/** 跟改版前一樣：章節在逐字稿右邊，聲音在最右邊。 */
const START: Record<PanelId, Spot> = {
  tools: { dock: "right", x: 80, y: 80, home: "right" },
  chapters: { dock: "inner", x: 120, y: 80, home: "inner" },
};

const KEY = "aicut:dock";
const OLD_KEY = "aicut:soundPanel";
const ZONES: readonly string[] = ["left", "inner", "right"];
const isZone = (v: unknown): v is Zone => typeof v === "string" && ZONES.includes(v);
const num = (v: unknown, or: number) => (typeof v === "number" && Number.isFinite(v) ? v : or);

/**
 * 從 localStorage 還原（純函式）。`raw` 是新的那一份；沒有的話，聲音面板照舊版存的位置（`old`）。
 * 看不懂的值一律回預設。
 */
export function readSpots(raw: string | null, old: string | null = null): Record<PanelId, Spot> {
  let v: Partial<Record<PanelId, Partial<Spot>>> = {};
  try {
    v = (JSON.parse(raw ?? "null") as typeof v) ?? {};
  } catch {
    /* 壞掉就用預設 */
  }
  if (!raw && old) {
    const o = readPlace(old);
    v = { tools: { dock: o.dock, x: o.x, y: o.y } };
  }
  const one = (id: PanelId): Spot => {
    const s = v[id] ?? {};
    const dock: Dock = s.dock === "float" || isZone(s.dock) ? s.dock : START[id].dock;
    const home: Zone = isZone(s.home) ? s.home : dock === "float" ? START[id].home : dock;
    return { dock, x: num(s.x, START[id].x), y: num(s.y, START[id].y), home };
  };
  return { tools: one("tools"), chapters: one("chapters") };
}

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** 拖到離視窗左右邊這麼近，就停到最左或最右。 */
export const EDGE = 28;
/** 拖到離逐字稿右緣這麼近（或更右邊），就停進上半部。 */
export const SNAP = 140;

/**
 * 拖到這個位置放開會停到哪一區；都不是就繼續浮著。
 * `row` 是上半部（媒體、逐字稿那一排），`mainRight` 是逐字稿的右緣。
 */
export function zoneAt(x: number, y: number, width: number, row: Rect, mainRight: number): Zone | null {
  if (x < EDGE) return "left";
  if (x > width - EDGE) return "right";
  const inRow = y >= row.top && y <= row.top + row.height;
  if (inRow && x >= mainRight - SNAP && x <= row.left + row.width) return "inner";
  return null;
}

interface DockStore {
  spots: Record<PanelId, Spot>;
  /** 正在拖哪一塊。 */
  dragging: PanelId | null;
  /** 現在放開會停進去的位置（畫預覽框用）。 */
  drop: { zone: Zone; rect: Rect } | null;
  place: (id: PanelId, p: Partial<Spot>) => void;
  setDrag: (dragging: PanelId | null, drop?: DockStore["drop"]) => void;
  /** 浮著的停回去，停著的浮起來。 */
  flip: (id: PanelId) => void;
  /** 記住現在的位置。 */
  keep: () => void;
}

const stored = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};

export const useDock = create<DockStore>((set, get) => ({
  spots: readSpots(stored(KEY), stored(OLD_KEY)),
  dragging: null,
  drop: null,
  place: (id, p) =>
    set((s) => {
      const next = { ...s.spots[id], ...p };
      if (next.dock !== "float") next.home = next.dock;
      return { spots: { ...s.spots, [id]: next } };
    }),
  setDrag: (dragging, drop = null) => set({ dragging, drop }),
  flip: (id) => {
    const s = get().spots[id];
    get().place(id, { dock: s.dock === "float" ? s.home : "float" });
    get().keep();
  },
  keep: () => {
    try {
      localStorage.setItem(KEY, JSON.stringify(get().spots));
    } catch {
      /* 存不了就算了 */
    }
  },
}));
