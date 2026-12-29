// 最後更新：2026-12-29 15:49（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：大小聲差距換成「小聲拉大」：往右＝小聲的地方拉越多，0＝不另外拉
import { useRef } from "react";
import { LOUDNESS_TARGETS } from "../../analysis/exportPresets";
import { SILENCE_LUFS } from "../../analysis/meter";
import { heardLevels } from "../../engine/player";
import { useT } from "../../i18n";
import { useEdits } from "../../store/edits";
import { useProject } from "../../store/project";
import { useSound } from "../../store/sound";
import { useTranscript } from "../../store/transcript";
import { Select, Slider, Spinner, Switch } from "../../ui/index";
import { restSpread, spreadOf, targetOf } from "../live";
import { liftMax, liftOf, outlook, rangeOfLift, START } from "../spec";
import { regrab, setRange } from "../tune";
import { NumberBox, signed, useFrame } from "./controls";

/** 響度條：目標左邊 24、右邊 6。 */
const [BELOW, ABOVE] = [24, 6];
/** 整體差多少以內算達標：平時聽不出 1 LU 的差別。 */
const CLOSE = 1;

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

  const { lufs } = outlook(spec.gainDb, fit, target);
  const known = lufs > SILENCE_LUFS;
  const off = known ? lufs - target : 0;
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
          <span className="mb-1 block h-4 text-[11px] text-fg/55">{t("目標")}</span>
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
      <LevelRange mediaId={mediaId} />
    </div>
  );
}

/**
 * 小聲拉大：把說話小聲的地方再拉大幾 dB。先靠逐段平衡，不夠的由壓縮器補（會改壓縮器的設定）。
 * 存的還是「大小聲差距」（調完最多差幾 dB，0 = 不指定）；畫面上換成「比不另外拉時再收緊幾 dB」，
 * 這樣往右就是拉越多，跟別的拉桿同一個方向。最多拉到只差 FLATTEST_DB。
 * 下面那行是量到的：原本差多少、照現在的設定調完大概差多少。逐段平衡關著時只是看，不能調。
 */
function LevelRange({ mediaId }: { mediaId: string }) {
  const t = useT();
  const on = useProject((s) => s.leveling);
  const range = useEdits((s) => s.sounds[mediaId]?.rangeDb ?? 0);
  // 剪了東西、分析好了、動了壓縮器，量到的數字就不一樣
  useEdits((s) => s.timelines[mediaId]);
  useEdits((s) => s.sounds[mediaId]);
  useTranscript((s) => s.local[mediaId]);
  const spread = spreadOf(mediaId);
  const base = restSpread(mediaId) ?? 0;
  const max = liftMax(base);
  const lift = liftOf(range, base);
  const can = on && max > 0;
  const setLift = (v: number) => setRange(rangeOfLift(v, base));
  const span = [0, Math.max(1, max), 1] as const;
  return (
    <div
      data-testid="sound-range"
      title={t("小聲拉大\n把說話小聲的地方再拉大幾 dB（大小聲的差距就少幾 dB）\n0＝不另外拉，只做逐段平衡\n先靠逐段平衡，不夠的由壓縮器補上（會改壓縮器的設定）\n拉太多，換氣聲和底噪也會跟著變大\n（下面那行每 3 秒量一次；特別大、特別小的頭尾各 5% 不算）")}
    >
      {/* 每抓一次滑桿是一筆復原 */}
      <div onPointerDownCapture={regrab} className={`grid h-7 grid-cols-[5.5rem_minmax(0,1fr)_3.75rem] items-center gap-2 transition-opacity ${can ? "" : "pointer-events-none opacity-45"}`}>
        <span className="cursor-default select-none truncate text-xs text-fg/65" onDoubleClick={() => setRange(0)}>
          {t("小聲拉大")}
        </span>
        <span className="flex [&>span]:w-full">
          <Slider label={t("小聲拉大")} value={lift} min={span[0]} max={span[1]} step={span[2]} disabled={!can} onChange={setLift} className="w-full" />
        </span>
        <NumberBox label={t("小聲拉大")} value={lift} range={span} unit="dB" onChange={setLift} />
      </div>
      {spread && (
        <div data-testid="sound-spread" className="mono -mt-0.5 text-right text-[11px] leading-4 tabular-nums text-fg/55">
          {on ? t("原本差 {a} dB，調完約差 {b} dB", { a: spread.before.toFixed(1), b: spread.after.toFixed(1) }) : t("原本差 {a} dB", { a: spread.before.toFixed(1) })}
        </div>
      )}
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
      title={t("各段音量差很多時開\n先拉齊各段，再調到目標")}
    >
      {t("逐段平衡")}
      <Switch label={t("逐段平衡")} on={on} onChange={set} />
    </span>
  );
}
