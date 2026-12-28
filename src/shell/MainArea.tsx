// 最後更新：2026-12-28 21:17（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：章節與聲音／效果改用同一套可拖曳停靠的外框
import { selectActiveMedia, useProject } from "../store/project";
import StartScreen from "./StartScreen";
import TranscriptArea from "./TranscriptArea";

/** 中央區：逐字稿。波形工作區在 ProShell 的底部（跟 DaVinci Resolve 一樣橫跨整個視窗）。 */
export default function MainArea() {
  const active = useProject(selectActiveMedia);
  return <div className="flex-1 min-w-0 min-h-0 flex flex-col bg-app" data-dock-main>{active ? <TranscriptArea /> : <StartScreen variant="pro" />}</div>;
}
