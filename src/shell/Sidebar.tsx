// 最後更新：2026-12-26 00:49（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：多了分析章節與接順兩種工作的名稱
import { AudioLines, Check, ListX, Music, Plus, ScanText, Trash, TriangleAlert, X } from "lucide-react";
import Icon from "../ui/Icon";
import { IconButton, Spinner } from "../ui/index";
import { useT } from "../i18n";
import { cancelLocalAnalysis } from "../pipeline/waveform";
import { getPlayer, stopRange } from "../preview/playerRef";
import { useJobs, type JobKind } from "../store/jobs";
import { useProject, type MediaItem } from "../store/project";
import { useTranscript } from "../store/transcript";
import { formatDuration } from "../time";
import * as A from "../commands/appActions";

/**
 * 雙擊音檔：切過去並從頭播。換來源時 <audio> 的 src 才剛換掉，要等 canplay 才能 play()，
 * 否則會拿到 AbortError；同一個檔案且已載入就直接播。
 */
function playFromStart(id: string) {
  const proj = useProject.getState();
  const same = proj.activeMediaId === id;
  proj.setActive(id);
  stopRange();
  const el = getPlayer();
  if (!el) return;
  const start = () => {
    el.currentTime = 0;
    void el.play().catch(() => {});
  };
  if (same && el.readyState >= 2) {
    start();
    return;
  }
  const timer = window.setTimeout(() => el.removeEventListener("canplay", once), 8000);
  const once = () => {
    window.clearTimeout(timer);
    start();
  };
  el.addEventListener("canplay", once, { once: true });
}

const KIND_LABEL: Record<JobKind, string> = {
  prepare: "前處理",
  waveform: "波形",
  analyze: "語音辨識",
  judge: "AI 判讀",
  render: "輸出",
  separate: "去人聲",
  verify: "驗收",
  music: "AI 配樂",
  convert: "轉檔",
  merge: "合併",
  align: "對齊",
  record: "錄音",
  outline: "分析章節",
  join: "接順",
};

export default function Sidebar({ width }: { width: number }) {
  const t = useT();
  const onOpen = () => void A.openMedia();
  const onAnalyze = (mediaId: string) => A.analyzeWithPreflight(mediaId);
  const media = useProject((s) => s.media);
  const activeId = useProject((s) => s.activeMediaId);
  const setActive = useProject((s) => s.setActive);
  const removeMedia = useProject((s) => s.removeMedia);
  const local = useTranscript((s) => s.local);
  const jobs = useJobs((s) => s.jobs);
  const cancelJob = useJobs((s) => s.cancel);
  const removeJob = useJobs((s) => s.remove);
  const clearFinished = useJobs((s) => s.clearFinished);

  /** 每列右側一顆圖示：有沒有逐字稿；還沒有就是「語音辨識」按鈕。 */
  const rowStatus = (m: MediaItem, active: boolean) => {
    const wave = jobs.some((j) => j.kind === "waveform" && j.mediaId === m.id && j.status === "running");
    if (m.analysis === "analyzing" || wave) return <Spinner size={14} className="text-fg/60" />;
    if (m.analysis === "ready") {
      return (
        <span title={t("有逐字稿")} className="text-success">
          <Icon icon={Check} size={16} />
        </span>
      );
    }
    if (m.analysis === "error" && !active) {
      return (
        <span title={`${t("辨識失敗")}\n${m.error ?? ""}`} className="text-danger">
          <Icon icon={TriangleAlert} size={16} />
        </span>
      );
    }
    if (active) {
      return (
        <IconButton
          icon={ScanText}
          label={m.analysis === "error" ? `${t("重試")}\n${m.error ?? ""}` : t("語音辨識")}
          box="w-6 h-6"
          className={m.analysis === "error" ? "text-danger" : ""}
          onClick={(e) => {
            e.stopPropagation();
            onAnalyze(m.id);
          }}
        />
      );
    }
    return local[m.id] ? (
      <span title={t("波形就緒")} className="text-fg/40">
        <Icon icon={AudioLines} size={16} />
      </span>
    ) : null;
  };
  const finished = jobs.some((j) => j.status !== "running" && j.status !== "queued");

  return (
    <div className="shrink-0 bg-panel border-r border-fg/10 flex flex-col text-sm min-h-0" style={{ width }}>
      <div className="flex-1 min-h-0 overflow-auto">
        {media.map((m) => {
            const active = m.id === activeId;
            return (
              <div
                key={m.id}
                role="button"
                tabIndex={0}
                onClick={() => setActive(m.id)}
                onDoubleClick={() => playFromStart(m.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") setActive(m.id);
                }}
                title={[m.name, m.probe?.audio && `${m.probe.audio.codec} · ${Math.round(m.probe.audio.sample_rate / 1000)}k · ${m.probe.audio.channels}ch`, t("雙擊從頭播放")].filter(Boolean).join("\n")}
                className={`group flex items-center gap-2 px-3 py-2 border-b border-fg/5 cursor-pointer ${active ? "bg-fg/8" : "hover:bg-fg/5"}`}
              >
                <span className={`shrink-0 ${active ? "text-fg" : "text-fg/50"}`}>
                  <Icon icon={Music} size={16} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-fg/90">{m.name}</div>
                  <div className="text-[11px] text-fg/50 mono truncate">{m.probe ? formatDuration(m.probe.duration_ms) : "—"}</div>
                </div>
                {rowStatus(m, active)}
                <IconButton
                  icon={Trash}
                  label={t("移除")}
                  iconSize={14}
                  box="w-6 h-6"
                  className="opacity-0 group-hover:opacity-100"
                  onClick={(e) => {
                    e.stopPropagation();
                    cancelLocalAnalysis(m.id);
                    removeMedia(m.id);
                  }}
                />
              </div>
            );
          })}
        <div className="flex justify-center py-1">
          <IconButton icon={Plus} label={t("開啟音檔")} onClick={onOpen} />
        </div>
      </div>
      {jobs.length > 0 && (
        <div className="max-h-[38%] min-h-0 overflow-auto border-t border-fg/10">
          {finished && (
            <div className="flex justify-end px-2 pt-1">
              <IconButton icon={ListX} label={t("清除已完成")} box="w-6 h-6" onClick={clearFinished} />
            </div>
          )}
          {jobs
            .slice()
            .reverse()
            .map((j) => {
              const live = j.status === "running" || j.status === "queued";
              return (
                <div key={j.id} className="px-3 py-1.5 text-xs" title={[j.step, j.message].filter(Boolean).join("\n") || undefined}>
                  <div className="flex items-center gap-2">
                    {!live && <Icon icon={j.status === "done" ? Check : j.status === "error" ? TriangleAlert : X} size={14} className={j.status === "done" ? "text-success" : j.status === "error" ? "text-danger" : "text-fg/40"} />}
                    <span className="min-w-0 flex-1 truncate text-fg/75">{t(KIND_LABEL[j.kind])}</span>
                    {live && j.pct != null && <span className="mono text-fg/50">{Math.round(j.pct)}%</span>}
                    <IconButton icon={X} label={live ? t("取消") : t("移除")} iconSize={14} box="w-5 h-5" onClick={() => (live ? cancelJob(j.id) : removeJob(j.id))} />
                  </div>
                  {live && (
                    <div className="mt-1 h-1 overflow-hidden rounded-full bg-fg/10">
                      {j.pct == null ? (
                        <div className="progress-track h-full">
                          <div className="progress-thumb" />
                        </div>
                      ) : (
                        <div className="h-full bg-accent" style={{ width: `${Math.max(2, Math.min(100, j.pct))}%` }} />
                      )}
                    </div>
                  )}
                  {j.error && <div className="mt-1 break-all text-[11px] text-danger">{j.error}</div>}
                </div>
              );
            })}
        </div>
      )}
    </div>
  );
}
