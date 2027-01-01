// 最後更新：2027-01-02 04:41（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新檔：現在是不是在練習場
// 存檔、記錄、輸出那些地方都要先問這一句，所以這個檔案不 import 別的東西。
import { create } from "zustand";

/** 練習場開著沒。開著的時候手上的專案是練習用的：不存檔、不記錄、不輸出。 */
export const usePractice = create<{ on: boolean }>(() => ({ on: false }));
export const practicing = (): boolean => usePractice.getState().on;

let exit: () => Promise<void> = async () => {};
/** 練習場自己登記怎麼離開（開檔那邊不能 import 它，會繞回來）。 */
export const onLeave = (fn: () => Promise<void>): void => void (exit = fn);
/** 要開別的檔了：在練習場就先離開。 */
export const leaveFirst = async (): Promise<void> => (practicing() ? exit() : undefined);
