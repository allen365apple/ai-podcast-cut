// 最後更新：2026-12-29 15:43（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：大小聲差距：拉桿兩頭標「平／起伏」，不指定改成一顆小按鈕（不放在拉桿最左邊），提示框講清楚數字是上限
import { useRef } from "react";
import { LOUDNESS_TARGETS } from "../../analysis/exportPresets";
import { SILENCE_LUFS } from "../../analysis/meter";
import { heardLevels } from "../../engine/player";
import { useT } from "../../i18n";
import { useEdits } from "../../store/edits";
import { useProject } from "../../store/project";
import { useSound } from "../../store/sound";
import { LEVEL_RANGE } from "../../analysis/loudness/plan";
import { useTranscript } from "../../store/transcript";
import { EvenIcon, UnevenIcon } from "../../ui/icons";
import { Icon, Select, Slider, Spinner, Switch } from "../../ui/index";
import { spreadOf, targetOf } from "../live";
import { outlook, START } from "../spec";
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

/** 拉桿和數字框能指定的範圍。0（不指定）不在拉桿上：它不是「最平」，放在最左邊會讓方向反過來。 */
const SET = [1, LEVEL_RANGE[1], LEVEL_RANGE[2]] as const;

/**
 * 大小聲差距：調完之後說話最小聲和最大聲最多差多少（上限）。先靠逐段平衡，不夠的由壓縮器補（會改壓縮器的設定）。
 * 數字越小越平（小聲的拉大、大聲的壓小），越大留越多起伏；拉桿兩頭下面各有一個小標示講方向。
 * 0 = 不指定（「不指定」那顆亮著）：每一段盡量拉齊，壓縮器回到它接手前的樣子。這時拉桿停在量到的那個數上。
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
  const free = range === 0;
  // 沒指定時拉桿停在現在量到的地方：往左拉就是從這裡收緊
  const now = Math.max(SET[0], Math.min(SET[1], Math.round(spread?.after ?? SET[1])));
  const shown = free ? now : range;
  return (
    <div
      data-testid="sound-range"
      title={t("大小聲差距\n調完之後，說話最小聲和最大聲最多差幾 dB（上限）\n數字越小越平：小聲的拉大、大聲的壓小\n數字越大留越多起伏：這一項管得少，壓縮器照原本設的\n先靠逐段平衡，不夠的由壓縮器補上（會改壓縮器的設定）\n不指定：只把每一段拉齊，壓縮器回到原本的樣子\n（每 3 秒量一次；特別大、特別小的頭尾各 5% 不算）")}
    >
      {/* 每抓一次滑桿是一筆復原 */}
      <div onPointerDownCapture={regrab} className={`grid h-7 grid-cols-[5.5rem_minmax(0,1fr)_3.75rem] items-center gap-2 transition-opacity ${on ? "" : "pointer-events-none opacity-45"}`}>
        <span className="cursor-default select-none truncate text-xs text-fg/65" onDoubleClick={() => setRange(0)}>
          {t("大小聲差距")}
        </span>
        <span className="flex [&>span]:w-full">
          <Slider label={t("大小聲差距")} value={shown} min={SET[0]} max={SET[1]} step={SET[2]} disabled={!on} onChange={setRange} className="w-full" />
        </span>
        <NumberBox label={t("大小聲差距")} value={shown} range={SET} unit="dB" onChange={setRange} />
      </div>
      {/* 拉桿兩頭：左邊越平、右邊留越多起伏 */}
      <div data-testid="sound-range-ends" className={`-mt-1.5 grid h-3 grid-cols-[5.5rem_minmax(0,1fr)_3.75rem] gap-2 text-[10px] leading-3 text-fg/75 transition-opacity ${on ? "" : "opacity-45"}`}>
        <span className="col-start-2 flex items-center justify-between">
          <span className="flex items-center gap-0.5" title={t("越平\n小聲的拉大、大聲的壓小")}>
            <Icon icon={EvenIcon} size={12} />
            {t("平")}
          </span>
          <span className="flex items-center gap-0.5" title={t("留越多起伏\n這一項管得少，壓縮器照原本設的")}>
            {t("起伏")}
            <Icon icon={UnevenIcon} size={12} />
          </span>
        </span>
      </div>
      <div className="mt-1 flex h-5 items-center justify-between gap-2">
        <button
          type="button"
          data-testid="sound-range-default"
          aria-pressed={free}
          disabled={!on}
          title={t("不指定差距\n只把每一段拉齊，壓縮器照原本設的\n動一下拉桿就改成指定幾 dB")}
          onClick={() => {
            regrab();
            setRange(free ? now : 0);
          }}
          className={`flex h-5 shrink-0 items-center justify-center rounded-sm border px-1.5 text-[11px] transition-colors focus-visible:outline-2 focus-visible:outline-accent/60 ${!on ? "pointer-events-none opacity-45" : ""} ${free ? "border-accent/50 bg-accent/15 text-accent" : "border-fg/15 text-fg/60 hover:bg-fg/10"}`}
        >
          {t("不指定")}
        </button>
        {spread && (
          <span data-testid="sound-spread" className="mono truncate text-right text-[11px] leading-4 tabular-nums text-fg/55">
            {on ? t("原本差 {a} dB，調完約差 {b} dB", { a: spread.before.toFixed(1), b: spread.after.toFixed(1) }) : t("原本差 {a} dB", { a: spread.before.toFixed(1) })}
          </span>
        )}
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
      title={t("各段音量差很多時開\n先拉齊各段，再調到目標")}
    >
      {t("逐段平衡")}
      <Switch label={t("逐段平衡")} on={on} onChange={set} />
    </span>
  );
}
