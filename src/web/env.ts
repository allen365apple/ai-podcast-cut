// 最後更新：2026-12-25 22:07（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增瀏覽器版的判斷與連線狀態
import { create } from "zustand";

declare global {
  interface Window {
    /** 由 web/bridge.ts 設定：這一頁是在瀏覽器裡開的，不是桌面版的視窗。 */
    __AICUT_WEB__?: boolean;
  }
}

export function isWeb(): boolean {
  return typeof window !== "undefined" && window.__AICUT_WEB__ === true;
}

/** ok = 接著後端；offline = 後端沒開；replaced = 另一個分頁接手了。 */
export type LinkState = "ok" | "offline" | "replaced";

interface WebLink {
  state: LinkState;
  /** 介面有新版本，重新整理就會換上。 */
  updated: boolean;
}

export const useWebLink = create<WebLink>(() => ({ state: "ok", updated: false }));
