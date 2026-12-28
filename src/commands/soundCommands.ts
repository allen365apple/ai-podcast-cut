// 最後更新：2026-12-28 17:54（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：效果面板補上噪音樣本、換一段時量測值跟著更新、效果的圖示改成 fx
import { AudioWaveform, SlidersVertical } from "lucide-react";
import { autoSound } from "../sound/tune";
import { useSoundPanel, type PanelTab } from "../store/soundPanel";
import { FxIcon } from "../ui/icons";
import { needsMedia } from "./guards";
import type { Command } from "./types";

const shown = (tab: PanelTab): boolean => {
  const s = useSoundPanel.getState();
  return s.open && s.tab === tab;
};

/** 右邊的面板：「聲音」管整集（降噪、壓縮器、EQ、響度），「效果」管選的這一段。 */
export const SOUND_COMMANDS: Command[] = [
  {
    id: "view.sound",
    title: "聲音",
    group: "view",
    section: "側欄",
    icon: SlidersVertical,
    keywords: ["denoise", "compressor", "eq", "loudness", "降噪", "壓縮器", "均衡器", "響度", "增益", "修聲"],
    checked: () => shown("sound"),
    enabled: needsMedia,
    run: () => useSoundPanel.getState().toggle("sound"),
  },
  {
    id: "view.effects",
    title: "效果",
    group: "view",
    section: "側欄",
    icon: FxIcon,
    keywords: ["effect", "fx", "repair", "gain", "降噪", "去爆音", "音量", "修復", "回音", "殘響", "等化"],
    checked: () => shown("effect"),
    enabled: needsMedia,
    run: () => useSoundPanel.getState().toggle("effect"),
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
