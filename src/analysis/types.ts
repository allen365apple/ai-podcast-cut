// 最後更新：2026-12-26 05:45（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：改用多軌時間軸的資料
// 分析核心共用型別。時間一律 ms（整數）、來源時間軸。
// 伺服器（/v1/transcribe）回的是秒，經 normalize.ts 轉成這裡的形狀。

export interface Word {
  id: number;
  segId: number;
  /** 原字（含 Whisper 黏在字尾的標點）。 */
  text: string;
  /** NFKC + 小寫 + 去標點 / 空白（規則比對用）。 */
  norm: string;
  startMs: number;
  endMs: number;
  /** 字級信心 0–1。 */
  prob: number;
}

export interface Segment {
  id: number;
  startMs: number;
  endMs: number;
  text: string;
  avgLogprob: number;
  noSpeechProb: number;
  compressionRatio: number;
  hallucination: boolean;
  wordIds: number[];
}

export interface Sentence {
  id: number;
  wordIds: number[];
  startMs: number;
  endMs: number;
  endsWithQuestion: boolean;
}

export interface VadRegion {
  startMs: number;
  endMs: number;
}

/** 100 ms hop 的響度視窗（本機 ebur128）。 */
export interface LoudnessWindow {
  tMs: number;
  momentary: number;
  shortTerm: number;
  rmsDb: number;
}

export interface Transcript {
  words: Word[];
  segments: Segment[];
  sentences: Sentence[];
  vad: VadRegion[];
  durationMs: number;
  language: string;
  model: string;
}

/** 標記：貼在來源的某個時間點，內容移動時跟著走。 */
export interface Marker {
  id: string;
  /** 來源時間（毫秒）。 */
  ms: number;
  title: string;
  note?: string;
  /** 顏色編號（tracks/colors.ts）；沒有就用第一個。 */
  color?: number;
}

export function markerId(ms: number): string {
  return `mk:${Math.round(ms)}:${Math.random().toString(36).slice(2, 7)}`;
}

