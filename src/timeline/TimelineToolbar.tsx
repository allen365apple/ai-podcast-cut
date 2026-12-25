// 最後更新：2026-12-26 04:20（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：時間軸工具列與縮放拉桿
import { Trash2, ZoomIn, ZoomOut, Maximize2 } from "lucide-react";
import { commandLabel } from "../commands/menuModel";
import { command, runCommand, useCommandTick } from "../commands/registry";
import { formatShortcut } from "../commands/shortcut";
import { useT } from "../i18n";
import SnapMenu from "../preview/SnapMenu";
import { MAX_PX_PER_SEC, pxPerSecOf, useTimeline } from "../store/timeline";
import { IconButton, Slider } from "../ui/index";

/** 縮放拉桿的刻度。比例差到上千倍，用對數才會每一格感覺一樣大。 */
const STEPS = 100;

const Line = () => <span className="mx-1.5 h-4 w-px bg-fg/10" aria-hidden />;

/** 時間軸上方的工具列：左邊是動作，右邊是吸附與縮放。 */
export default function TimelineToolbar() {
  const t = useT();
  useCommandTick();
  const px = useTimeline(pxPerSecOf);
  const fitted = useTimeline((s) => s.pxPerSec === null);
  const fitPx = useTimeline((s) => s.fitPxPerSec);
  const beatGrid = useTimeline((s) => s.beatGrid);
  const zoomBy = useTimeline((s) => s.zoomBy);
  const setPxPerSec = useTimeline((s) => s.setPxPerSec);
  const fit = useTimeline((s) => s.fit);
  const range = Math.log(MAX_PX_PER_SEC / fitPx);

  const button = (id: string, icon = command(id)?.icon) => {
    const c = command(id);
    if (!c || !icon) return null;
    const en = c.enabled();
    const label = `${commandLabel(c)}${c.shortcuts?.length ? `（${formatShortcut(c.shortcuts[0])}）` : ""}${en.ok ? "" : `\n${t(en.why)}`}`;
    return <IconButton icon={icon} label={label} disabled={!en.ok} data-cmd={id} onClick={() => void runCommand(id, "toolbar")} />;
  };

  return (
    <div className="flex h-9 shrink-0 items-center gap-0.5 border-b border-fg/10 bg-panel px-2" data-testid="timeline-toolbar">
      {button("edit.undo")}
      {button("edit.redo")}
      <Line />
      {button("edit.blade")}
      {button("edit.cut", Trash2)}
      <span className="flex-1" />
      <SnapMenu hasGrid={!!beatGrid} />
      <Line />
      <IconButton icon={ZoomOut} label={`${t("縮小")}（${formatShortcut("Ctrl+-")}）`} onClick={() => zoomBy(0.8)} disabled={fitted} />
      <Slider
        label={t("時間軸縮放")}
        min={0}
        max={STEPS}
        value={range > 0 ? (Math.log(px / fitPx) / range) * STEPS : 0}
        step={0.5}
        onChange={(v) => setPxPerSec(fitPx * Math.exp((v / STEPS) * range))}
      />
      <IconButton icon={ZoomIn} label={`${t("放大")}（${formatShortcut("Ctrl+=")}）`} onClick={() => zoomBy(1.25)} />
      <IconButton icon={Maximize2} label={`${t("符合畫面")}（${formatShortcut("Shift+Z")}）`} active={fitted} onClick={fit} />
    </div>
  );
}
