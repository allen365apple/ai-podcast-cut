// 最後更新：2026-12-28 21:48（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：媒體、逐字稿、章節、聲音／效果、時間軸五塊都可以拖曳換位置或浮動
import { selectActiveMedia, useProject } from "../store/project";
import StartScreen from "./StartScreen";
import TranscriptArea from "./TranscriptArea";

/** 逐字稿那一塊；還沒開音檔時是開始畫面。 */
export default function MainArea() {
  const active = useProject(selectActiveMedia);
  return <div className="flex-1 min-w-0 min-h-0 flex flex-col bg-app">{active ? <TranscriptArea /> : <StartScreen variant="pro" />}</div>;
}
