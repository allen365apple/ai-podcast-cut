// 最後更新：2026-12-28 21:17（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：章節與聲音／效果改用同一套可拖曳停靠的外框
import SoundPanel from "../sound/panel/SoundPanel";
import type { Dock, PanelId } from "../store/dock";
import { useProject } from "../store/project";
import { useSoundPanel } from "../store/soundPanel";
import { useUi } from "../store/ui";
import ChaptersPanel from "./ChaptersPanel";
import { DockSlot, DropPreview } from "./DockPanel";
import MainArea from "./MainArea";
import SetupBanner from "./SetupBanner";
import Sidebar from "./Sidebar";
import Splitter from "./Splitter";
import Toolbar from "./Toolbar";
import Workspace from "./Workspace";
import { useResizable } from "./useResizable";

/**
 * 整個介面：工具列 · [媒體 | 逐字稿 | 上半部的面板] · 播放列與時間軸。
 * 章節、聲音／效果可以拖：停在最左或最右（佔滿高度）、逐字稿右邊（只佔上半部），或浮著。
 * 預設章節在逐字稿右邊，聲音在最右邊。
 */
export default function ProShell() {
  const hasMedia = useProject((s) => !!s.activeMediaId);
  const sidebar = useResizable({ storageKey: "aicut:sidebarW", initial: 240, min: 180, max: () => window.innerWidth * 0.4, axis: "x" });
  const showChapters = useUi((s) => s.railOpen) && hasMedia;
  const showTools = useSoundPanel((s) => s.open) && hasMedia;
  const render = (id: PanelId, at: Dock) => (id === "chapters" ? showChapters && <ChaptersPanel at={at} /> : showTools && <SoundPanel at={at} />);

  return (
    <>
      <Toolbar />
      <SetupBanner />
      <div className="flex min-h-0 flex-1" data-dock-all>
        <DockSlot zone="left" render={render} />
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="flex min-h-0 flex-1 overflow-hidden" data-dock-row>
            <Sidebar width={sidebar.size} />
            <Splitter axis="x" onPointerDown={sidebar.onPointerDown} />
            <MainArea />
            <DockSlot zone="inner" render={render} />
          </div>
          <Workspace />
        </div>
        <DockSlot zone="right" render={render} />
      </div>
      <DockSlot zone="float" render={render} />
      <DropPreview />
    </>
  );
}
