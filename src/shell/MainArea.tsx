// 最後更新：2026-12-26 00:39（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：只留逐字稿
import { selectActiveMedia, useProject } from "../store/project";
import StartScreen from "./StartScreen";
import TranscriptArea from "./TranscriptArea";

/** 中央區：逐字稿。波形工作區在 ProShell 的底部（跟 DaVinci Resolve 一樣橫跨整個視窗）。 */
export default function MainArea() {
  const active = useProject(selectActiveMedia);
  return <div className="flex-1 min-w-0 min-h-0 flex flex-col bg-app">{active ? <TranscriptArea /> : <StartScreen variant="pro" />}</div>;
}
