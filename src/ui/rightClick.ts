// 最後更新：2026-12-31 05:30（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新檔：登記每一種右鍵選單，AI 助手才講得出「在哪裡按右鍵、有什麼」
import { useEffect, useRef } from "react";
import type { MenuItem } from "./MenuPanel";

/** 一種右鍵選單。`items` 給「現在按下去大概會看到什麼」：講的時候才算，不用跟點到哪一個完全一樣。 */
export interface RightClick {
  /** 在哪裡按，接在「在…按右鍵」中間：「逐字稿的字上」。 */
  where: string;
  items: () => MenuItem[];
  /** 帶他過去時亮哪裡。 */
  el: () => Element | null;
}

const menus = new Map<string, RightClick>();

/** 畫面上每一個按右鍵有選單的地方都要用這個登記（有測試在看）。null＝現在沒有。 */
export function useRightClick(id: string, menu: RightClick | null): void {
  const now = useRef(menu);
  now.current = menu;
  const on = !!menu;
  useEffect(() => {
    if (!on) return;
    const mine: RightClick = { get where() { return now.current?.where ?? ""; }, items: () => now.current?.items() ?? [], el: () => now.current?.el() ?? null };
    menus.set(id, mine);
    return () => void (menus.get(id) === mine && menus.delete(id));
  }, [id, on]);
}

export const rightClicks = (): [string, RightClick][] => [...menus];
