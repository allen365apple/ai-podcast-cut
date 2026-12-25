// 最後更新：2026-12-26 07:54（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：播放時顯示真的聽到的響度
import { useEffect, useState } from "react";
import { meterAt, meterFraction, rangeLoudness, SILENCE_LUFS, verdict, type MeterReading } from "../analysis/meter";
import { useT } from "../i18n";
import { useProject } from "../store/project";
import { usePlayback } from "../store/playback";
import { useTimeline } from "../store/timeline";
import { heardLevels, heardMs } from "../engine/player";
import { useEdits } from "../store/edits";
import { selectedSource } from "../timeline/actions";
import { useDerived } from "../tracks/current";
import { toSrc } from "../tracks/derive";
import { useTranscript } from "../store/transcript";
import { subscribeTick, TICK_PRIORITY } from "./ticker";

/** 讀數裡會顯示的部分（小數一位）。 */
const shown = (r: MeterReading): string => Object.values(r).map((v) => (typeof v === "number" ? v.toFixed(1) : String(v))).join("|");

/**
 * 即時響度表：剪的當下就看得到「這一段是不是太小聲」。
 *
 * 播放時量的是真的聽到的聲音（處理過、開過總音量的）；沒有處理過聲音的節目，暫停時移動播放線
 * 也看得到那裡的響度。跟著共用 ticker 走。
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
  const processed = useEdits((s) => !!mediaId && !!s.sounds[mediaId]);

  useEffect(() => {
    if (!local) {
      setR(null);
      return;
    }
    // 位置一律現讀：store 的位置是上一幀寫進去的，表會固定慢一幀
    const un = subscribeTick(() => {
      const h = heardLevels();
      // 處理過的節目，暫停時停在最後聽到的數字：原始錄音的響度跟聽到的差很多，跳來跳去只會看糊塗
      if (!h && processed) return;
      const next = h ? { momentary: h.momentary, shortTerm: h.shortTerm, rmsDb: h.input, silent: h.momentary <= SILENCE_LUFS } : meterAt(local, toSrc(d, heardMs()));
      // 畫面上看得到的沒變就不更新。每一幀都給新物件的話，暫停時也一直在重繪，
      // React 會把「載入好的對話框」這種低優先的工作一直往後推，按了輸出卻永遠不出現。
      setR((prev) => (prev && shown(prev) === shown(next) ? prev : next));
    }, TICK_PRIORITY.effects + 2);
    return un;
  }, [local, d, processed]);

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
