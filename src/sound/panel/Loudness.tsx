// 最後更新：2026-12-28 18:40（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：增益改名補償並加上限制器一列，兩列都有說明
import { useRef } from "react";
import { LOUDNESS_TARGETS } from "../../analysis/exportPresets";
import { SILENCE_LUFS } from "../../analysis/meter";
import { heardLevels } from "../../engine/player";
import { useT } from "../../i18n";
import { useEdits } from "../../store/edits";
import { useProject } from "../../store/project";
import { useSound } from "../../store/sound";
import { Select, Slider, Spinner, Switch } from "../../ui/index";
import { targetOf } from "../live";
import { LIMITS, outlook, START } from "../spec";
import { regrab, tune } from "../tune";
import { NumberBox, signed, useFrame } from "./controls";

/** 響度條：目標左邊 24、右邊 6。 */
const [BELOW, ABOVE] = [24, 6];
/** 整體差多少以內算達標：平時聽不出 1 LU 的差別。 */
const CLOSE = 1;
/** 增益拉桿的範圍。比能打的數字窄，一格一格才拉得準。 */
const DRAG = [-6, 24];

/** 整集多大聲、現在多大聲，跟目標差多少。 */
export default function Loudness({ mediaId }: { mediaId: string }) {
  const t = useT();
  const spec = useEdits((s) => s.sounds[mediaId] ?? START);
  const fit = useSound((s) => s.fits[mediaId]);
  const measuring = useSound((s) => s.measuring);
  const setTargetLufs = useProject((s) => s.setTargetLufs);
  useProject((s) => s.targetLufs);
  const target = targetOf();
  const short = useRef<HTMLSpanElement>(null);
  const now = useRef<HTMLSpanElement>(null);
  const text = useRef<HTMLSpanElement>(null);

  const place = (lufs: number) =>
    Math.max(0, Math.min(1, (lufs - target + BELOW) / (BELOW + ABOVE)));
  useFrame((playing) => {
    const r = playing ? heardLevels() : null;
    if (short.current) {
      short.current.style.transform = `scaleX(${r ? place(r.shortTerm) : 0})`;
      const d = r ? r.shortTerm - target : 0;
      short.current.className = `block h-full origin-left ${d > 3 ? "bg-danger" : d < -3 ? "bg-warning" : "bg-success"}`;
    }
    if (now.current) {
      now.current.style.left = `${(r ? place(r.momentary) : 0) * 100}%`;
      now.current.style.opacity = r && r.momentary > SILENCE_LUFS ? "1" : "0";
    }
    if (text.current)
      text.current.textContent =
        r && r.shortTerm > SILENCE_LUFS ? signed(r.shortTerm, 1) : "—";
  });

  const { gain, lufs } = outlook(spec.gainDb, fit, target);
  const known = lufs > SILENCE_LUFS;
  const off = known ? lufs - target : 0;
  const auto = spec.gainDb === null;
  const setGain = (gainDb: number | null) =>
    tune("補償", (s) => ({ ...s, gainDb }));
  const setCeiling = (ceilingDb: number) =>
    tune("限制器", (s) => ({ ...s, ceilingDb }));
  const held = useRef<HTMLSpanElement>(null);
  useFrame((playing) => {
    const r = playing ? heardLevels() : null;
    // 限制器正在壓多少：有在壓才亮，平常不佔位置
    if (held.current)
      held.current.textContent =
        r && r.limit > 0.05 ? `−${r.limit.toFixed(1)}` : "";
  });

  return (
    <div className="space-y-1.5">
      <div className="flex items-end gap-2">
        <div
          title={`${t("整集的響度")}${known ? `\n${t("跟目標差")} ${signed(off, 1)} LU` : ""}`}
        >
          <div className="flex h-4 items-center gap-1.5 text-[11px] text-fg/55">
            {t("整體")}
            {measuring && <Spinner size={12} />}
          </div>
          <div className="flex items-baseline gap-1">
            <span
              data-testid="sound-overall"
              className={`mono text-[28px] font-semibold leading-8 tabular-nums ${!known ? "text-fg/30" : Math.abs(off) <= CLOSE ? "text-success" : off < 0 ? "text-warning" : "text-danger"}`}
            >
              {known ? signed(lufs, 1) : "—"}
            </span>
            <span className="text-[11px] text-fg/45">LUFS</span>
          </div>
        </div>
        <label className="ml-auto w-[10rem]" title={t("目標響度")}>
          <span className="block h-4 text-[11px] text-fg/55">{t("目標")}</span>
          <Select
            aria-label={t("目標響度")}
            value={String(target)}
            onChange={(e) => setTargetLufs(Number(e.target.value))}
            className="text-xs"
          >
            {!LOUDNESS_TARGETS.some((x) => x.value === target) && (
              <option value={target}>{signed(target)}</option>
            )}
            {LOUDNESS_TARGETS.map((x) => (
              <option key={x.value} value={x.value}>
                {t(x.label)}
              </option>
            ))}
          </Select>
        </label>
      </div>
      <div
        className="flex h-5 items-center gap-2"
        title={t("現在的響度（最近 3 秒）\n直線是目標")}
      >
        <span className="relative h-2.5 flex-1">
          <span className="absolute inset-0 overflow-hidden rounded-xs bg-well">
            <span
              ref={short}
              className="block h-full origin-left"
              style={{ transform: "scaleX(0)" }}
            />
          </span>
          <span
            ref={now}
            className="absolute inset-y-0 w-0.5 bg-fg"
            style={{ opacity: 0 }}
          />
          <span
            className="absolute -inset-y-1 w-px bg-fg/70"
            style={{ left: `${place(target) * 100}%` }}
          />
        </span>
        <span
          ref={text}
          className="mono w-10 text-right text-xs tabular-nums text-fg/75"
        >
          —
        </span>
      </div>
      <div
        data-testid="sound-makeup"
        className="grid h-7 grid-cols-[2.75rem_2.25rem_minmax(0,1fr)_3.75rem] items-center gap-2"
        title={t(
          "補償（增益）\n壓縮之後整體會變小聲，從這裡補回來\n自動＝剛好補到目標響度",
        )}
      >
        <span className="cursor-default select-none truncate text-xs text-fg/65">
          {t("補償")}
        </span>
        <button
          type="button"
          aria-pressed={auto}
          title={
            auto
              ? t("自動開到目標響度\n動一下拉桿就改成手動")
              : t("自動開到目標響度")
          }
          onClick={() => {
            regrab();
            setGain(auto ? Math.round(gain * 10) / 10 : null);
          }}
          className={`flex h-6 items-center justify-center rounded-sm border text-[11px] transition-colors focus-visible:outline-2 focus-visible:outline-accent/60 ${auto ? "border-accent/50 bg-accent/15 text-accent" : "border-fg/15 text-fg/60 hover:bg-fg/10"}`}
        >
          {t("自動")}
        </button>
        <span className="flex [&>span]:w-full" onPointerDownCapture={regrab}>
          <Slider
            label={t("補償")}
            value={gain}
            min={DRAG[0]}
            max={DRAG[1]}
            step={LIMITS.gain[2]}
            onChange={setGain}
            className="w-full"
          />
        </span>
        <NumberBox
          label={t("補償")}
          value={gain}
          range={LIMITS.gain}
          digits={1}
          unit="dB"
          onChange={setGain}
        />
      </div>
      <div
        data-testid="sound-limiter"
        className="grid h-7 grid-cols-[2.75rem_minmax(0,1fr)_3.75rem] items-center gap-2"
        title={t(
          "限制器（一直開著）\n最後一道保險：突然很大聲的地方壓在這條線以下，不會破音\n串流平台建議 −1 到 −2",
        )}
      >
        <span
          className="relative cursor-default select-none truncate text-xs text-fg/65"
          onDoubleClick={() => {
            regrab();
            setCeiling(START.ceilingDb);
          }}
        >
          {t("限制器")}
        </span>
        <span
          className="relative flex [&>span]:w-full"
          onPointerDownCapture={regrab}
        >
          <Slider
            label={t("限制器")}
            value={spec.ceilingDb}
            min={LIMITS.ceiling[0]}
            max={LIMITS.ceiling[1]}
            step={LIMITS.ceiling[2]}
            onChange={setCeiling}
            className="w-full"
          />
          <span
            ref={held}
            data-testid="sound-limiting"
            className="mono pointer-events-none absolute -top-1.5 right-0 !w-auto text-[10px] tabular-nums text-warning"
          />
        </span>
        <NumberBox
          label={t("限制器")}
          value={spec.ceilingDb}
          range={LIMITS.ceiling}
          digits={1}
          unit="dB"
          onChange={setCeiling}
        />
      </div>
    </div>
  );
}

/** 標題右邊的開關：把忽大忽小的段落拉齊。 */
export function Leveling() {
  const t = useT();
  const on = useProject((s) => s.leveling);
  const set = useProject((s) => s.setLeveling);
  return (
    <span
      className="flex items-center gap-1.5 text-xs text-fg/65"
      title={t("把忽大忽小的段落拉齊，再整體調到目標響度")}
    >
      {t("逐段平衡")}
      <Switch label={t("逐段平衡")} on={on} onChange={set} />
    </span>
  );
}
