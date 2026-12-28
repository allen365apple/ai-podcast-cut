// 最後更新：2026-12-28 21:48（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：媒體、逐字稿、章節、聲音／效果、時間軸五塊都可以拖曳換位置或浮動
import { useMemo, type ReactNode } from "react";
import SoundPanel from "../sound/panel/SoundPanel";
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
const PANELS: Record<PanelId, ReactNode> = { media: <Sidebar />, transcript: <MainArea />, chapters: <ChaptersPanel />, tools: <SoundPanel />, timeline: <Workspace /> };

/**
 * 整個介面：工具列，下面是媒體、逐字稿、章節、聲音／效果、時間軸五塊。
 * 每一塊都可以抓著標題那一列拖到別的位置，或浮著（位置怎麼算在 store/dock.ts）。
 * 預設跟以前一樣：上排媒體｜逐字稿｜章節，下排時間軸，聲音在最右邊。
 */
export default function ProShell() {
  const hasMedia = useProject((s) => !!s.activeMediaId);
  const chapters = useUi((s) => s.railOpen) && hasMedia;
  const tools = useSoundPanel((s) => s.open) && hasMedia;
  const shown = useMemo(() => new Set<PanelId>(["media", "transcript", ...(hasMedia ? (["timeline"] as const) : []), ...(chapters ? (["chapters"] as const) : []), ...(tools ? (["tools"] as const) : [])]), [hasMedia, chapters, tools]);

  return (
    <>
      <Toolbar />
      <SetupBanner />
      <DockLayout shown={shown} panels={PANELS} />
    </>
  );
}
