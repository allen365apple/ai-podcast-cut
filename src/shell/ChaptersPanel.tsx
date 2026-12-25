// 最後更新：2026-12-26 03:20（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：時間改成剪完之後的時間
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { ArchiveRestore, Bot, ChevronDown, ChevronRight, ListTree, MessagesSquare, Play, RefreshCw, Trash2, WandSparkles } from "lucide-react";
import { activeCuts, coverage, joinMeta } from "../analysis/cuts";
import { joinedSentences, joinSpot } from "../analysis/join";
import { cutRangeOf, restoreRangeOf, sentenceText, spanOf, transcriptKey, type Outline, type OutlinePart, type OutlinePoint } from "../analysis/outline";
import type { Candidate, DecisionMap, Transcript } from "../analysis/types";
import { useT } from "../i18n";
import { runJoin } from "../pipeline/join";
import { runOutline } from "../pipeline/outline";
import { jumpTo, playRange } from "../preview/playerRef";
import { useDecisions } from "../store/decisions";
import { useJobs } from "../store/jobs";
import { useOutline } from "../store/outline";
import { usePlayback } from "../store/playback";
import { selectActiveMedia, useProject } from "../store/project";
import { aiState, agentBackend, useSettings } from "../store/settings";
import { useTimeline } from "../store/timeline";
import { useTranscript } from "../store/transcript";
import { useUi } from "../store/ui";
import { formatDuration } from "../time";
import { toOut } from "../timeline/axis";
import { cutRanges, restoreRange, revertJoin } from "../timeline/selectionActions";
import { Button, EmptyState, IconButton, Spinner } from "../ui/index";
import Icon from "../ui/Icon";

const EMPTY_C: Candidate[] = [];
const EMPTY_D: DecisionMap = {};
/** 剪掉九成以上就當作整塊不要了（頭尾可能留了一點呼吸）。 */
const GONE = 0.9;

const NO_JOINS: ReadonlyMap<string, Candidate> = new Map();

type Block = Pick<OutlinePoint, "from" | "to">;

/** 右側：AI 分好的章節。點一下跳過去聽，垃圾桶整塊剪掉。 */
export default function ChaptersPanel({ width }: { width: number }) {
  const t = useT();
  const media = useProject(selectActiveMedia);
  const mediaId = media?.id ?? null;
  const transcript = useTranscript((s) => (mediaId ? (s.byMedia[mediaId] ?? null) : null));
  const stored = useOutline((s) => (mediaId ? (s.byMedia[mediaId] ?? null) : null));
  const candidates = useDecisions((s) => (mediaId ? (s.candidates[mediaId] ?? EMPTY_C) : EMPTY_C));
  const decisions = useDecisions((s) => (mediaId ? (s.decisions[mediaId] ?? EMPTY_D) : EMPTY_D));
  const job = useJobs((s) => s.jobs.filter((j) => j.kind === "outline" && j.mediaId === mediaId).pop() ?? null);
  const busy = job?.status === "running";
  const noAi = useSettings((x) => ["missing", "login", "unset"].includes(aiState(agentBackend(), x)));
  const outline = stored && transcript && stored.transcript === transcriptKey(transcript) ? stored : null;
  const cuts = useMemo(() => activeCuts(candidates, decisions), [candidates, decisions]);
  const joins = useMemo(() => (outline && transcript ? joinsAfter(outline, transcript, cuts) : NO_JOINS), [outline, transcript, cuts]);
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());

  if (!mediaId || !transcript) return <div className="shrink-0 border-l border-fg/10 bg-panel" style={{ width }} />;

  const run = () => void runOutline(mediaId);
  const toggle = (id: string) =>
    setClosed((s) => {
      const next = new Set(s);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  return (
    <aside data-testid="chapters" className="flex min-h-0 shrink-0 flex-col border-l border-fg/10 bg-panel" style={{ width }}>
      <div className="flex h-9 shrink-0 items-center gap-1 border-b border-fg/8 pl-3 pr-1.5">
        <span className="flex-1 text-[13px] font-medium text-fg/80">{t("章節")}</span>
        {busy ? <Spinner size={14} className="mx-1.5 text-accent" /> : outline && <IconButton icon={RefreshCw} label={t("重新分析章節")} iconSize={14} onClick={run} />}
      </div>
      {outline ? (
        <div className="min-h-0 flex-1 overflow-y-auto pb-4">
          {outline.parts.map((p) => (
            <Part key={p.id} part={p} mediaId={mediaId} transcript={transcript} cuts={cuts} joins={joins} open={!closed.has(p.id)} onToggle={() => toggle(p.id)} />
          ))}
        </div>
      ) : (
        <EmptyState
          compact
          className="flex-1"
          icon={noAi ? Bot : ListTree}
          title={busy ? t("AI 正在讀逐字稿") : noAi ? t("分析章節要先接上 AI") : job?.status === "error" ? <span className="break-words text-danger">{job.error}</span> : t("還沒有章節")}
          hint={busy ? t("一集大約一分鐘，推理越強越久") : undefined}
          action={
            busy ? undefined : noAi ? (
              // 選單是「點外面就關」，等這一下放開再打開
              <Button variant="primary" onClick={() => setTimeout(() => useUi.getState().setAiMenu(true))}>
                {t("接上 AI")}
              </Button>
            ) : (
              <span className="flex gap-2">
                <Button variant="primary" onClick={run}>
                  {t("分析章節")}
                </Button>
                {job?.status === "error" && <Button onClick={() => setTimeout(() => useUi.getState().setAiMenu(true))}>{t("換 AI")}</Button>}
              </span>
            )
          }
        />
      )}
    </aside>
  );
}

/**
 * 刪掉的小重點 → 它下面要不要放接點。連著刪好幾塊只有一個接點，放在最後那一塊下面。
 */
function joinsAfter(outline: Outline, t: Transcript, cuts: Candidate[]): ReadonlyMap<string, Candidate> {
  const out = new Map<string, Candidate>();
  if (!cuts.length) return out;
  const points = outline.parts.flatMap((p) => p.points);
  const gone = points.map((x) => isGone(t, cuts, x));
  points.forEach((x, i) => {
    if (!gone[i] || gone[i + 1] || i === points.length - 1) return;
    const cut = cuts.find((c) => coverage([c], spanOf(t, x.to, x.to), true) >= 0.5);
    if (cut && joinSpot(t, cuts, cut)) out.set(x.id, cut);
  });
  return out;
}

function Part({
  part,
  mediaId,
  transcript,
  cuts,
  joins,
  open,
  onToggle,
}: {
  part: OutlinePart;
  mediaId: string;
  transcript: Transcript;
  cuts: Candidate[];
  joins: ReadonlyMap<string, Candidate>;
  open: boolean;
  onToggle: () => void;
}) {
  const t = useT();
  const join = (id: string) => {
    const cut = joins.get(id);
    return cut && <JoinRow cut={cut} mediaId={mediaId} transcript={transcript} />;
  };
  const gone = isGone(transcript, cuts, part);
  return (
    <section>
      <Row block={part} title={part.title} tip={part.summary} gone={gone} mediaId={mediaId} transcript={transcript} head>
        <IconButton icon={open ? ChevronDown : ChevronRight} label={open ? t("收合") : t("展開")} iconSize={14} box="h-6 w-6" onClick={onToggle} />
      </Row>
      {open
        ? part.points.map((x) => (
            <Fragment key={x.id}>
              <Row block={x} title={x.title} chat={x.chat} gone={gone || isGone(transcript, cuts, x)} mediaId={mediaId} transcript={transcript} />
              {join(x.id)}
            </Fragment>
          ))
        : join(part.points[part.points.length - 1].id)}
    </section>
  );
}

const isGone = (t: Transcript, cuts: Candidate[], b: Block) => coverage(cuts, spanOf(t, b.from, b.to), true) >= GONE;

function Row({
  block,
  title,
  tip,
  chat = false,
  gone,
  head = false,
  mediaId,
  transcript,
  children,
}: {
  block: Block;
  title: string;
  tip?: string;
  chat?: boolean;
  gone: boolean;
  head?: boolean;
  mediaId: string;
  transcript: Transcript;
  children?: React.ReactNode;
}) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const span = spanOf(transcript, block.from, block.to);
  const until = transcript.sentences[block.to + 1]?.startMs ?? Infinity;
  const here = usePlayback((s) => s.currentMs >= span.startMs - 1 && s.currentMs < until);
  const playing = usePlayback((s) => s.playing);
  const axis = useTimeline((s) => s.axis);
  const at = toOut(axis, span.startMs);
  // 剪掉的顯示原本多長，其他的是剪完之後的長度
  const len = gone ? span.endMs - span.startMs : toOut(axis, span.endMs, "prev") - at;
  const now = here && !head;
  useEffect(() => {
    if (now && playing) ref.current?.scrollIntoView({ block: "nearest" });
  }, [now, playing]);

  const go = () => {
    jumpTo(span.startMs);
    // 一起選起來：波形與逐字稿看得到這一塊有多長，也可以直接按 Delete
    useTimeline.getState().setSelection({ ...cutRangeOf(transcript, block.from, block.to), words: true });
  };
  const cut = () => {
    cutRanges(mediaId, [cutRangeOf(transcript, block.from, block.to)], t("剪掉「{title}」", { title }));
    useTimeline.getState().setSelection(null);
  };

  return (
    <div
      ref={ref}
      data-block={`${head ? "part" : "point"}-${block.from}`}
      data-gone={gone || undefined}
      className={`group flex items-start gap-1 pr-1.5 ${head ? "sticky top-0 z-10 mt-1 border-t border-fg/8 bg-panel pl-1 pt-1" : "pl-8"} ${now ? "bg-accent/10" : "hover:bg-fg/5"}`}
    >
      {children}
      <button type="button" onClick={go} title={tip || undefined} className="flex min-w-0 flex-1 items-baseline gap-2 py-1 text-left focus-visible:outline-2 focus-visible:outline-accent/60">
        <span className="mono w-10 shrink-0 text-right text-[11px] text-fg/40">{formatDuration(at)}</span>
        <span className={`min-w-0 flex-1 text-[13px] leading-snug ${head ? "font-medium" : ""} ${gone ? "text-fg/35 line-through" : head ? "text-fg" : "text-fg/75"}`}>
          {title}
        </span>
        {chat && (
          <span title={t("閒聊或試音")} className="shrink-0 self-center text-warning">
            <Icon icon={MessagesSquare} size={13} />
          </span>
        )}
        <span title={t("長度")} className="mono shrink-0 text-[11px] text-fg/35">
          {formatDuration(Math.max(0, len))}
        </span>
      </button>
      {gone ? (
        <IconButton icon={ArchiveRestore} label={t("放回來")} iconSize={14} box="mt-0.5 h-6 w-6" onClick={() => void restoreRange(mediaId, restoreRangeOf(transcript, block.from, block.to))} />
      ) : (
        <IconButton icon={Trash2} label={head ? t("剪掉整段") : t("剪掉")} iconSize={14} box="mt-0.5 h-6 w-6" className="opacity-45 group-hover:opacity-100" onClick={cut} />
      )}
    </div>
  );
}

const SNIP = 18;

/** 接點：前面停在哪一句、後面從哪一句接。聽聽看，不順就讓 AI 找更好的位置。 */
function JoinRow({ cut, mediaId, transcript }: { cut: Candidate; mediaId: string; transcript: Transcript }) {
  const t = useT();
  const joining = useOutline((s) => s.joining.has(cut.id));
  const ends = useMemo(() => joinedSentences(transcript, cut), [transcript, cut]);
  const meta = joinMeta(cut);
  if (!ends) return null;
  const left = sentenceText(transcript, ends.left);
  const right = sentenceText(transcript, ends.right);
  return (
    <div data-join={cut.id} className="my-0.5 ml-[52px] mr-1.5 flex items-center gap-0.5 border-l-2 border-accent/50 pl-2">
      <div className="min-w-0 flex-1 py-0.5 text-[12px] leading-snug text-fg/60">
        <div className="truncate" title={left}>
          {left.length > SNIP ? `…${left.slice(-SNIP)}` : left}
        </div>
        <div className="truncate" title={right}>
          {right}
        </div>
      </div>
      <IconButton icon={Play} label={t("聽接起來的樣子")} iconSize={14} box="h-6 w-6" onClick={() => playRange(Math.max(0, cut.startMs - 3000), cut.endMs + 4000, { skip: true })} />
      {joining ? (
        <span className="grid h-6 w-6 place-items-center">
          <Spinner size={14} className="text-accent" />
        </span>
      ) : (
        <IconButton
          icon={WandSparkles}
          label={meta ? [meta.reason, t("按一下還原")].filter(Boolean).join("\n") : t("讓 AI 接順")}
          iconSize={14}
          box="h-6 w-6"
          active={!!meta}
          onClick={() => (meta ? revertJoin(mediaId, cut) : void runJoin(mediaId, cut.id))}
        />
      )}
    </div>
  );
}
