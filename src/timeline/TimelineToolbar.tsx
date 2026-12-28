// 最後更新：2026-12-28 15:03（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：磁吸、自動接合、縮放、輸出換成比較好認的圖示
import { Maximize2, Minus, Plus, Trash2 } from "lucide-react";
import { commandLabel } from "../commands/menuModel";
import { command, runCommand, useCommandTick } from "../commands/registry";
import { formatShortcut } from "../commands/shortcut";
import { useT } from "../i18n";
import { useEdits } from "../store/edits";
import { MAX_PX_PER_SEC, pxPerSecOf, useTimeline, ZOOM_STEP } from "../store/timeline";
import { IconButton, Slider } from "../ui/index";
import SelectionBar from "./SelectionBar";

/** 縮放拉桿的刻度。比例差到上千倍，用對數才會每一格感覺一樣大。 */
const STEPS = 100;

const Line = () => <span className="mx-1.5 h-4 w-px bg-fg/10" aria-hidden />;

/** 時間軸上方的工具列：左邊是動作，中間是選到的東西能做什麼，右邊是磁吸、自動接合與縮放。 */
export default function TimelineToolbar() {
  const t = useT();
  useCommandTick();
  // 接下來會復原／重做哪一個動作
  const undo = useEdits((s) => s.past[s.past.length - 1]?.label);
  const redo = useEdits((s) => s.future[s.future.length - 1]?.label);
  const px = useTimeline(pxPerSecOf);
  const fitted = useTimeline((s) => s.pxPerSec === null);
  const fitPx = useTimeline((s) => s.fitPxPerSec);
  const zoomBy = useTimeline((s) => s.zoomBy);
  const setPxPerSec = useTimeline((s) => s.setPxPerSec);
  const toggleFit = useTimeline((s) => s.toggleFit);
  const range = Math.log(MAX_PX_PER_SEC / fitPx);

  const button = (id: string, icon = command(id)?.icon) => {
    const c = command(id);
    if (!c || !icon) return null;
    const en = c.enabled();
    const on = c.checked?.();
    const what = id === "edit.undo" ? undo : id === "edit.redo" ? redo : undefined;
    const label = `${commandLabel(c)}${what ? `：${t(what)}` : ""}${c.shortcuts?.length ? `（${formatShortcut(c.shortcuts[0])}）` : ""}${id === "edit.autoJoin" ? `\n${t("刪掉、搬走片段之後，後面自動補上")}` : ""}${en.ok ? "" : `\n${t(en.why)}`}`;
    return <IconButton icon={icon} label={label} disabled={!en.ok} active={on} aria-pressed={on} className={on ? "!bg-accent/15 !text-accent" : ""} data-cmd={id} onClick={() => void runCommand(id, "toolbar")} />;
  };

  return (
    <div className="flex h-9 shrink-0 items-center gap-0.5 border-b border-fg/10 bg-panel px-2" data-testid="timeline-toolbar">
      {button("edit.undo")}
      {button("edit.redo")}
      <Line />
      {button("edit.blade")}
      {button("edit.cut", Trash2)}
      <Line />
      {button("edit.addTrack")}
      {button("edit.chapter")}
      <span className="flex min-w-0 flex-1 justify-center px-2">
        <SelectionBar />
      </span>
      {button("view.snap")}
      {button("edit.autoJoin")}
      <Line />
      <IconButton icon={Minus} label={`${t("縮小")}（${formatShortcut("Ctrl+-")}）`} onClick={() => zoomBy(1 / ZOOM_STEP)} disabled={fitted} />
      <Slider
        label={t("時間軸縮放")}
        min={0}
        max={STEPS}
        value={range > 0 ? (Math.log(px / fitPx) / range) * STEPS : 0}
        step={0.5}
        onChange={(v) => setPxPerSec(fitPx * Math.exp((v / STEPS) * range))}
      />
      <IconButton icon={Plus} label={`${t("放大")}（${formatShortcut("Ctrl+=")}）`} onClick={() => zoomBy(ZOOM_STEP)} />
      <IconButton icon={Maximize2} label={`${fitted ? t("放大到剛才的大小") : t("符合畫面")}（${formatShortcut("Shift+Z")}）`} active={fitted} onClick={toggleFit} />
    </div>
  );
}
