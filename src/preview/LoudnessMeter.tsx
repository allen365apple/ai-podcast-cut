// 最後更新：2026-12-31 04:13（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：還沒播過就不畫，空的那條看起來像壞掉的縮放拉桿；位置照樣留著
import { useEffect, useState } from "react";
import { meterFraction, rangeLoudness, SILENCE_LUFS, verdict } from "../analysis/meter";
import { heardLevels } from "../engine/player";
import { useT } from "../i18n";
import { usePlayback } from "../store/playback";
import { useProject } from "../store/project";
import { useTimeline } from "../store/timeline";
import { useTranscript } from "../store/transcript";
import { selectedSource } from "../timeline/actions";
import { subscribeTick, TICK_PRIORITY } from "./ticker";

/**
 * 即時響度表：剪的當下就看得到「這一段是不是太小聲」。
 *
 * 量的是真的聽到的聲音（逐段平衡、降噪、總音量都算進去），取最近 3 秒。
 * 暫停時留在最後的數字。
 */
export default function LoudnessMeter() {
  const t = useT();
  const mediaId = useProject((s) => s.activeMediaId);
  const target = useProject((s) => s.targetLufs) || -16;
  const local = useTranscript((s) => (mediaId ? s.local[mediaId] : undefined));
  const playing = usePlayback((s) => s.playing);
  // 只留看得到的那一位小數：數字沒變就不重畫
  const [lufs, setLufs] = useState<number | null>(null);
  // 選取範圍變了，提示裡的差距要跟著變
  useTimeline((s) => [s.clips, s.range, s.words, s.gap].find((x) => (Array.isArray(x) ? x.length : x)));

  useEffect(() => setLufs(null), [mediaId]);
  useEffect(() => {
    if (!playing) return;
    return subscribeTick(() => {
      const r = heardLevels();
      if (r) setLufs(Math.round(r.shortTerm * 10) / 10);
    }, TICK_PRIORITY.effects + 2);
  }, [playing]);

  if (!mediaId) return null;

  // 選了一段就順便回答「錄音裡這段比整集大聲還小聲」
  const picked = local ? selectedSource() : [];
  const vs = local && picked.length === 1 ? rangeLoudness(local, picked[0].startMs, picked[0].endMs, target).vsEpisodeLu : null;

  const v = verdict(lufs ?? SILENCE_LUFS, target);
  const tone = v === "silent" ? "text-fg/25" : !playing ? "text-fg/45" : v === "ok" ? "text-success" : v === "quiet" ? "text-warning" : "text-danger";
  const label = v === "silent" ? t("靜音") : v === "ok" ? t("接近目標") : v === "quiet" ? t("偏小聲") : t("偏大聲");

  return (
    <span
      className={`flex items-center gap-1.5 shrink-0 ${lufs === null ? "invisible" : ""}`}
      data-testid="loudness-meter"
      title={`${t("響度")}：${label}\n${t("目標")} ${target} LUFS${vs != null ? `\n${t("選取範圍原本跟整集差")} ${vs >= 0 ? "+" : ""}${vs.toFixed(1)}` : ""}`}
    >
      <span className="h-1.5 w-16 overflow-hidden rounded-sm bg-fg/10">
        <span
          className={`block h-full transition-[width] duration-100 ${
            !playing ? "bg-fg/25" : v === "ok" ? "bg-success/70" : v === "quiet" ? "bg-warning/70" : v === "loud" ? "bg-danger/70" : "bg-fg/20"
          }`}
          style={{ width: `${Math.round(meterFraction(lufs ?? SILENCE_LUFS) * 100)}%` }}
        />
      </span>
      <span className={`mono w-9 text-right text-[11px] tabular-nums ${tone}`} aria-label={label}>
        {v === "silent" ? "—" : lufs!.toFixed(1)}
      </span>
    </span>
  );
}
