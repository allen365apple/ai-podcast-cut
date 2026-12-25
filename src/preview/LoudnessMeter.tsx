// 最後更新：2026-12-26 05:45（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：響度表改看成品
import { useEffect, useState } from "react";
import { meterAt, meterFraction, rangeLoudness, SILENCE_LUFS, verdict, type MeterReading } from "../analysis/meter";
import { useT } from "../i18n";
import { useProject } from "../store/project";
import { usePlayback } from "../store/playback";
import { useTimeline } from "../store/timeline";
import { heardMs } from "../engine/player";
import { selectedSource } from "../timeline/actions";
import { useDerived } from "../tracks/current";
import { toSrc } from "../tracks/derive";
import { useTranscript } from "../store/transcript";
import { subscribeTick, TICK_PRIORITY } from "./ticker";

/** 讀數裡會顯示的部分（小數一位）。 */
const shown = (r: MeterReading): string => Object.values(r).map((v) => (typeof v === "number" ? v.toFixed(1) : String(v))).join("|");

/**
 * 即時響度表（Audition / Reaper 那條一直在跳的 LUFS 表）。
 *
 * 響度本來只有兩個時機看得到：輸出後的驗收，以及逐段平衡的增益規劃表。剪的當下
 * 完全看不到 —— 「這一段是不是太小聲」只能憑耳朵，而耳朵會被系統音量騙。
 *
 * **讀的是來源的響度，不是成品的。** 成品還會經過逐段平衡、loudnorm 兩趟與限幅器，
 * 那個數字要等輸出後的驗收 —— 所以標題寫「來源」，不要讓人拿這個去對交件規範。
 *
 * 跟著共用 ticker 走，暫停時移動播放線也會跟著變。
 */
export default function LoudnessMeter() {
  const t = useT();
  const mediaId = useProject((s) => s.activeMediaId);
  const targetLufs = useProject((s) => s.targetLufs);
  const local = useTranscript((s) => (mediaId ? s.local[mediaId] : undefined));
  const [r, setR] = useState<MeterReading | null>(null);
  const d = useDerived(mediaId);
  useTimeline((s) => [s.clips, s.range, s.words, s.gap].find((x) => (Array.isArray(x) ? x.length : x)));
  const playing = usePlayback((s) => s.playing);

  useEffect(() => {
    if (!local) {
      setR(null);
      return;
    }
    // 位置一律現讀：store 的位置是上一幀寫進去的，表會固定慢一幀
    const un = subscribeTick(() => {
      const next = meterAt(local, toSrc(d, heardMs()));
      // 畫面上看得到的沒變就不更新。每一幀都給新物件的話，暫停時也一直在重繪，
      // React 會把「載入好的對話框」這種低優先的工作一直往後推，按了輸出卻永遠不出現。
      setR((prev) => (prev && shown(prev) === shown(next) ? prev : next));
    }, TICK_PRIORITY.effects + 2);
    return un;
  }, [local, d]);

  if (!local || !r) return null;

  // 選了一段就順便回答「這段跟整集比大聲還小聲」——
  // 剪的時候會問的是差距，不是絕對值
  const picked = selectedSource();
  const sel = picked.length === 1 ? rangeLoudness(local, picked[0].startMs, picked[0].endMs, targetLufs || -16) : null;

  const v = verdict(r, targetLufs || -16);
  const tone =
    v === "silent" ? "text-fg/25" : !playing ? "text-fg/45" : v === "ok" ? "text-success" : v === "quiet" ? "text-warning" : "text-danger";
  const label =
    v === "silent" ? t("靜音") : v === "ok" ? t("接近目標") : v === "quiet" ? t("偏小聲") : t("偏大聲");
  const fmt = (x: number) => (x <= SILENCE_LUFS ? "—" : x.toFixed(1));

  return (
    <span
      className="flex items-center gap-1.5 shrink-0"
      title={`${t("響度")}：${label}\n${t("目標")} ${targetLufs || -16} LUFS${sel && !sel.silent ? `\n${t("選取範圍")} ${sel.lufs.toFixed(1)}${sel.vsEpisodeLu != null ? `（${sel.vsEpisodeLu >= 0 ? "+" : ""}${sel.vsEpisodeLu.toFixed(1)}）` : ""}` : ""}`}
    >
      <span className="h-1.5 w-16 overflow-hidden rounded-sm bg-fg/10">
        <span
          className={`block h-full transition-[width] duration-100 ${
            !playing ? "bg-fg/25" : v === "ok" ? "bg-success/70" : v === "quiet" ? "bg-warning/70" : v === "loud" ? "bg-danger/70" : "bg-fg/20"
          }`}
          style={{ width: `${Math.round(meterFraction(r.shortTerm) * 100)}%` }}
        />
      </span>
      <span className={`mono text-[11px] tabular-nums ${tone}`} aria-label={label}>
        {fmt(r.shortTerm)}
      </span>
    </span>
  );
}
