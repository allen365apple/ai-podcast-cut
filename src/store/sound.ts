// 最後更新：2026-12-28 12:38（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：記下量響度時的目標與增益
// 聲音面板裡不存檔的部分：量到的響度、現在聽的是處理前還是處理後。
import { create } from "zustand";
import type { SoundFit } from "../api";

/** 量到的，加上當時要的：目標多少、增益是不是自動。 */
export interface Measured extends SoundFit {
  target: number;
  auto: boolean;
}

interface SoundStore {
  /** 每個錄音最近一次量到的：總音量要開多少、整集多大聲。 */
  fits: Record<string, Measured>;
  measuring: boolean;
  /** 正在聽整集，準備給一組設定。 */
  listening: boolean;
  /** 正在聽處理前的原音。 */
  dry: boolean;
  /** 處理程式載不進來的原因；有值就是照原音播。 */
  broken: string | null;
}

export const useSound = create<SoundStore>(() => ({ fits: {}, measuring: false, listening: false, dry: false, broken: null }));
