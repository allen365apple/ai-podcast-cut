// 最後更新：2026-12-25 22:20（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：波形工作區移到視窗底部，這裡只留逐字稿
import ReviewMode from "../decisions/ReviewMode";
import PreviewBar from "../preview/PreviewBar";
import { useDecisions } from "../store/decisions";
import { selectActiveMedia, useProject } from "../store/project";
import { useTranscript } from "../store/transcript";
import StartScreen from "./StartScreen";
import TranscriptArea from "./TranscriptArea";

/**
 * 專業模式的中央區：逐字稿 + 預覽列 / 審核模式。
 * 波形工作區在 ProShell 的底部（跟 DaVinci Resolve 一樣橫跨整個視窗）。
 */
export default function MainArea() {
  const active = useProject(selectActiveMedia);
  const mediaId = active?.id ?? null;
  const hasTranscript = useTranscript((s) => (mediaId ? !!s.byMedia[mediaId] : false));
  const reviewing = useDecisions((s) => s.reviewing);
  const setReviewing = useDecisions((s) => s.setReviewing);

  return (
    <div className="flex-1 min-w-0 min-h-0 flex flex-col bg-app">
      {!active ? (
        <StartScreen variant="pro" />
      ) : (
        <>
          <TranscriptArea variant="pro" />
          {mediaId && hasTranscript && !reviewing && <PreviewBar mediaId={mediaId} />}
          {reviewing && mediaId && <ReviewMode mediaId={mediaId} onExit={() => setReviewing(false)} />}
        </>
      )}
    </div>
  );
}
