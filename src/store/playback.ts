// 最後更新：2026-12-26 05:45（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：播放位置一律是剪完之後的時間
import { create } from "zustand";
import type { CutRange } from "../analysis/cuts";
import { SHUTTLE_STOPPED, type ShuttleState } from "../preview/shuttle";
import { derivedOf } from "../tracks/current";
import { toSrc } from "../tracks/derive";
import { useProject } from "./project";

/** 播放時畫面怎麼跟：不跟、跑到右邊翻一頁、播放線固定在中間。 */
export type FollowMode = "off" | "page" | "center";
const FOLLOW_MODES: FollowMode[] = ["page", "center", "off"];

interface PlaybackStore {
  /** 播放線：剪完之後的第幾毫秒。 */
  outMs: number;
  /** 播放線那裡是主錄音的第幾毫秒。 */
  currentMs: number;
  playing: boolean;
  rate: number;
  followMode: FollowMode;
  /** 只播這一段（剪完之後的時間）。 */
  preview: CutRange | null;
  /** J / K / L 的速度；dir 0 = 一般播放。 */
  shuttle: ShuttleState;
  /** 聲音還在準備（第一次打開 mp3 這類檔案要先解開）。 */
  preparing: boolean;
  /** 使用者自己跳了幾次位置。播放經過剪掉的地方不算，畫面靠這個分辨。 */
  jumps: number;
  setAt: (outMs: number) => void;
  cycleFollow: () => void;
}

export const usePlayback = create<PlaybackStore>((set) => ({
  outMs: 0,
  currentMs: 0,
  playing: false,
  rate: 1,
  followMode: "page",
  preview: null,
  shuttle: SHUTTLE_STOPPED,
  preparing: false,
  jumps: 0,
  setAt: (outMs) => {
    const id = useProject.getState().activeMediaId;
    set({ outMs, currentMs: id ? toSrc(derivedOf(id), outMs) : outMs });
  },
  cycleFollow: () => set((s) => ({ followMode: FOLLOW_MODES[(FOLLOW_MODES.indexOf(s.followMode) + 1) % FOLLOW_MODES.length] })),
}));
