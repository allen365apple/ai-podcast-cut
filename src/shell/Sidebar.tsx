// 最後更新：2026-12-29 21:17（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：拖素材時跟著滑鼠的換成一顆小圖示，不再是整列卡片蓋住時間軸
import { useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import { AudioLines, Check, ListX, Music, Plus, ScanText, Trash, TriangleAlert, X } from "lucide-react";
import Icon from "../ui/Icon";
import { IconButton, Spinner } from "../ui/index";
import { useT } from "../i18n";
import { cancelLocalAnalysis } from "../pipeline/waveform";
import { pause, seek, togglePlayback } from "../engine/player";
import { useEdits } from "../store/edits";
import { useJobs, type JobKind } from "../store/jobs";
import { useProject, type MediaItem } from "../store/project";
import { useTranscript } from "../store/transcript";
import { formatDuration } from "../time";
import * as A from "../commands/appActions";
import { endMediaDrag, MEDIA_DRAG, startMediaDrag } from "../timeline/mediaDrag";
import { dragHandle, Grip } from "./DockPanel";

/** 雙擊音檔：切過去從頭播。 */
function playFromStart(id: string) {
  useProject.getState().setActive(id);
  pause();
  seek(0);
  togglePlayback();
}

const KIND_LABEL: Record<JobKind, string> = {
  prepare: "前處理",
  waveform: "波形",
  analyze: "語音辨識",
  render: "輸出",
  separate: "去人聲",
  verify: "驗收",
  convert: "轉檔",
  merge: "合併",
  align: "對齊",
  outline: "分析章節",
  join: "接順",
  stems: "分軌",
  proof: "AI 校對",
  shownotes: "上架文案",
};

export default function Sidebar() {
  const t = useT();
  const onOpen = () => void A.openMedia();
  const onAnalyze = (mediaId: string) => A.analyzeWithPreflight(mediaId);
  const all = useProject((s) => s.media);
  // 分軌拆出來的檔案跟著主錄音走，不用自己佔一格
  const stems = useEdits((s) => s.stems);
  const media = useMemo(() => {
    const hide = new Set(Object.values(stems).flatMap((x) => x.list.flatMap((y) => (y.mediaId ? [y.mediaId] : []))));
    return hide.size ? all.filter((m) => !hide.has(m.id)) : all;
  }, [all, stems]);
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
  /** 拖的時候跟著滑鼠的小圖示。瀏覽器要它真的在頁面上才畫得出來，所以放在畫面外。 */
  const chip = useRef<HTMLDivElement>(null);
  const finished = jobs.some((j) => j.status !== "running" && j.status !== "queued");

  return (
    <div className="flex min-h-0 w-full flex-1 flex-col bg-panel text-sm" data-testid="media">
      <div {...dragHandle("media")} className="flex h-9 shrink-0 cursor-grab select-none items-center gap-1 border-b border-fg/8 pl-1 pr-1.5 active:cursor-grabbing">
        <Grip />
        <span className="min-w-0 flex-1 truncate text-[13px] font-medium leading-normal text-fg/80">{t("媒體")}</span>
        <IconButton icon={Plus} label={t("開啟音檔")} iconSize={15} onClick={onOpen} />
      </div>
      <div className="flex-1 min-h-0 overflow-auto">
        {media.map((m) => {
            const active = m.id === activeId;
            return (
              <div
                key={m.id}
                role="button"
                tabIndex={0}
                draggable={!active}
                onDragStart={(e) => {
                  e.dataTransfer.setData(MEDIA_DRAG, m.id);
                  e.dataTransfer.effectAllowed = "copy";
                  // 圖示放在滑鼠的左上方：預覽的片段從滑鼠往右長，才不會被蓋住
                  const c = chip.current;
                  if (c) e.dataTransfer.setDragImage(c, c.offsetWidth, c.offsetHeight);
                  startMediaDrag(m.id);
                }}
                onDragEnd={endMediaDrag}
                onClick={() => setActive(m.id)}
                onDoubleClick={() => playFromStart(m.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") setActive(m.id);
                }}
                title={[m.name, m.probe?.audio && `${m.probe.audio.codec} · ${Math.round(m.probe.audio.sample_rate / 1000)}k · ${m.probe.audio.channels}ch`, t("雙擊從頭播放"), !active && t("可以拖到時間軸")].filter(Boolean).join("\n")}
                className={`group flex items-center gap-2 px-3 py-2 border-b border-fg/5 cursor-pointer ${active ? "bg-fg/8" : "hover:bg-fg/5"}`}
              >
                <span className={`shrink-0 ${active ? "text-fg" : "text-fg/50"}`}>
                  <Icon icon={Music} size={16} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-fg/90">{m.name}</div>
                  <div className="text-[11px] text-fg/55 mono truncate">{m.probe ? formatDuration(m.probe.duration_ms) : "—"}</div>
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
      </div>
      {createPortal(
        <div ref={chip} aria-hidden data-testid="media-drag-chip" className="pointer-events-none fixed -left-24 top-0 grid h-7 w-7 place-items-center rounded-md border border-fg/20 bg-elevated text-fg">
          <Icon icon={Music} size={16} />
        </div>,
        document.body,
      )}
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
