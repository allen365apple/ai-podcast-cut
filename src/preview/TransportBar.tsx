// 最後更新：2027-01-02 05:10（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：播放鍵多一個記號，新手教學才指得到
import { useRef, useState } from "react";
import { Crosshair, FastForward, Pause, Play, Rewind, Target, Unlink } from "lucide-react";
import { useFxBusy } from "../engine/fx";
import { setRate, setShuttle, togglePlayback } from "../engine/player";
import { IconButton, Spinner } from "../ui/index";
import MenuPanel, { type MenuItem } from "../ui/MenuPanel";
import { useRightClick } from "../ui/rightClick";
import { useT } from "../i18n";
import { usePlayback } from "../store/playback";
import { useProject } from "../store/project";
import { formatMs } from "../time";
import { useDerived } from "../tracks/current";
import LoudnessMeter from "./LoudnessMeter";
import { nextShuttle, RATES, shuttleLabel, SHUTTLE_STOPPED } from "./shuttle";

/** 播放那一組：倒退、播放、快轉、速率、現在位置。`total`：要不要顯示剪完的總長；`skip`：要不要倒退、快轉那兩顆（窄的時候收掉）。 */
export function PlayControls({ total = true, skip = true }: { total?: boolean; skip?: boolean }) {
  const t = useT();
  const playing = usePlayback((s) => s.playing);
  const outMs = usePlayback((s) => s.outMs);
  const rate = usePlayback((s) => s.rate);
  const shuttle = usePlayback((s) => s.shuttle);
  const d = useDerived(useProject((s) => s.activeMediaId));
  // 找要剪的地方用快的，聽準一點用 1×：兩個之間按一下就換
  const [fast, setFast] = useState(rate === 1 ? 2 : rate);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const rateBtn = useRef<HTMLButtonElement>(null);
  const rates = (): MenuItem[] =>
    RATES.map((x) => ({
      label: `${x}×`,
      checked: x === rate,
      onClick: () => {
        if (x > 1) setFast(x);
        setRate(x);
      },
    }));
  useRightClick("rate", { where: t("播放速率那顆上"), items: rates, el: () => rateBtn.current });
  return (
    <>
      {skip && <IconButton icon={Rewind} label={t("倒退（J）—— 再按加速")} active={shuttle.dir < 0} onClick={() => setShuttle(nextShuttle(shuttle, "J"))} />}
      <IconButton
        icon={playing || shuttle.dir ? Pause : Play}
        label={playing || shuttle.dir ? t("暫停（Space）") : t("播放（Space）")}
        iconSize={18}
        box="w-8 h-8"
        data-testid="play"
        onClick={() => {
          if (shuttle.dir) setShuttle(SHUTTLE_STOPPED);
          else togglePlayback();
        }}
      />
      {skip && <IconButton icon={FastForward} label={t("快轉（L）—— 再按快 0.5 倍，到 5 倍回 1 倍")} active={shuttle.dir > 0} onClick={() => setShuttle(nextShuttle(shuttle, "L"))} />}
      {/* 快轉、倒退的倍數跟速率用同一格：出現的時候旁邊的時間不會被推走 */}
      <span className="grid w-[3.75rem] shrink-0 place-items-center">
      {shuttle.dir !== 0 ? (
        <span
          className={`h-7 px-1.5 rounded-sm text-[11px] mono tabular-nums inline-flex items-center whitespace-nowrap ${shuttle.dir < 0 ? "bg-warning/15 text-warning" : "bg-fg/12 text-fg"}`}
          title={shuttle.dir < 0 ? t("倒退") : t("快轉")}
          data-testid="shuttle"
        >
          {shuttleLabel(shuttle)}
        </span>
      ) : (
      <button
        ref={rateBtn}
        type="button"
        onClick={() => setRate(rate === 1 ? fast : 1)}
        onContextMenu={(e) => {
          e.preventDefault();
          setMenu({ x: e.clientX, y: e.clientY });
        }}
        title={`${t("播放速率")}：${t("換成 {rate}×", { rate: rate === 1 ? fast : 1 })}\n${t("右鍵選別的速率")}`}
        className={`h-7 min-w-9 px-2 rounded-sm text-xs mono transition-colors hover:bg-fg/10 active:bg-fg/[0.14] ${rate === 1 ? "text-fg/70" : "text-accent"}`}
      >
        {rate}×
      </button>
      )}
      </span>
      {menu && (
        <MenuPanel
          anchor={menu}
          onClose={() => setMenu(null)}
          items={rates()}
        />
      )}
      <span
        className="mono text-xs text-fg/70 ml-1 tabular-nums whitespace-nowrap"
        title={`${t("現在位置 / 剪完的長度")}\n${t("原始錄音 {len}", { len: formatMs(d.srcMs, { millis: false }) })}`}
      >
        {/* 固定留最長那種寫法（1:00:00.000）的寬度：播到 10 分、1 小時多一位數的時候，旁邊的按鈕不會被推走 */}
        <span className="inline-block min-w-[11ch] text-right text-lg font-semibold text-fg">{formatMs(outMs)}</span>
        {total && <span className="inline-block min-w-[10ch] text-fg/55">&nbsp;/ {formatMs(d.outMs, { millis: false })}</span>}
      </span>
    </>
  );
}

/** 聽的時候看的那一組：正在算聲音的轉圈、響度、畫面跟隨。窄的時候跟隨收進「…」，再窄響度表也收掉（TimelineBars 決定）。 */
export function MonitorControls({ meter = true, follow = true }: { meter?: boolean; follow?: boolean }) {
  const t = useT();
  const preparing = usePlayback((s) => s.preparing);
  const fxBusy = useFxBusy((s) => s.n > 0);
  const followMode = usePlayback((s) => s.followMode);
  const cycleFollow = usePlayback((s) => s.cycleFollow);
  return (
    <>
      {fxBusy && !preparing && (
        <span title={t("正在算這一段的效果")} className="mr-2 text-fg/50" data-testid="fx-busy">
          <Spinner size={14} />
        </span>
      )}
      {preparing && (
        <span title={t("正在準備聲音")} className="mr-2 text-fg/50">
          <Spinner size={14} />
        </span>
      )}
      {meter && <LoudnessMeter />}
      {follow && <span className="flex items-center gap-0.5">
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
      </span>}
    </>
  );
}
