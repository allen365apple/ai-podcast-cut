// 最後更新：2026-12-29 07:42（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：聲音、效果各自一塊：被別的分頁蓋住時按一下是翻到前面
import { AudioWaveform, SlidersVertical } from "lucide-react";
import { autoSound } from "../sound/tune";
import { flipPanel, inFront } from "../store/dock";
import { useSoundPanel, type PanelTab } from "../store/soundPanel";
import { FxIcon } from "../ui/icons";
import { needsMedia } from "./guards";
import type { Command } from "./types";

const dockId = (tab: PanelTab) => (tab === "effect" ? "effects" : "tools");
/** 開著，而且沒被同一欄別的分頁蓋住。 */
const shown = (tab: PanelTab): boolean => inFront(dockId(tab), useSoundPanel.getState()[tab]);
/** 關著就打開；被蓋住就翻到前面；已經在前面才關掉。 */
const flip = (tab: PanelTab) => flipPanel(dockId(tab), useSoundPanel.getState()[tab], (on) => (on ? useSoundPanel.getState().show(tab) : useSoundPanel.getState().hide(tab)));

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
    run: () => flip("sound"),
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
    run: () => flip("effect"),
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
