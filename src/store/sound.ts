// 最後更新：2026-12-31 02:38（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：多一個：量過左右一不一樣的錄音
// 聲音面板裡不存檔的部分：量到的響度、現在聽的是處理前還是處理後。
import { create } from "zustand";
import type { SoundFit } from "../api";
import type { Band } from "../sound/spec";

/** 量到的，加上當時要的：目標多少、增益是不是自動。 */
export interface Measured extends SoundFit {
  target: number;
  auto: boolean;
}

/** 自動調整聽過之後給的 EQ，和它聽到的音色跟一般人聲差多少（低、中低、中高、高，dB）。 */
export interface HeardTone {
  bands: Band[];
  words: string[];
  off: number[];
}

interface SoundStore {
  /** 每個錄音最近一次量到的：總音量要開多少、整集多大聲。 */
  fits: Record<string, Measured>;
  /** 每個錄音最近一次自動調整聽到的音色。EQ 還是那一組的時候，面板才說得出它聽到什麼。 */
  tones: Record<string, HeardTone>;
  /** 兩聲道的錄音（檔案位置）左右是不是一樣；沒量過的不在裡面。 */
  twins: Record<string, boolean>;
  measuring: boolean;
  /** 自動調整做到第幾步（從 0 算）；null = 沒在跑。 */
  step: number | null;
  /** 正在聽處理前的原音。 */
  dry: boolean;
  /** 輸出視窗開著：試聽照輸出的樣子播（逐段平衡看視窗裡勾的，不管「處理前」和獨聽）。null = 沒開著。 */
  asExport: { leveling: boolean } | null;
  /** 處理程式載不進來的原因；有值就是照原音播。 */
  broken: string | null;
}

export const useSound = create<SoundStore>(() => ({ fits: {}, tones: {}, twins: {}, measuring: false, step: null, dry: false, asExport: null, broken: null }));
