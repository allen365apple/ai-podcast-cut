// 最後更新：2026-12-26 06:24（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：選取列加章節顏色
import { useMemo, useState } from "react";
import { ArchiveRestore, Crop, Palette, Play, Scissors, Share2, Square, TrendingDown, TrendingUp, VolumeX, X, ZoomIn } from "lucide-react";
import { pause, playRange } from "../engine/player";
import { useT } from "../i18n";
import { openDialog } from "../store/dialogs";
import { usePlayback } from "../store/playback";
import { useProject } from "../store/project";
import { activeRange, selectedClips, useTimeline } from "../store/timeline";
import { formatMs } from "../time";
import { useDerived } from "../tracks/current";
import { lenOf } from "../tracks/model";
import { IconButton } from "../ui/index";
import { deleteSelected, fadeSelected, keepOnly, muteSelected, restoreSelected, selectedSource, selectionHasCut } from "./actions";
import { chapterColorItems } from "./chapterMenu";
import WaveContextMenu from "./WaveContextMenu";

const Line = () => <span className="w-px h-4 bg-fg/10 mx-0.5" aria-hidden />;

/** 時間軸工具列中間的選取動作，選了東西才出現。所有動作也在右鍵選單與快捷鍵。 */
export default function SelectionBar() {
  const t = useT();
  const mediaId = useProject((s) => s.activeMediaId);
  const d = useDerived(mediaId);
  const clips = useTimeline((s) => s.clips);
  const range = useTimeline((s) => s.range);
  const words = useTimeline((s) => s.words);
  const zoomToSelection = useTimeline((s) => s.zoomToSelection);
  const clearSelection = useTimeline((s) => s.clearSelection);
  const preview = usePlayback((s) => s.preview);
  const playing = usePlayback((s) => s.playing);
  // d 也是「剪輯變了」的訊號
  const sel = useMemo(() => {
    const picked = selectedClips(clips);
    const r = activeRange({ clips, range, words, gap: null });
    return { r, picked, voice: selectedSource().length > 0, cut: selectionHasCut(), muted: picked.length > 0 && picked.every((c) => c.muted), len: picked.length ? picked.reduce((sum, c) => sum + lenOf(c), 0) : r ? r.endMs - r.startMs : 0 };
  }, [clips, range, words, d]); // eslint-disable-line react-hooks/exhaustive-deps
  const { r, picked, cut, len } = sel;
  const [colors, setColors] = useState<{ x: number; y: number } | null>(null);
  if (!mediaId || !(picked.length || range || words)) return null;
  const here = playing && !!preview && !!r && preview.startMs === r.startMs && preview.endMs === r.endMs;

  return (
    <div className="flex h-7 min-w-0 items-center gap-0.5 overflow-hidden rounded-md bg-fg/5 pl-2 text-xs whitespace-nowrap" data-testid="selection-bar">
      <span className="mono text-fg/70 tabular-nums mr-1" title={t("選取範圍 · 長度")}>
        {picked.length ? t("{n} 段", { n: picked.length }) : r ? `${formatMs(r.startMs, { millis: false })}–${formatMs(r.endMs, { millis: false })}` : t("已剪掉")}
        {len > 0 && <span className="text-accent ml-1.5">{len < 60_000 ? `${(len / 1000).toFixed(2)}s` : formatMs(len, { millis: false })}</span>}
      </span>
      {r && <IconButton icon={here ? Square : Play} label={here ? t("停止") : t("播放選取（Alt+/）")} active={here} onClick={() => (here ? pause() : playRange(r.startMs, r.endMs))} />}
      <Line />
      {r && <IconButton icon={Scissors} label={t("剪掉這段（Delete）")} className="text-danger" onClick={() => void deleteSelected()} data-cmd="edit.cut" />}
      {sel.voice && (
        <IconButton
          icon={Palette}
          label={t("章節顏色（C）")}
          data-cmd="edit.chapter.color"
          onClick={(e) => {
            const b = e.currentTarget.getBoundingClientRect();
            setColors({ x: b.left, y: b.bottom + 4 });
          }}
        />
      )}
      {colors && <WaveContextMenu {...colors} items={chapterColorItems()} onClose={() => setColors(null)} />}
      {cut && <IconButton icon={ArchiveRestore} label={t("放回來（R）")} onClick={() => void restoreSelected()} data-cmd="edit.restore" />}
      {r && (
        <>
          <IconButton icon={Crop} label={t("只保留這段（其他剪掉）")} onClick={() => void keepOnly()} data-cmd="edit.keepOnly" />
          <IconButton icon={Share2} label={t("只輸出這一段")} onClick={() => openDialog("render", { range: r })} />
          <Line />
          <IconButton icon={VolumeX} label={sel.muted ? t("取消靜音") : t("靜音這段")} active={sel.muted} onClick={() => void muteSelected()} />
          <IconButton icon={TrendingUp} label={t("淡入")} active={picked.length > 0 && !!picked[0].fadeInMs} onClick={() => void fadeSelected("in")} />
          <IconButton icon={TrendingDown} label={t("淡出")} active={picked.length > 0 && !!picked[picked.length - 1].fadeOutMs} onClick={() => void fadeSelected("out")} />
          <Line />
          <IconButton icon={ZoomIn} label={t("縮放到選取（Z）")} onClick={zoomToSelection} />
        </>
      )}
      <IconButton icon={X} label={t("清除選取（Esc）")} onClick={clearSelection} />
    </div>
  );
}
