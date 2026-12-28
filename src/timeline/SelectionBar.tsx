// 最後更新：2026-12-29 00:18（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：拿掉跟播放鍵重複的「播放選取」（右鍵和 ⌥/ 還在）；「只輸出這一段」換成存成檔案的圖示
import { useMemo } from "react";
import { ArchiveRestore, FileDown, TrendingDown, TrendingUp, VolumeX, X, ZoomIn } from "lucide-react";
import { useT } from "../i18n";
import { openDialog } from "../store/dialogs";
import { useProject } from "../store/project";
import { activeRange, selectedClips, useTimeline } from "../store/timeline";
import { formatMs } from "../time";
import { useDerived } from "../tracks/current";
import { lenOf } from "../tracks/model";
import { IconButton } from "../ui/index";
import { fadeSelected, muteSelected, restoreSelected, selectionHasCut } from "./actions";

export const Line = () => <span className="mx-1.5 h-4 w-px shrink-0 bg-fg/10" aria-hidden />;

/**
 * 接在工具列左邊那排後面，選了東西才出現。剪掉、上色、播放旁邊本來就有，這裡不重複
 * （只播選的這段：右鍵選單或 ⌥/）。
 * 長度放最後面：它的寬度會變，放前面會把按鈕推來推去。
 */
export default function SelectionBar() {
  const t = useT();
  const mediaId = useProject((s) => s.activeMediaId);
  const d = useDerived(mediaId);
  const clips = useTimeline((s) => s.clips);
  const range = useTimeline((s) => s.range);
  const words = useTimeline((s) => s.words);
  const zoomToSelection = useTimeline((s) => s.zoomToSelection);
  const clearSelection = useTimeline((s) => s.clearSelection);
  // d 也是「剪輯變了」的訊號
  const sel = useMemo(() => {
    const picked = selectedClips(clips);
    const r = activeRange({ clips, range, words, gap: null });
    return { r, picked, cut: selectionHasCut(), muted: picked.length > 0 && picked.every((c) => c.muted), len: picked.length ? picked.reduce((sum, c) => sum + lenOf(c), 0) : r ? r.endMs - r.startMs : 0 };
  }, [clips, range, words, d]); // eslint-disable-line react-hooks/exhaustive-deps
  const { r, picked, cut, len } = sel;
  if (!mediaId || !(picked.length || range || words)) return null;

  return (
    <div className="flex min-w-0 items-center gap-0.5 overflow-hidden text-xs whitespace-nowrap" data-testid="selection-bar">
      <Line />
      {r && (
        <>
          <IconButton icon={VolumeX} label={sel.muted ? t("取消靜音") : t("靜音這段")} active={sel.muted} onClick={() => void muteSelected()} />
          <IconButton icon={TrendingUp} label={t("淡入")} active={picked.length > 0 && !!picked[0].fadeInMs} onClick={() => void fadeSelected("in")} />
          <IconButton icon={TrendingDown} label={t("淡出")} active={picked.length > 0 && !!picked[picked.length - 1].fadeOutMs} onClick={() => void fadeSelected("out")} />
          <IconButton icon={FileDown} label={`${t("只輸出這一段")}\n${t("把選的這段單獨存成一個檔（原檔不動）")}`} onClick={() => openDialog("render", { range: r })} />
          <IconButton icon={ZoomIn} label={t("縮放到選取（Z）")} onClick={zoomToSelection} />
        </>
      )}
      {cut && <IconButton icon={ArchiveRestore} label={t("放回來（R）")} onClick={() => void restoreSelected()} data-cmd="edit.restore" />}
      <span className="mono ml-2 text-fg/70 tabular-nums" title={t("選取範圍 · 長度")}>
        {picked.length ? t("{n} 段", { n: picked.length }) : r ? `${formatMs(r.startMs, { millis: false })}–${formatMs(r.endMs, { millis: false })}` : t("已剪掉")}
        {len > 0 && <span className="ml-1.5 text-accent">{len < 60_000 ? `${(len / 1000).toFixed(2)}s` : formatMs(len, { millis: false })}</span>}
      </span>
      <IconButton icon={X} label={t("清除選取（Esc）")} onClick={clearSelection} />
    </div>
  );
}
