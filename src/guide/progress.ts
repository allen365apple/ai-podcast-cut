// 最後更新：2027-01-02 04:41（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新檔：新手教學做到哪裡（存在瀏覽器，不進專案檔）
import { create } from "zustand";

export type Road = "first" | "practice";
export type Mark = "done" | "skip";
/** 整張的畫面：歡迎、一條路走完。 */
export type Screen = "welcome" | "first-end" | "practice-end" | "where" | null;

interface Saved {
  /** 看過歡迎畫面了（按了哪一顆都算）。 */
  seen: boolean;
  road: Road | null;
  lesson: string | null;
  /** 收起來：只剩上面那顆膠囊。 */
  folded: boolean;
  marks: Record<string, Mark>;
  /** 按過「知道了」的步驟。 */
  acks: string[];
}

interface GuideStore extends Saved {
  screen: Screen;
  /** 第幾步（練習場用；「帶我做第一集」看現在的狀態決定，不用記）。 */
  step: number;
  /** 每進一課加一，課程靠它知道要重新量起點。 */
  run: number;
  patch: (p: Partial<Saved & { screen: Screen; step: number }>) => void;
  enter: (road: Road, lesson: string) => void;
}

const KEY = "aicut:guide";
const START: Saved = { seen: false, road: null, lesson: null, folded: false, marks: {}, acks: [] };

/** 讀回來的紀錄；壞掉的欄位用預設（純函式，測試用）。 */
export function readGuide(raw: string | null): Saved {
  let v: Partial<Saved> = {};
  try {
    v = (JSON.parse(raw ?? "{}") as Partial<Saved>) ?? {};
  } catch {
    /* 壞掉就當沒看過 */
  }
  const marks = v.marks && typeof v.marks === "object" ? Object.fromEntries(Object.entries(v.marks).filter(([, m]) => m === "done" || m === "skip")) : {};
  // 練習場的內容沒有存：重新整理之後回到原本的專案，這條路就停在這裡
  const road = v.road === "first" ? v.road : null;
  return {
    seen: v.seen === true,
    road,
    lesson: road && typeof v.lesson === "string" ? v.lesson : null,
    folded: v.folded === true,
    marks,
    acks: Array.isArray(v.acks) ? v.acks.filter((x): x is string => typeof x === "string") : [],
  };
}

const load = (): Saved => {
  try {
    return readGuide(localStorage.getItem(KEY));
  } catch {
    return START;
  }
};

export const useGuide = create<GuideStore>((set, get) => {
  const keep = () => {
    const { seen, road, lesson, folded, marks, acks } = get();
    try {
      localStorage.setItem(KEY, JSON.stringify({ seen, road, lesson, folded, marks, acks }));
    } catch {
      /* 停用儲存：這次照用，下次從頭來 */
    }
  };
  return {
    ...load(),
    screen: null,
    step: 0,
    run: 0,
    patch: (p) => {
      set(p);
      keep();
    },
    enter: (road, lesson) => {
      set((s) => ({ seen: true, road, lesson, folded: false, screen: null, step: 0, run: s.run + 1 }));
      keep();
    },
  };
});

export const mark = (id: string, m: Mark): void => useGuide.getState().patch({ marks: { ...useGuide.getState().marks, [id]: m } });
export const ack = (id: string): void => {
  const { acks, patch } = useGuide.getState();
  if (!acks.includes(id)) patch({ acks: [...acks, id] });
};

/** ☰ 裡的「新手教學」，和第一次打開時的歡迎畫面。 */
export const openGuide = (): void => useGuide.getState().patch({ screen: "welcome", folded: false });
