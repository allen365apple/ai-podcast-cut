// 最後更新：2026-12-29 20:42（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：多記一件事：這一頁接上過後端沒有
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
  /** 接上過後端。剛打開、還在等別頁存好的時候是 false。 */
  linked: boolean;
  /** 介面有新版本，重新整理就會換上。 */
  updated: boolean;
  /** 後端重開過幾次。只存在它記憶體裡的東西（對話的記憶）重開就沒了，靠這個知道要重新交接。 */
  boots: number;
  /** 最後打開的另一頁是哪一種（它會接手後端）。沒有別頁就是 null。 */
  taker: Role | null;
  /** 發給夥伴的版本：網路上有比手上更新的一版。 */
  newer: boolean;
  /** 正在換新版：主程式會關掉重開，等它回來這一頁就重新整理。 */
  updating: boolean;
}

export const useWebLink = create<WebLink>(() => ({ state: "ok", linked: false, updated: false, boots: 0, taker: null, newer: false, updating: false }));
