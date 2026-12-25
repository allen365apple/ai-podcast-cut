// 最後更新：2026-12-26 07:54（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：聲音面板與自動調整的指令
import { AudioWaveform, SlidersVertical } from "lucide-react";
import { autoSound } from "../sound/tune";
import { useSoundPanel } from "../store/soundPanel";
import { needsMedia } from "./guards";
import type { Command } from "./types";

/** 聲音面板：降噪、壓縮器、EQ、響度。 */
export const SOUND_COMMANDS: Command[] = [
  {
    id: "view.sound",
    title: "聲音",
    group: "view",
    section: "側欄",
    icon: SlidersVertical,
    keywords: ["denoise", "compressor", "eq", "loudness", "降噪", "壓縮器", "均衡器", "響度", "增益", "修聲"],
    checked: () => useSoundPanel.getState().open,
    enabled: needsMedia,
    run: () => useSoundPanel.getState().toggle(),
  },
  {
    id: "repair.sound",
    title: "自動調整聲音",
    group: "repair",
    section: "整集",
    icon: AudioWaveform,
    keywords: ["denoise", "mastering", "降噪", "修聲"],
    enabled: needsMedia,
    run: autoSound,
  },
];
