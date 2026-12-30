// 最後更新：2026-12-31 04:13（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：窄的時候拉桿排到曲線下面，不再把名稱切掉
import { useRef } from "react";
import { heardLevels } from "../../engine/player";
import { useT } from "../../i18n";
import { useProject } from "../../store/project";
import { useSound } from "../../store/sound";
import { Slider } from "../../ui/index";
import { targetOf } from "../live";
import { LIMITS, outlook, START, type SoundSpec } from "../spec";
import { regrab, tune, tuneComp } from "../tune";
import CompGraph from "./CompGraph";
import { NumberBox, Row, useFrame } from "./controls";

/** 增益拉桿的範圍。比能打的數字窄，一格一格才拉得準。 */
const DRAG = [-6, 24];

/**
 * 動態這一塊：壓縮器（可以關）→ 補償 → 限制器（一直開著）。
 * 壓縮器關著時它那四個數字變淡，補償和限制器照常可以調。
 */
export default function Dynamics({ mediaId, spec }: { mediaId: string; spec: SoundSpec }) {
  const t = useT();
  const fit = useSound((s) => s.fits[mediaId]);
  // 換了目標，自動的補償跟著變
  useProject((s) => s.targetLufs);
  const { comp } = spec;
  const { gain } = outlook(spec.gainDb, fit, targetOf());
  const auto = spec.gainDb === null;
  const setGain = (gainDb: number | null) => tune("補償", (s) => ({ ...s, gainDb }));
  const setCeiling = (ceilingDb: number) => tune("限制器", (s) => ({ ...s, ceilingDb }));
  const held = useRef<HTMLSpanElement>(null);
  useFrame((playing) => {
    const r = playing ? heardLevels() : null;
    // 限制器正在壓多少：有在壓才亮，平常不佔位置
    if (held.current) held.current.textContent = r && r.limit > 0.05 ? `−${r.limit.toFixed(1)}` : "";
  });

  return (
    <div className="space-y-1">
      <div className="flex flex-wrap gap-x-3 gap-y-1.5">
        <CompGraph comp={comp} gainDb={gain} ceilingDb={spec.ceilingDb} />
        <div className={`min-w-[7.25rem] flex-1 transition-opacity ${comp.on ? "" : "opacity-45"}`}>
          <Row tight label={t("臨界值")} tip={t("超過這個音量才開始壓\n抓比平穩的段落低 2 dB")} value={comp.threshold} range={LIMITS.threshold} digits={1} unit="dB" home={START.comp.threshold} onChange={(threshold) => tuneComp("臨界值", { threshold })} />
          <Row tight label={t("比率")} tip={t("忽大忽小用 4，平穩用 2")} value={comp.ratio} range={LIMITS.ratio} digits={1} unit=": 1" home={START.comp.ratio} onChange={(ratio) => tuneComp("比率", { ratio })} />
          <Row tight label={t("啟動")} tip={t("變大聲之後多久壓下來\n8 到 20 毫秒")} value={comp.attackMs} range={LIMITS.attack} unit="ms" home={START.comp.attackMs} onChange={(attackMs) => tuneComp("啟動", { attackMs })} />
          <Row tight label={t("釋放")} tip={t("變小聲之後多久放開\n說話用 150 到 300 毫秒")} value={comp.releaseMs} range={LIMITS.release} unit="ms" home={START.comp.releaseMs} onChange={(releaseMs) => tuneComp("釋放", { releaseMs })} />
        </div>
      </div>
      <div data-testid="sound-makeup" className="grid h-7 grid-cols-[2.75rem_2.25rem_minmax(0,1fr)_3.75rem] items-center gap-2" title={t("補償（增益）\n壓縮後變小聲時用\n把音量補回來；自動＝補到目標響度")}>
        <span className="cursor-default select-none truncate text-xs text-fg/65">{t("補償")}</span>
        <button
          type="button"
          aria-pressed={auto}
          title={auto ? t("自動開到目標響度\n動一下拉桿就改成手動") : t("自動開到目標響度")}
          onClick={() => {
            regrab();
            setGain(auto ? Math.round(gain * 10) / 10 : null);
          }}
          className={`flex h-6 items-center justify-center rounded-sm border text-[11px] transition-colors focus-visible:outline-2 focus-visible:outline-accent/60 ${auto ? "border-accent/50 bg-accent/15 text-accent" : "border-fg/15 text-fg/60 hover:bg-fg/10"}`}
        >
          {t("自動")}
        </button>
        <span className="flex [&>span]:w-full" onPointerDownCapture={regrab}>
          <Slider label={t("補償")} value={gain} min={DRAG[0]} max={DRAG[1]} step={LIMITS.gain[2]} onChange={setGain} className="w-full" />
        </span>
        <NumberBox label={t("補償")} value={gain} range={LIMITS.gain} digits={1} unit="dB" onChange={setGain} />
      </div>
      <div data-testid="sound-limiter" className="grid h-7 grid-cols-[5.5rem_minmax(0,1fr)_3.75rem] items-center gap-2" title={t("限制器（一直開著）\n防破音，不用自己開\n突然大聲的地方壓在這條線下；平台建議 −1 到 −2")}>
        <span
          className="relative cursor-default select-none truncate text-xs text-fg/65"
          onDoubleClick={() => {
            regrab();
            setCeiling(START.ceilingDb);
          }}
        >
          {t("限制器")}
        </span>
        <span className="relative flex [&>span]:w-full" onPointerDownCapture={regrab}>
          <Slider label={t("限制器")} value={spec.ceilingDb} min={LIMITS.ceiling[0]} max={LIMITS.ceiling[1]} step={LIMITS.ceiling[2]} onChange={setCeiling} className="w-full" />
          <span ref={held} data-testid="sound-limiting" className="mono pointer-events-none absolute -top-1.5 right-0 !w-auto text-[10px] tabular-nums text-warning" />
        </span>
        <NumberBox label={t("限制器")} value={spec.ceilingDb} range={LIMITS.ceiling} digits={1} unit="dB" onChange={setCeiling} />
      </div>
    </div>
  );
}
