// 最後更新：2026-12-29 07:42（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：效果自己一塊面板
import { useMemo, type ReactNode } from "react";
import AiPanel from "../assistant/AiPanel";
import SoundPanel, { EffectsPanel } from "../sound/panel/SoundPanel";
import type { PanelId } from "../store/dock";
import { useProject } from "../store/project";
import { useSoundPanel } from "../store/soundPanel";
import { useUi } from "../store/ui";
import ChaptersPanel from "./ChaptersPanel";
import { DockLayout } from "./DockPanel";
import MainArea from "./MainArea";
import SetupBanner from "./SetupBanner";
import Sidebar from "./Sidebar";
import Toolbar from "./Toolbar";
import Workspace from "./Workspace";

// 每一塊固定是同一個元素：拉寬度、拖別塊的時候不會跟著重畫
const PANELS: Record<PanelId, ReactNode> = { media: <Sidebar />, transcript: <MainArea />, chapters: <ChaptersPanel />, tools: <SoundPanel />, effects: <EffectsPanel />, timeline: <Workspace />, ai: <AiPanel /> };

/**
 * 整個介面：工具列，下面是媒體、逐字稿、章節、聲音、效果、時間軸、AI 對話七塊。
 * 每一塊都可以抓著標題那一列拖到別的位置，或浮著（位置怎麼算在 store/dock.ts）。
 * 預設：上排媒體｜逐字稿｜章節，下排時間軸，聲音、效果和 AI 對話在最右邊（聲音和效果疊在同一欄，用分頁切換）。
 */
export default function ProShell() {
  const hasMedia = useProject((s) => !!s.activeMediaId);
  const chapters = useUi((s) => s.railOpen) && hasMedia;
  const tools = useSoundPanel((s) => s.sound) && hasMedia;
  const effects = useSoundPanel((s) => s.effect) && hasMedia;
  // AI 對話還沒開錄音也能開：第一次用的人要先在這裡接上自己的 AI
  const ai = useUi((s) => s.aiOpen);
  const shown = useMemo(
    () => new Set<PanelId>(["media", "transcript", ...(hasMedia ? (["timeline"] as const) : []), ...(chapters ? (["chapters"] as const) : []), ...(tools ? (["tools"] as const) : []), ...(effects ? (["effects"] as const) : []), ...(ai ? (["ai"] as const) : [])]),
    [hasMedia, chapters, tools, effects, ai],
  );

  return (
    <>
      <Toolbar />
      <SetupBanner />
      <DockLayout shown={shown} panels={PANELS} />
    </>
  );
}
