// 最後更新：2026-12-26 00:39（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：加上「放回來」，拿掉循環與精華
import { ArchiveRestore, Crop, Play, Scissors, Share2, Square, TrendingDown, TrendingUp, VolumeX, X, ZoomIn } from "lucide-react";
import { coverage } from "../analysis/cuts";
import { useT } from "../i18n";
import { playRange, stopRange } from "../preview/playerRef";
import { useDecisions } from "../store/decisions";
import { openDialog } from "../store/dialogs";
import { usePlayback } from "../store/playback";
import { useProject } from "../store/project";
import { useTimeline } from "../store/timeline";
import type { UiMode } from "../store/ui";
import { formatMs } from "../time";
import { IconButton } from "../ui/index";
import { addEffectOnSelection, clearSelection, cutsOf, cutSelection, keepOnlySelection, restoreSelection } from "./selectionActions";

/**
 * 浮在時間軸右下的選取動作列：範圍 / 長度、播放、剪掉或放回來、只保留、只輸出、靜音、淡入 / 淡出、縮放到選取、清除。
 * 沒有選取時不渲染。所有動作也在右鍵選單與快捷鍵。
 */
export default function SelectionBar({ variant = "pro" }: { variant?: UiMode }) {
  const t = useT();
  const simple = variant === "simple";
  const selection = useTimeline((s) => s.selection);
  const zoomToSelection = useTimeline((s) => s.zoomToSelection);
  const preview = usePlayback((s) => s.preview);
  const playing = usePlayback((s) => s.playing);
  const mediaId = useProject((s) => s.activeMediaId);
  useDecisions((s) => (mediaId ? s.candidates[mediaId] : undefined));
  if (!selection || !mediaId) return null;
  const isPlayingSel = playing && !!preview && preview.startMs === selection.startMs && preview.endMs === selection.endMs;
  const len = selection.endMs - selection.startMs;
  const cut = coverage(cutsOf(mediaId), selection);

  return (
    <div className="absolute bottom-2 right-3 z-20 flex items-center gap-0.5 pl-2 pr-1 h-8 rounded-md bg-elevated/95 border border-fg/10 shadow-e2 text-xs whitespace-nowrap" data-testid="selection-bar">
      <span className="mono text-fg/70 tabular-nums mr-1" title={t("選取範圍 · 長度")}>
        {formatMs(selection.startMs, { millis: false })}–{formatMs(selection.endMs, { millis: false })}
        <span className="text-accent ml-1.5">{(len / 1000).toFixed(2)}s</span>
      </span>
      <IconButton
        icon={isPlayingSel ? Square : Play}
        label={isPlayingSel ? t("停止") : t("播放選取（Alt+/）")}
        active={isPlayingSel}
        onClick={() => (isPlayingSel ? stopRange() : playRange(selection.startMs, selection.endMs, { skip: true }))}
      />
      <span className="w-px h-4 bg-fg/10 mx-0.5" aria-hidden />
      {cut < 0.999 && <IconButton icon={Scissors} label={t("剪掉這段（Delete）")} className="text-danger" onClick={() => void cutSelection()} data-cmd="edit.cut" />}
      {cut > 0 && <IconButton icon={ArchiveRestore} label={t("放回來（R）")} onClick={() => void restoreSelection()} data-cmd="edit.restore" />}
      <IconButton icon={Crop} label={t("只保留這段（頭尾剪掉）")} onClick={() => void keepOnlySelection()} data-cmd="edit.keepOnly" />
      {!simple && (
        <>
          <IconButton icon={Share2} label={t("只輸出這一段")} onClick={() => openDialog("render", { range: { startMs: selection.startMs, endMs: selection.endMs }, reel: null, reelBed: null })} />
          <span className="w-px h-4 bg-fg/10 mx-0.5" aria-hidden />
          <IconButton icon={VolumeX} label={t("靜音這段")} onClick={() => addEffectOnSelection("mute")} />
          <IconButton icon={TrendingUp} label={t("淡入")} onClick={() => addEffectOnSelection("fade_in")} />
          <IconButton icon={TrendingDown} label={t("淡出")} onClick={() => addEffectOnSelection("fade_out")} />
          <span className="w-px h-4 bg-fg/10 mx-0.5" aria-hidden />
          <IconButton icon={ZoomIn} label={t("縮放到選取（Z）")} onClick={zoomToSelection} />
        </>
      )}
      <IconButton icon={X} label={t("清除選取（Esc）")} onClick={clearSelection} />
    </div>
  );
}
