// 最後更新：2026-12-29 06:53（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：有分軌的錄音，工具列多一顆「分軌拆開來修」
import { Maximize2, Minus, Plus, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { commandLabel } from "../commands/menuModel";
import { command, runCommand, useCommandTick } from "../commands/registry";
import { formatShortcut } from "../commands/shortcut";
import { useT } from "../i18n";
import { useEdits } from "../store/edits";
import { useProject } from "../store/project";
import { MAX_PX_PER_SEC, pxPerSecOf, useTimeline, ZOOM_STEP } from "../store/timeline";
import { Icon, IconButton, Slider } from "../ui/index";
import SelectionBar, { Line } from "./SelectionBar";
import { xfadeDrag } from "./xfadeDrag";

/** 縮放拉桿的刻度。比例差到上千倍，用對數才會每一格感覺一樣大。 */
const STEPS = 100;

/** 照指令畫一顆按鈕（名字、快捷鍵、現在能不能按都從指令來）。 */
function useCmdButton() {
  const t = useT();
  useCommandTick();
  // 接下來會復原／重做哪一個動作
  const undo = useEdits((s) => s.past[s.past.length - 1]?.label);
  const redo = useEdits((s) => s.future[s.future.length - 1]?.label);
  return (id: string, icon = command(id)?.icon) => {
    const c = command(id);
    if (!c || !icon) return null;
    const en = c.enabled();
    const on = c.checked?.();
    const what = id === "edit.undo" ? undo : id === "edit.redo" ? redo : undefined;
    const label = `${commandLabel(c)}${what ? `：${t(what)}` : ""}${c.shortcuts?.length ? `（${formatShortcut(c.shortcuts[0])}）` : ""}${id === "edit.autoJoin" ? `\n${t("刪掉、搬走片段之後，後面自動補上")}` : ""}${id === "edit.unlinkLanes" ? `\n${t("開著的時候，在混音或某支麥克風上拖，選到的只有那一條；Delete 只讓那一條在那裡沒聲音。再按一次連回去，改過的留著")}` : ""}${en.ok ? "" : `\n${t(en.why)}`}`;
    return <IconButton icon={icon} label={label} disabled={!en.ok} active={on} aria-pressed={on} className={on ? "!bg-accent/15 !text-accent" : ""} data-cmd={id} onClick={() => void runCommand(id, "toolbar")} />;
  };
}

/** 拖超過這麼多才算拖，不然是按一下。 */
const DRAG_PX = 5;

/**
 * 交叉淡化：按一下加在選著的接點（沒選就是播放線旁邊的接點），或直接把圖示拖到接點上放開。
 * 拖的時候圖示跟著滑鼠走，放得上去的接點在時間軸上亮起來。
 */
function XfadeButton() {
  const t = useT();
  useCommandTick();
  const [ghost, setGhost] = useState<{ x: number; y: number; ok: boolean } | null>(null);
  const dragged = useRef(false);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);
  const c = command("edit.xfade");
  if (!c?.icon) return null;
  const en = c.enabled();

  const press = (e: ReactPointerEvent) => {
    dragged.current = false;
    if (e.button !== 0 || !en.ok) return;
    const move = (ev: PointerEvent) => {
      if (!dragged.current && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < DRAG_PX) return;
      dragged.current = true;
      setGhost({ x: ev.clientX, y: ev.clientY, ok: xfadeDrag("move", ev) });
    };
    const end = (ev?: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key, true);
      stop.current = null;
      setGhost(null);
      if (dragged.current) xfadeDrag(ev ? "drop" : "cancel", ev ?? e);
    };
    const cancel = () => end();
    const key = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      ev.preventDefault();
      ev.stopPropagation();
      end();
    };
    stop.current = cancel;
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key, true);
  };

  const label = `${commandLabel(c)}${c.shortcuts?.length ? `（${formatShortcut(c.shortcuts[0])}）` : ""}\n${en.ok ? t("先點一下接點再按這顆，或直接把它拖到接點上") : t(en.why)}`;
  return (
    <>
      <IconButton
        icon={c.icon}
        label={label}
        disabled={!en.ok}
        data-cmd="edit.xfade"
        className={en.ok ? "cursor-grab touch-none" : ""}
        onPointerDown={press}
        onClick={() => {
          // 拖完在按鈕上放開也會算一次點擊，那一次不算
          if (!dragged.current) void runCommand("edit.xfade", "toolbar");
          dragged.current = false;
        }}
      />
      {ghost &&
        createPortal(
          <span
            data-testid="xfade-ghost"
            className={`pointer-events-none fixed z-[130] grid h-7 w-7 place-items-center rounded border shadow-lg ${ghost.ok ? "border-accent bg-accent text-on-accent" : "border-fg/25 bg-panel text-fg/60"}`}
            style={{ left: ghost.x + 8, top: ghost.y + 8 }}
            aria-hidden
          >
            <Icon icon={c.icon} size={16} />
          </span>,
          document.body,
        )}
    </>
  );
}

/** 剪輯那一組：復原、切、剪掉、交叉淡化、加軌、上色；選了東西就在後面接著長，佔掉剩下的寬度。 */
export function EditTools() {
  const button = useCmdButton();
  const mediaId = useProject((s) => s.activeMediaId);
  // 沒有分軌的錄音用不到「拆開」，不佔位置
  const stems = useEdits((s) => !!(mediaId && s.stems[mediaId]?.list.length));
  return (
    <>
      {button("edit.undo")}
      {button("edit.redo")}
      <Line />
      {button("edit.blade")}
      {button("edit.cut", Trash2)}
      <XfadeButton />
      {stems && button("edit.unlinkLanes")}
      <Line />
      {button("edit.addTrack")}
      {button("edit.chapter")}
      <span className="flex min-w-0 flex-1 pr-2">
        <SelectionBar />
      </span>
    </>
  );
}

/** 看的那一組：磁吸、自動接合與縮放。 */
export function ViewTools() {
  const t = useT();
  const button = useCmdButton();
  const px = useTimeline(pxPerSecOf);
  const fitted = useTimeline((s) => s.pxPerSec === null);
  const fitPx = useTimeline((s) => s.fitPxPerSec);
  const zoomBy = useTimeline((s) => s.zoomBy);
  const setPxPerSec = useTimeline((s) => s.setPxPerSec);
  const toggleFit = useTimeline((s) => s.toggleFit);
  const range = Math.log(MAX_PX_PER_SEC / fitPx);
  return (
    <>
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
    </>
  );
}

/** 分兩行時下面那一行：左邊剪輯，右邊磁吸與縮放。排成一行的見 TimelineBars。 */
export default function TimelineToolbar() {
  return (
    <div className="flex h-9 shrink-0 items-center gap-0.5 border-b border-fg/10 bg-panel pl-6 pr-2" data-testid="timeline-toolbar">
      <EditTools />
      <ViewTools />
    </div>
  );
}
