// 最後更新：2026-12-26 04:20（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：復原、分割、吸附、縮放搬到時間軸上方的工具列；S 也能分割
import { Crosshair, FastForward, Pause, Play, Rewind, Target, Unlink, VolumeX } from "lucide-react";
import { IconButton } from "../ui/index";
import { useT } from "../i18n";
import { usePlayback } from "../store/playback";
import { useTimeline } from "../store/timeline";
import { formatMs } from "../time";
import { toOut } from "../timeline/axis";
import LoudnessMeter from "./LoudnessMeter";
import RoleMixMenu from "./RoleMixMenu";
import { nextShuttle, shuttleLabel, SHUTTLE_STOPPED } from "./shuttle";
import { togglePlayback } from "./playerRef";

const RATES = [1, 1.25, 1.5, 2];

export default function TransportBar() {
  const t = useT();
  const playing = usePlayback((s) => s.playing);
  const currentMs = usePlayback((s) => s.currentMs);
  const rate = usePlayback((s) => s.rate);
  const setRate = usePlayback((s) => s.setRate);
  const shuttle = usePlayback((s) => s.shuttle);
  const setShuttle = usePlayback((s) => s.setShuttle);
  const followMode = usePlayback((s) => s.followMode);
  const cycleFollow = usePlayback((s) => s.cycleFollow);
  const axis = useTimeline((s) => s.axis);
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
          className={`h-7 px-1.5 rounded-sm text-[11px] mono tabular-nums inline-flex items-center whitespace-nowrap ${shuttle.dir < 0 ? "bg-warning/15 text-warning" : "bg-fg/12 text-fg"}`}
          title={shuttle.dir < 0 ? t("倒退沒有聲音") : t("快轉")}
        >
          {shuttleLabel(shuttle)}
          {shuttle.dir < 0 && <span className="ml-1 opacity-70"><VolumeX size={12} /></span>}
        </span>
      )}
      <button type="button" onClick={() => setRate(RATES[(RATES.indexOf(rate) + 1) % RATES.length] ?? 1)} title={t("播放速率")} className="h-7 px-2 rounded-sm text-xs mono text-fg/70 hover:bg-fg/5">
        {rate}×
      </button>
      <span
        className="mono text-xs text-fg/70 ml-2 mr-auto tabular-nums whitespace-nowrap"
        title={`${t("現在位置 / 剪完的長度")}\n${t("原始錄音 {len}", { len: formatMs(axis.srcMs, { millis: false }) })}`}
      >
        <span className="text-lg font-semibold text-fg">{formatMs(toOut(axis, currentMs))}</span> <span className="text-fg/30">/ {formatMs(axis.durMs, { millis: false })}</span>
      </span>
      <RoleMixMenu />
      <LoudnessMeter />
      <span className="flex items-center gap-0.5">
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
