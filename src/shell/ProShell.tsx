// 最後更新：2026-12-26 08:01（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：沒調過聲音的節目，播放也跟輸出一樣大聲；響度固定在面板最下面
import SoundPanel, { useSoundWidth } from "../sound/panel/SoundPanel";
import { useProject } from "../store/project";
import { useUi } from "../store/ui";
import ChaptersPanel from "./ChaptersPanel";
import MainArea from "./MainArea";
import SetupBanner from "./SetupBanner";
import Sidebar from "./Sidebar";
import Splitter from "./Splitter";
import Toolbar from "./Toolbar";
import Workspace from "./Workspace";
import { useResizable } from "./useResizable";

/** 整個介面：工具列 · [媒體 | 逐字稿 | 章節] · 播放列與時間軸，聲音面板在最右邊佔滿高度。 */
export default function ProShell() {
  const hasMedia = useProject((s) => !!s.activeMediaId);
  const sidebar = useResizable({ storageKey: "aicut:sidebarW", initial: 240, min: 180, max: () => window.innerWidth * 0.4, axis: "x" });
  const chapters = useResizable({ storageKey: "aicut:chaptersW", initial: 340, min: 240, max: () => window.innerWidth * 0.45, axis: "x", invert: true });
  const sound = useSoundWidth();
  const showChapters = useUi((s) => s.railOpen) && hasMedia;

  return (
    <>
      <Toolbar />
      <SetupBanner />
      <div className="flex min-h-0 flex-1">
        <SoundPanel at="left" size={sound} />
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="flex min-h-0 flex-1 overflow-hidden">
            <Sidebar width={sidebar.size} />
            <Splitter axis="x" onPointerDown={sidebar.onPointerDown} />
            <MainArea />
            {showChapters && (
              <>
                <Splitter axis="x" onPointerDown={chapters.onPointerDown} />
                <ChaptersPanel width={chapters.size} />
              </>
            )}
          </div>
          <Workspace />
        </div>
        <SoundPanel at="right" size={sound} />
      </div>
      <SoundPanel at="float" size={sound} />
    </>
  );
}
