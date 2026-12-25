// 最後更新：2026-12-26 03:20（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：選取的可以是片段，也可以是一段範圍
import { useMemo } from "react";
import { ArchiveRestore, Crop, Play, Scissors, Share2, Square, TrendingDown, TrendingUp, VolumeX, X, ZoomIn } from "lucide-react";
import { coverage } from "../analysis/cuts";
import { deleteKey } from "../commands/appActions";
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
import { pickClips, solidRange, toOut } from "./axis";
import { keepOnlyClips } from "./clipActions";
import { addEffectOnSelection, clearSelection, cutsOf, keepOnlySelection, restoreSelection } from "./selectionActions";

/**
 * 浮在時間軸右下的選取動作列，選了片段或一段範圍才出現。時間都是剪完之後的。
 * 跳著選的片段不是一個範圍，只能剪掉或只保留。所有動作也在右鍵選單與快捷鍵。
 */
export default function SelectionBar({ variant = "pro" }: { variant?: UiMode }) {
  const t = useT();
  const simple = variant === "simple";
  const selection = useTimeline((s) => s.selection);
  const clips = useTimeline((s) => s.clips);
  const axis = useTimeline((s) => s.axis);
  const zoomToSelection = useTimeline((s) => s.zoomToSelection);
  const preview = usePlayback((s) => s.preview);
  const playing = usePlayback((s) => s.playing);
  const mediaId = useProject((s) => s.activeMediaId);
  useDecisions((s) => (mediaId ? s.candidates[mediaId] : undefined));
  const picked = useMemo(() => pickClips(axis, clips), [axis, clips]);
  const range = selection ?? solidRange(axis, picked);
  if (!mediaId || (!selection && !picked.length)) return null;
  const isPlayingSel = playing && !!preview && !!range && preview.startMs === range.startMs && preview.endMs === range.endMs;
  const from = range ? toOut(axis, range.startMs) : 0;
  const to = range ? Math.max(from, toOut(axis, range.endMs, "prev")) : 0;
  const len = range ? to - from : picked.reduce((sum, i) => sum + axis.keeps[i].outEndMs - axis.keeps[i].outStartMs, 0);
  const cut = range ? coverage(cutsOf(mediaId), range) : 0;

  return (
    <div className="absolute bottom-2 right-3 z-20 flex items-center gap-0.5 pl-2 pr-1 h-8 rounded-md bg-elevated/95 border border-fg/10 shadow-e2 text-xs whitespace-nowrap" data-testid="selection-bar">
      <span className="mono text-fg/70 tabular-nums mr-1" title={t("選取範圍 · 長度")}>
        {selection ? `${formatMs(from, { millis: false })}–${formatMs(to, { millis: false })}` : t("{n} 段", { n: picked.length })}
        <span className="text-accent ml-1.5">{len < 60_000 ? `${(len / 1000).toFixed(2)}s` : formatMs(len, { millis: false })}</span>
      </span>
      {range && (
        <IconButton
          icon={isPlayingSel ? Square : Play}
          label={isPlayingSel ? t("停止") : t("播放選取（Alt+/）")}
          active={isPlayingSel}
          onClick={() => (isPlayingSel ? stopRange() : playRange(range.startMs, range.endMs, { skip: true }))}
        />
      )}
      <span className="w-px h-4 bg-fg/10 mx-0.5" aria-hidden />
      {cut < 0.999 && <IconButton icon={Scissors} label={t("剪掉這段（Delete）")} className="text-danger" onClick={deleteKey} data-cmd="edit.cut" />}
      {cut > 0 && <IconButton icon={ArchiveRestore} label={t("放回來（R）")} onClick={() => void restoreSelection()} data-cmd="edit.restore" />}
      <IconButton icon={Crop} label={t("只保留這段（頭尾剪掉）")} onClick={() => void (clips.length ? keepOnlyClips() : keepOnlySelection())} data-cmd="edit.keepOnly" />
      {!simple && range && (
        <>
          <IconButton icon={Share2} label={t("只輸出這一段")} onClick={() => openDialog("render", { range: { startMs: range.startMs, endMs: range.endMs }, reel: null, reelBed: null })} />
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
