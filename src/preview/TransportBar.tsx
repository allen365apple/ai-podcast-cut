// 最後更新：2026-12-25 22:42（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：工具只留圖示，拿掉縮放讀數與多餘的說明
import { Crosshair, Ear, FastForward, Hand, Maximize2, MousePointer2, MoveHorizontal, Music2, Pause, Play, Rewind, Scissors, SquareDashed, Target, Unlink, VolumeX, ZoomIn, ZoomOut } from "lucide-react";
import { IconButton, Segmented } from "../ui/index";
import { useT } from "../i18n";
import { usePlayback } from "../store/playback";
import { useTimeline, type TimelineTool } from "../store/timeline";
import { formatMs } from "../time";
import LoudnessMeter from "./LoudnessMeter";
import RoleMixMenu from "./RoleMixMenu";
import SnapMenu from "./SnapMenu";
import { nextShuttle, shuttleLabel, SHUTTLE_STOPPED } from "./shuttle";
import { togglePlayback } from "./playerRef";
import { editedTimeAt, type Range } from "./skip";

const RATES = [1, 1.25, 1.5, 2];

export default function TransportBar({ durationMs, cuts }: { durationMs: number; cuts: Range[] }) {
  const t = useT();
  const playing = usePlayback((s) => s.playing);
  const currentMs = usePlayback((s) => s.currentMs);
  const rate = usePlayback((s) => s.rate);
  const setRate = usePlayback((s) => s.setRate);
  const shuttle = usePlayback((s) => s.shuttle);
  const setShuttle = usePlayback((s) => s.setShuttle);
  const skipEnabled = usePlayback((s) => s.skipEnabled);
  const toggleSkip = usePlayback((s) => s.toggleSkip);
  const followMode = usePlayback((s) => s.followMode);
  const cycleFollow = usePlayback((s) => s.cycleFollow);
  const pxPerSec = useTimeline((s) => s.pxPerSec);
  const zoomBy = useTimeline((s) => s.zoomBy);
  const fit = useTimeline((s) => s.fit);
  const tool = useTimeline((s) => s.tool);
  const beatGrid = useTimeline((s) => s.beatGrid);
  const showBeats = useTimeline((s) => s.showBeats);
  const toggleBeats = useTimeline((s) => s.toggleBeats);
  const scaleGrid = useTimeline((s) => s.scaleGrid);
  const setDownbeatAt = useTimeline((s) => s.setDownbeatAt);
  const tap = useTimeline((s) => s.tap);
  const setTool = useTimeline((s) => s.setTool);
  const skim = useTimeline((s) => s.skim);
  const toggleSkim = useTimeline((s) => s.toggleSkim);
  const removedMs = cuts.reduce((s, c) => s + (c.endMs - c.startMs), 0);
  const editedNow = editedTimeAt(cuts, currentMs);
  return (
    <div className="min-h-10 shrink-0 flex flex-wrap items-center gap-x-1 gap-y-0.5 px-2 py-1 border-b border-fg/10 bg-panel min-w-0">
      <IconButton
        icon={Rewind}
        label={t("倒退（J）—— 再按加速，沒有聲音")}
        active={shuttle.dir < 0}
        onClick={() => setShuttle(nextShuttle(shuttle, "J"))}
      />
      <IconButton
        icon={playing || shuttle.dir ? Pause : Play}
        label={playing || shuttle.dir ? t("暫停（Space）") : t("播放（Space）")}
        iconSize={18}
        box="w-8 h-8"
        onClick={() => {
          if (shuttle.dir) setShuttle(SHUTTLE_STOPPED);
          else togglePlayback();
        }}
      />
      <IconButton icon={FastForward} label={t("快轉（L）—— 再按加速")} active={shuttle.dir > 0} onClick={() => setShuttle(nextShuttle(shuttle, "L"))} />
      {shuttle.dir !== 0 && (
        <span
          className={`h-7 px-1.5 rounded-sm text-[11px] mono tabular-nums inline-flex items-center whitespace-nowrap ${shuttle.dir < 0 ? "bg-warning/15 text-warning" : "bg-accent/15 text-accent"}`}
          title={shuttle.dir < 0 ? t("倒退沒有聲音") : t("快轉")}
        >
          {shuttleLabel(shuttle)}
          {shuttle.dir < 0 && <span className="ml-1 opacity-70"><VolumeX size={12} /></span>}
        </span>
      )}
      <button type="button" onClick={() => setRate(RATES[(RATES.indexOf(rate) + 1) % RATES.length] ?? 1)} title={t("播放速率")} className="h-7 px-2 rounded-sm text-xs mono text-fg/70 hover:bg-fg/5">
        {rate}×
      </button>
      <span className="mono text-xs text-fg/70 ml-2 tabular-nums whitespace-nowrap" title={t("現在位置 / 總長")}>
        <span className="text-lg font-semibold text-fg">{formatMs(currentMs)}</span> <span className="text-fg/30">/ {formatMs(durationMs)}</span>
      </span>
      {cuts.length > 0 ? (
        <span className="mono text-xs text-fg/60 ml-3 tabular-nums whitespace-nowrap" title={t("剪後時間 / 剪後總長")}>
          <Scissors size={12} className="mr-1 inline -translate-y-px" />
          {formatMs(editedNow, { millis: false })} <span className="text-fg/30">/ {formatMs(durationMs - removedMs, { millis: false })}</span>
        </span>
      ) : null}
      <Segmented<TimelineTool>
        size="sm"
        className="ml-auto"
        value={tool}
        onChange={setTool}
        ariaLabel={t("時間軸工具")}
        options={[
          { value: "seek", label: "", icon: MousePointer2, title: t("定位（V）—— 拖曳移動播放線") },
          { value: "select", label: "", icon: SquareDashed, title: t("選取（S）—— 拖曳選一段") },
          { value: "trim", label: "", icon: MoveHorizontal, title: t("修剪（T）—— 左右推接縫") },
        ]}
      />
      <SnapMenu hasGrid={!!beatGrid} />
      <RoleMixMenu />
      <LoudnessMeter />
      <IconButton
        icon={Ear}
        label={t("滑過就播（Shift+S）")}
        active={skim}
        onClick={toggleSkim}
      />
      {beatGrid && (
        <span className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={toggleBeats}
            title={`${t("拍線")}\n${beatGrid.bpm} BPM · ${Math.round(beatGrid.confidence * 100)}%`}
            className={`h-7 px-2 rounded-sm text-[11px] mono tabular-nums inline-flex items-center gap-1 whitespace-nowrap ${showBeats ? "bg-accent/15 text-accent" : "text-fg/55 hover:bg-fg/5"}`}
          >
            <Music2 size={13} />
            {beatGrid.bpm}
          </button>
          <button type="button" onClick={() => scaleGrid(0.5)} title={t("拍速減半")} className="h-7 px-1.5 rounded-sm text-[11px] mono text-fg/55 hover:bg-fg/5">
            ÷2
          </button>
          <button type="button" onClick={() => scaleGrid(2)} title={t("拍速加倍")} className="h-7 px-1.5 rounded-sm text-[11px] mono text-fg/55 hover:bg-fg/5">
            ×2
          </button>
          <IconButton icon={Target} label={t("把播放位置設為小節首拍")} onClick={() => setDownbeatAt(currentMs)} />
          <IconButton icon={Hand} label={t("跟著音樂敲三下抓速度")} onClick={() => tap(performance.now())} />
        </span>
      )}
      <span className="flex items-center gap-0.5">
        <IconButton icon={ZoomOut} label={t("縮小（Ctrl+-）")} onClick={() => zoomBy(0.8)} disabled={pxPerSec === null} />
        <IconButton icon={ZoomIn} label={t("放大（Ctrl+=）")} onClick={() => zoomBy(1.25)} />
        <IconButton icon={Maximize2} label={t("看全長（Shift+Z）")} active={pxPerSec === null} onClick={fit} />
      </span>
      <span className="flex items-center gap-0.5">
        <IconButton
          icon={Scissors}
          label={t("跳過剪掉的段落")}
          active={skipEnabled && cuts.length > 0}
          disabled={!cuts.length}
          onClick={toggleSkip}
        />
        <IconButton
          icon={followMode === "off" ? Unlink : followMode === "center" ? Crosshair : Target}
          label={
            followMode === "page"
              ? t("畫面跟隨：翻頁")
              : followMode === "center"
                ? t("畫面跟隨：置中")
                : t("畫面跟隨：關")
          }
          active={followMode !== "off"}
          onClick={cycleFollow}
        />
      </span>
    </div>
  );
}
