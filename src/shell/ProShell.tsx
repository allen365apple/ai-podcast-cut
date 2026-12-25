// 最後更新：2026-12-26 00:39（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：拿掉右側五個分頁
import MainArea from "./MainArea";
import SetupBanner from "./SetupBanner";
import Sidebar from "./Sidebar";
import Splitter from "./Splitter";
import Toolbar from "./Toolbar";
import Workspace from "./Workspace";
import { useResizable } from "./useResizable";

/** 整個介面：工具列 · [媒體 | 逐字稿] · 播放列與時間軸。 */
export default function ProShell() {
  const sidebar = useResizable({ storageKey: "aicut:sidebarW", initial: 240, min: 180, max: () => window.innerWidth * 0.4, axis: "x" });

  return (
    <>
      <Toolbar />
      <SetupBanner />
      <div className="flex-1 flex min-h-0 overflow-hidden">
        <Sidebar width={sidebar.size} />
        <Splitter axis="x" onPointerDown={sidebar.onPointerDown} />
        <MainArea />
      </div>
      <Workspace variant="pro" />
    </>
  );
}
