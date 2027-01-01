// 最後更新：2027-01-02 05:24（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新檔：辨識沒有百分比可以看，改寫跑了多久、大約要多久
import { t } from "../i18n";
import type { Job } from "../store/jobs";
import { activeModel, estimateTranscribeMs, useSpeech } from "../store/speech";
import { formatDuration } from "../time";

/** 「已經跑 1:20，大約要 5:00」。有百分比、或還沒開始辨識就不寫；匯入現成逐字稿的沒有實測過，只寫跑了多久。 */
export function paceText(job: Pick<Job, "phase" | "phaseAt" | "pct" | "imported">, durationMs = 0, now = Date.now()): string {
  if (job.phase !== "transcribe" || job.pct != null || !job.phaseAt) return "";
  const ran = now - job.phaseAt;
  const run = formatDuration(ran);
  if (job.imported || durationMs <= 0) return t("已經跑 {run}", { run });
  const est = estimateTranscribeMs(durationMs, activeModel(useSpeech.getState().models)?.name);
  return ran > est ? t("已經跑 {run}，比預計久一點，還在跑", { run }) : t("已經跑 {run}，大約要 {est}", { run, est: formatDuration(est) });
}
