// 最後更新：2026-12-25 22:53（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：類型改成色點＋字，數量用等寬字；沒開檔時不顯示篩選
import { useEffect, useMemo, useRef, useState } from "react";
import { Check, CheckCheck, ChevronLeft, ChevronRight, CircleHelp, Gauge, GitCompare, List, ListChecks, ListVideo, Play, Scissors, X } from "lucide-react";
import { candidateText } from "./group";
import { useVirtual } from "../ui/useVirtual";
import OpinionChips from "./OpinionChips";
import { useTranscript } from "../store/transcript";
import { KIND_LABEL, isActiveState, type Candidate, type CandidateKind, type DecisionState } from "../analysis/types";
import { useT } from "../i18n";
import { playRange } from "../preview/playerRef";
import { decisionCounts, useDecisions } from "../store/decisions";
import { usePlayback } from "../store/playback";
import { useProject } from "../store/project";
import { formatMs } from "../time";
import { EmptyState, Icon, IconButton, Segmented, Spinner } from "../ui/index";
import type { AnalysisState } from "../store/project";

const PANEL_KEY = "aicut:decisionsOpen";
const WIDTH_KEY = "aicut:decisionsWidth";
const WIDTH_MIN = 240;
const WIDTH_MAX = 560;
const WIDTH_DEFAULT = 300;

const KIND_ORDER: CandidateKind[] = ["filler", "stutter", "restart", "long_pause", "noise", "unclear", "rambling", "off_topic", "redo", "manual"];
const KIND_SWATCH: Record<CandidateKind, string> = {
  filler: "bg-kind-filler",
  stutter: "bg-kind-stutter",
  restart: "bg-kind-stutter",
  long_pause: "bg-kind-pause",
  noise: "bg-kind-noise",
  unclear: "bg-kind-unclear",
  rambling: "bg-kind-unclear",
  off_topic: "bg-kind-unclear",
  redo: "bg-kind-unclear",
  manual: "bg-kind-manual",
};

type StateFilter = "all" | "active" | "pending" | "rejected" | "conflict";

export default function DecisionPanel({
  mediaId,
  analysisState,
  onRerunRules,
  embedded = false,
}: {
  mediaId: string | null;
  analysisState: AnalysisState | null;
  onRerunRules: () => void;
  /** 嵌在右側欄裡：開合與寬度由 RightRail 管，這裡只畫內容。 */
  embedded?: boolean;
}) {
  const t = useT();
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem(PANEL_KEY) !== "0";
    } catch {
      return true;
    }
  });
  const toggle = () =>
    setOpen((v) => {
      try {
        localStorage.setItem(PANEL_KEY, v ? "0" : "1");
      } catch {
        /* ignore */
      }
      return !v;
    });
  const [width, setWidth] = useState<number>(() => {
    try {
      const v = Number(localStorage.getItem(WIDTH_KEY));
      return v >= WIDTH_MIN && v <= WIDTH_MAX ? v : WIDTH_DEFAULT;
    } catch {
      return WIDTH_DEFAULT;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(WIDTH_KEY, String(width));
    } catch {
      /* ignore */
    }
  }, [width]);
  const startResize = (e: React.PointerEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = width;
    const onMove = (ev: PointerEvent) => setWidth(Math.max(WIDTH_MIN, Math.min(WIDTH_MAX, startW + (startX - ev.clientX))));
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    document.body.style.userSelect = "none";
    document.body.style.cursor = "col-resize";
  };

  const candidates = useDecisions((s) => (mediaId ? s.candidates[mediaId] ?? EMPTY_C : EMPTY_C));
  const decisions = useDecisions((s) => (mediaId ? s.decisions[mediaId] ?? EMPTY_D : EMPTY_D));
  const selectedIds = useDecisions((s) => s.selectedIds);
  const select = useDecisions((s) => s.select);
  const decide = useDecisions((s) => s.decide);
  const bulkIds = useDecisions((s) => s.bulkIds);
  const setReviewing = useDecisions((s) => s.setReviewing);
  const words = useTranscript((s) => (mediaId ? s.byMedia[mediaId]?.words ?? EMPTY_W : EMPTY_W));
  const aggressiveness = useProject((s) => s.aggressiveness);
  const setAggressiveness = useProject((s) => s.setAggressiveness);
  const seek = usePlayback((s) => s.seek);
  const [stateFilter, setStateFilter] = useState<StateFilter>("all");
  const [kindFilter, setKindFilter] = useState<Set<CandidateKind>>(new Set());
  const [aggrDraft, setAggrDraft] = useState(aggressiveness);
  useEffect(() => setAggrDraft(aggressiveness), [aggressiveness]);

  const counts = useMemo(() => decisionCounts(candidates, decisions), [candidates, decisions]);
  // 兩個 agent 意見相反的筆數（沒開審核時恆為 0，篩選也就不會出現）
  const conflictCount = useMemo(() => candidates.reduce((n, c) => n + (decisions[c.id]?.conflict ? 1 : 0), 0), [candidates, decisions]);
  const removedMs = useMemo(
    () => candidates.reduce((s, c) => (isActiveState(decisions[c.id]?.state) ? s + (c.endMs - c.startMs) : s), 0),
    [candidates, decisions],
  );
  const visible = useMemo(
    () =>
      candidates.filter((c) => {
        const st = decisions[c.id]?.state ?? "pending";
        if (stateFilter === "active" && !isActiveState(st)) return false;
        if (stateFilter === "pending" && st !== "pending") return false;
        if (stateFilter === "rejected" && st !== "rejected") return false;
        if (stateFilter === "conflict" && !decisions[c.id]?.conflict) return false;
        if (kindFilter.size && !kindFilter.has(c.kind)) return false;
        return true;
      }),
    [candidates, decisions, stateFilter, kindFilter],
  );

  // 4560 筆候選全部鋪進 DOM 是 91200 個節點（含 13723 個 svg 圖示），
  // 之後每一次決策 React 都得把它們重新對帳一遍。只畫看得到的那幾列。
  const visibleKeys = useMemo(() => visible.map((c) => c.id), [visible]);
  const v = useVirtual(visibleKeys, 56);
  const rows = visible.slice(v.start, v.end);

  // 鍵盤在候選之間移動（[ / ]）時要把那一列捲進視野 ——
  // 它可能根本不在 DOM 裡，所以不能靠 scrollIntoView。
  const lastScrolled = useRef<string | null>(null);
  const firstSelected = selectedIds[0] ?? null;
  useEffect(() => {
    if (!firstSelected || firstSelected === lastScrolled.current) return;
    lastScrolled.current = firstSelected;
    v.scrollToKey(firstSelected);
  }, [firstSelected, v]);

  if (!embedded && !open) {
    return (
      <div className="w-7 shrink-0 bg-panel border-l border-fg/10 flex flex-col items-center pt-2">
        <IconButton icon={ChevronLeft} label={t("顯示決策面板")} iconSize={16} box="w-6 h-6" onClick={toggle} />
      </div>
    );
  }

  const onRow = (c: Candidate) => {
    select([c.id]);
    seek(Math.max(0, c.startMs - 300));
  };
  const preview = (c: Candidate) => {
    const active = isActiveState(decisions[c.id]?.state);
    select([c.id]);
    playRange(c.startMs - 1000, c.endMs + 1000, { skip: active });
  };

  return (
    <div
      className={embedded ? "flex-1 min-h-0 flex flex-col text-sm overflow-y-auto" : "shrink-0 bg-panel border-l border-fg/10 flex flex-col text-sm relative min-h-0"}
      style={embedded ? undefined : { width }}
    >
      {!embedded && <div onPointerDown={startResize} title={t("拖曳調整寬度")} className="absolute left-0 top-0 h-full w-1 cursor-col-resize hover:bg-accent/40 z-10" />}
      <div className="h-9 shrink-0 flex items-center gap-2 px-3 border-b border-fg/10">
        <span className="flex items-center gap-1.5 text-xs text-fg/60" title={t("候選數 / 目前剪掉的長度")}>
          <Icon icon={ListChecks} size={16} />
          <span className="mono">
            {counts.total} · −{formatMs(removedMs, { millis: false })}
          </span>
        </span>
        {/* 一次處理整批：放在標題列，跟下面「篩選」分開 */}
        <span className="ml-auto flex items-center">
          <IconButton icon={ListVideo} label={`${t("逐筆審核")}\n${t("待決")} ${counts.byState.pending}`} disabled={!mediaId || !counts.byState.pending} onClick={() => setReviewing(true)} />
          <IconButton
            icon={CheckCheck}
            label={t("全部接受（{n}）", { n: visible.length })}
            disabled={!mediaId || !visible.length}
            onClick={() => mediaId && bulkIds(mediaId, visible.map((c) => c.id), "accepted", t("批次接受"))}
          />
          <IconButton
            icon={X}
            label={t("全部拒絕（{n}）", { n: visible.length })}
            disabled={!mediaId || !visible.length}
            onClick={() => mediaId && bulkIds(mediaId, visible.map((c) => c.id), "rejected", t("批次拒絕"))}
          />
        </span>
        {!embedded && <IconButton icon={ChevronRight} label={t("收合面板")} iconSize={16} box="w-6 h-6" onClick={toggle} />}
      </div>

      <div className="shrink-0 px-3 py-2 border-b border-fg/10 space-y-2" hidden={!mediaId}>
        <div className="flex items-center gap-2 text-xs text-fg/60" title={analysisState !== "ready" ? `${t("激進度")}\n${t("分析後可調")}` : `${t("激進度")}\n${t("往右剪得多，往左剪得少")}`}>
        <Icon icon={Gauge} size={16} className="shrink-0" />
        <input
          type="range"
          min={0}
          max={100}
          value={aggrDraft}
          disabled={!mediaId || analysisState !== "ready"}
          onChange={(e) => setAggrDraft(Number(e.target.value))}
          onPointerUp={() => {
            if (aggrDraft !== aggressiveness) {
              setAggressiveness(aggrDraft);
              onRerunRules();
            }
          }}
          onKeyUp={() => {
            if (aggrDraft !== aggressiveness) {
              setAggressiveness(aggrDraft);
              onRerunRules();
            }
          }}
          className="min-w-0 flex-1 accent-[rgb(var(--c-fg)/0.7)]"
          aria-label={t("激進度")}
        />
        <span className="mono w-6 text-right">{aggrDraft}</span>
        </div>
        <Segmented<StateFilter>
          size="sm"
          full
          tight
          value={stateFilter}
          onChange={setStateFilter}
          options={[
            { value: "all", label: <span className="mono text-[11px]">{counts.total}</span>, icon: List, title: t("全部") },
            { value: "active", label: <span className="mono text-[11px]">{counts.byState.auto + counts.byState.accepted}</span>, icon: Scissors, title: t("要剪的") },
            { value: "pending", label: <span className="mono text-[11px]">{counts.byState.pending}</span>, icon: CircleHelp, title: t("待決") },
            { value: "rejected", label: <span className="mono text-[11px]">{counts.byState.rejected}</span>, icon: X, title: t("不剪的") },
            ...(conflictCount ? [{ value: "conflict" as const, label: <span className="mono text-[11px]">{conflictCount}</span>, icon: GitCompare, title: t("兩個 AI 意見相反") }] : []),
          ]}
        />
        <div className="flex flex-wrap gap-1">
          {KIND_ORDER.filter((k) => counts.byKind[k]).map((k) => (
            <button
              key={k}
              type="button"
              onClick={() =>
                setKindFilter((s) => {
                  const n = new Set(s);
                  if (n.has(k)) n.delete(k);
                  else n.add(k);
                  return n;
                })
              }
              aria-pressed={kindFilter.has(k)}
              className={`flex h-6 items-center gap-1.5 rounded-sm px-1.5 text-[11px] ${kindFilter.has(k) ? "bg-fg/12 text-fg" : "text-fg/60 hover:bg-fg/6"}`}
            >
              <span className={`h-2 w-2 rounded-xs ${KIND_SWATCH[k]}`} aria-hidden />
              {t(KIND_LABEL[k])} <span className="mono text-fg/40">{counts.byKind[k]}</span>
            </button>
          ))}
        </div>
      </div>

      <div ref={v.scrollRef} className="flex-1 min-h-[180px] overflow-auto">
        {!mediaId || !candidates.length ? (
          analysisState === "analyzing" ? (
            <EmptyState compact icon={ListChecks} title={<Spinner size={16} />} />
          ) : (
            <EmptyState compact icon={ListChecks} title={analysisState === "ready" ? t("沒有找到可剪的段落") : t("還沒分析")} hint={analysisState === "ready" ? t("把激進度往右調會放寬") : undefined} />
          )
        ) : (
          <>
            <div style={{ height: v.padTop }} />
            {rows.map((c) => {
            const d = decisions[c.id];
            const st: DecisionState = d?.state ?? "pending";
            const selected = selectedIds.includes(c.id);
            return (
              <div
                key={c.id}
                ref={v.measure(c.id)}
                data-cid={c.id}
                onClick={() => onRow(c)}
                title={[c.reason, d?.reason && d.origin === "llm" ? `AI：${d.reason}` : "", `${t("規則分數")} ${c.score.toFixed(2)}`].filter(Boolean).join("\n")}
                className={`px-3 py-1.5 border-b border-fg/5 cursor-pointer ${selected ? "bg-accent/12" : "hover:bg-fg/5"} ${st === "rejected" ? "opacity-50" : ""} ${d?.conflict ? "border-l-2 border-l-warning" : ""}`}
              >
                <div className="flex items-center gap-1.5">
                  <span className={`h-2 w-2 shrink-0 rounded-xs ${KIND_SWATCH[c.kind]}`} aria-hidden />
                  <span className="text-[11px] text-fg/60">{t(KIND_LABEL[c.kind])}</span>
                  <span className="mono text-[11px] text-fg/45">{formatMs(c.startMs, { millis: false })}</span>
                  <span className="mono text-[10px] text-fg/30">{((c.endMs - c.startMs) / 1000).toFixed(2)}s</span>
                  <span className="ml-auto flex items-center">
                    <IconButton icon={Play} label={t("預聽（P）")} iconSize={14} box="w-6 h-6" onClick={(e) => { e.stopPropagation(); preview(c); }} />
                    <IconButton
                      icon={Check}
                      label={st === "auto" ? `${t("接受（A）")}\n${t("規則自動接受")}` : t("接受（A）")}
                      iconSize={14}
                      box="w-6 h-6"
                      className={isActiveState(st) ? "text-success" : ""}
                      aria-pressed={isActiveState(st)}
                      onClick={(e) => {
                        e.stopPropagation();
                        decide(mediaId, [c.id], "accepted");
                      }}
                    />
                    <IconButton
                      icon={X}
                      label={t("拒絕（R）")}
                      iconSize={14}
                      box="w-6 h-6"
                      className={st === "rejected" ? "text-danger" : ""}
                      aria-pressed={st === "rejected"}
                      onClick={(e) => {
                        e.stopPropagation();
                        decide(mediaId, [c.id], "rejected");
                      }}
                    />
                  </span>
                </div>
                {(() => {
                  const text = candidateText(c, words);
                  return text ? <div className="truncate text-sm leading-5 text-fg/90">{text}</div> : null;
                })()}
                <OpinionChips decision={d} />
              </div>
            );
            })}
            <div style={{ height: v.padBottom }} />
          </>
        )}
      </div>
    </div>
  );
}

const EMPTY_C: Candidate[] = [];
const EMPTY_W: never[] = [];
const EMPTY_D: Record<string, never> = {};
