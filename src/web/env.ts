// 最後更新：2026-12-29 03:13（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：useWebLink 多記一件事：最後接手的是剪輯台還是上架台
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

/** 同一份專案有兩種頁面：剪輯台，和另外開一頁的上架台。 */
export type Role = "editor" | "publish";

/** ok = 接著後端；offline = 後端沒開；replaced = 另一個分頁接手了。 */
export type LinkState = "ok" | "offline" | "replaced";

interface WebLink {
  state: LinkState;
  /** 介面有新版本，重新整理就會換上。 */
  updated: boolean;
  /** 後端重開過幾次。只存在它記憶體裡的東西（對話的記憶）重開就沒了，靠這個知道要重新交接。 */
  boots: number;
  /** 最後打開的另一頁是哪一種（它會接手後端）。沒有別頁就是 null。 */
  taker: Role | null;
}

export const useWebLink = create<WebLink>(() => ({ state: "ok", updated: false, boots: 0, taker: null }));
