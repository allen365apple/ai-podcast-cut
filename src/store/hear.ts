// 最後更新：2026-12-29 18:25（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：可不可以把剪好的片段傳給某一家 AI 聽，一家問一次
// 聽聲音要把那一段剪好的聲音傳給使用者選的那一家 AI，所以第一次要他按「可以」。
// 一家記一次（存在這台電腦的瀏覽器裡），在選 AI 的選單裡隨時可以關掉。
import { create } from "zustand";

const KEY = "aicut:hear";

function load(): Record<string, boolean> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return v && typeof v === "object" ? Object.fromEntries(Object.entries(v).filter(([, x]) => x === true)) : {};
  } catch {
    return {};
  }
}

interface HearStore {
  /** 哪幾家可以直接聽，不用再問。 */
  ok: Record<string, boolean>;
  /** 正在等使用者按「可以／不要」的是哪一家。 */
  asking: string | null;
  allow: (backend: string, on: boolean) => void;
  /** 能不能傳給這一家；沒說過就問，等他按。 */
  ask: (backend: string) => Promise<boolean>;
  /** 他按了哪一個；null = 不等了（對話停掉）。 */
  answer: (yes: boolean | null) => void;
}

let waiting: ((yes: boolean) => void) | null = null;

export const useHear = create<HearStore>((set, get) => ({
  ok: load(),
  asking: null,
  allow: (backend, on) => {
    const { [backend]: _old, ...rest } = get().ok;
    const ok = on ? { ...rest, [backend]: true } : rest;
    set({ ok });
    try {
      localStorage.setItem(KEY, JSON.stringify(ok));
    } catch {
      /* 存不進去就下次再問 */
    }
  },
  ask: (backend) => {
    if (get().ok[backend]) return Promise.resolve(true);
    get().answer(null);
    set({ asking: backend });
    return new Promise((resolve) => (waiting = resolve));
  },
  answer: (yes) => {
    const { asking } = get();
    if (yes && asking) get().allow(asking, true);
    set({ asking: null });
    waiting?.(yes === true);
    waiting = null;
  },
}));
