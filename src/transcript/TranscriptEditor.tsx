// 最後更新：2026-12-28 11:43（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：點開剪掉的記號，可以直接聽接起來的樣子
import { Fragment, memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArchiveRestore, LocateFixed, Play, Square } from "lucide-react";
import type { Transcript } from "../analysis/types";
import { pause, playRange, seek } from "../engine/player";
import { t, useLang } from "../i18n";
import { usePlayback } from "../store/playback";
import { wordIndexAt } from "../store/transcript";
import { formatMs } from "../time";
import { derivedOf } from "../tracks/current";
import { toOut, type Derived } from "../tracks/derive";
import { caretAt, cutRuns, keepOpen, paragraphs, picked, spaced, stillOpen, type CutRun, type Para } from "./paragraphs";
import { sameRow, type RowProps } from "./rowEquals";
import { hearRange } from "./seam";
import { useFollow } from "./useFollow";
import { useWordDrag } from "./useWordDrag";
import { useVirtual } from "../ui/useVirtual";
import { IconButton } from "../ui/index";

export interface TranscriptEditorProps {
  transcript: Transcript | null;
  d: Derived;
  /** 從第 from 個字縫拖到第 to 個字縫（往左拖 to 比較小）；第 n 個字縫＝第 n 個字的前面。 */
  onSelect: (from: number, to: number) => void;
  /** 拖完放開。 */
  onSelectEnd: () => void;
  /** 點在第 at 個字的前面；shift = 從上次點的地方選到這裡。 */
  onCaret: (at: number, shift: boolean) => void;
  onWordMenu: (wordId: number, x: number, y: number) => void;
  /** 選一整句（連點兩下）或一整段（點左邊的時間）。 */
  onPickRange: (from: number, to: number) => void;
  onRestore: (r: CutRun) => void;
  /** 目前的時間選取（標出落在範圍內的字）。 */
  selection: { startMs: number; endMs: number } | null;
  /** 搜尋命中的字（畫底色）；目前跳到的那一筆另外標起來。 */
  hitWordIds?: Set<number>;
  activeHitWordIds?: Set<number>;
}

/** 逐字稿：跟編輯文件一樣，按住拖過去選字，Delete 剪掉。剪掉的字收成一個記號，點開可以放回來。 */
export default function TranscriptEditor({
  transcript,
  d,
  selection,
  onSelect,
  onSelectEnd,
  onCaret,
  onWordMenu,
  onPickRange,
  onRestore,
  hitWordIds,
  activeHitWordIds,
}: TranscriptEditorProps) {
  const currentMs = usePlayback((s) => s.currentMs);
  const playing = usePlayback((s) => s.playing);
  const lang = useLang((s) => s.lang);
  /** 點開來看的那一段剪掉的字。 */
  const [opened, setOpened] = useState<ReadonlySet<number> | null>(null);

  const words = useMemo(() => transcript?.words ?? [], [transcript]);
  const cutWordIds = useMemo(() => new Set(d.cuts.flatMap((c) => c.wordIds)), [d.cuts]);
  // 播放中＝正在唸的字；停著＝游標後面的那個字
  const activeIdx = useMemo(() => {
    const i = wordIndexAt(words, currentMs);
    if (!playing) return caretAt(words, i, currentMs, cutWordIds);
    return i >= 0 && words[i].endMs + 300 >= currentMs ? i : -1;
  }, [words, currentMs, playing, cutWordIds]);
  const activeWordId = activeIdx >= 0 ? words[activeIdx].id : -1;

  const runs = useMemo(() => cutRuns(words, cutWordIds), [words, cutWordIds]);
  const marks = useMemo(() => new Map(runs.map((r) => [r.from, r])), [runs]);
  const tails = useMemo(() => new Map(runs.map((r) => [r.to, r])), [runs]);
  const hidden = useMemo(() => {
    const out = new Set<number>();
    for (const r of runs) {
      const inside = (id: number) => id >= r.from && id <= r.to;
      // 搜尋跳到剪掉的字：打開來才看得到
      if (stillOpen(r, opened) || (activeHitWordIds && [...activeHitWordIds].some(inside))) continue;
      for (let id = r.from; id <= r.to; id++) out.add(id);
    }
    return out;
  }, [runs, opened, activeHitWordIds]);

  // 復原、換檔之後那一段已經不在了：忘掉它，下次剪同一段才不會一剪就是打開的
  useEffect(() => {
    setOpened((o) => o && keepOpen(o, cutWordIds));
  }, [cutWordIds]);
  useEffect(() => setOpened(null), [d.mediaId]);

  const paras = useMemo(() => paragraphs(transcript?.sentences ?? []), [transcript?.sentences]);
  const { sentenceOf, paraOf } = useMemo(() => {
    const sentenceOf = new Map<number, number>();
    const paraOf = new Map<string, string>();
    for (const p of paras)
      for (const s of p.sentences) {
        paraOf.set(String(s.id), p.key);
        for (const id of s.wordIds) sentenceOf.set(id, s.id);
      }
    return { sentenceOf, paraOf };
  }, [paras]);
  const activeSentence = activeWordId >= 0 ? (sentenceOf.get(activeWordId) ?? -1) : -1;

  // 整段都剪掉、記號又在前一段的：不留一列空白
  const rows = useMemo(() => paras.filter((p) => p.sentences.some((s) => s.wordIds.some((id) => !hidden.has(id) || marks.has(id)))), [paras, hidden, marks]);

  // 逐字稿是會跟著節目長度一起長的清單：57 分鐘就有將近一萬五千個 DOM 節點，
  // 三小時的錄音會是它的三倍。只畫看得到的那幾段。
  const rowKeys = useMemo(() => rows.map((p) => p.key), [rows]);
  const v = useVirtual(rowKeys, 120, 3);
  const win = rows.slice(v.start, v.end);
  // 選完字播放線會移到選取的開頭，拖很長的時候那裡已經捲出去了；點在打開來看的剪掉的字上，
  // 播放線會落到整段後面。手都還在這裡，畫面不要跟過去
  const quietJump = useRef(-1);
  const quietly = useCallback((run: () => void) => {
    const before = usePlayback.getState().jumps;
    run();
    const now = usePlayback.getState().jumps;
    if (now !== before) quietJump.current = now;
  }, []);
  const drag = useWordDrag(v.scrollRef, {
    select: onSelect,
    done: () => quietly(onSelectEnd),
    caret: (at, shift) => quietly(() => onCaret(at, shift)),
  });

  const { scrollToKey } = v;
  const scrollToSentence = useCallback((key: string, opts: { block: "center" | "page" }) => scrollToKey(paraOf.get(key) ?? key, opts), [scrollToKey, paraOf]);
  const follow = useFollow({ scrollRef: v.scrollRef, scrollTo: scrollToSentence }, activeSentence >= 0 ? String(activeSentence) : null, {
    dragging: drag.dragging,
    quietJump,
    // 停頓的時候沒有正在唸的字：回到剛唸完的那一句
    nowKey: () => {
      const list = transcript?.sentences ?? [];
      const i = list.findIndex((s) => s.startMs > currentMs);
      const at = list[i < 0 ? list.length - 1 : Math.max(0, i - 1)];
      return at ? String(at.id) : null;
    },
  });

  const onParaClick = useCallback(
    (p: Para) => {
      const tail = p.sentences[p.sentences.length - 1].wordIds;
      quietly(() => onPickRange(p.sentences[0].wordIds[0], tail[tail.length - 1]));
    },
    [onPickRange, quietly],
  );
  const onCutToggle = useCallback((r: CutRun) => setOpened((o) => (stillOpen(r, o) ? null : new Set(Array.from({ length: r.to - r.from + 1 }, (_, i) => r.from + i)))), []);
  const onCutRestore = useCallback(
    (r: CutRun) => {
      setOpened(null);
      onRestore(r);
    },
    [onRestore],
  );

  // 聽剪掉之後接起來順不順：播前後幾秒，播完播放線停在接起來的地方。再按一次就停
  const preview = usePlayback((s) => s.preview);
  const [heard, setHeard] = useState<{ from: number; preview: object | null }>({ from: -1, preview: null });
  const hearingId = preview && heard.preview === preview ? heard.from : -1;
  const { mediaId } = d;
  const onCutHear = useCallback(
    (r: CutRun) => {
      const x = hearRange(derivedOf(mediaId), r);
      const now = usePlayback.getState().preview;
      if (now && now.startMs === x.startMs && now.endMs === x.endMs) return pause();
      quietly(() => playRange(x.startMs, x.endMs, () => quietly(() => seek(x.atMs))));
      setHeard({ from: r.from, preview: usePlayback.getState().preview });
    },
    [quietly, mediaId],
  );

  if (!transcript) return null;

  const wordAt = (e: React.MouseEvent) => {
    const id = (e.target as Element).closest<HTMLElement>("[data-wid]")?.dataset.wid;
    return id == null ? null : Number(id);
  };

  return (
    <div
      key={lang}
      ref={v.scrollRef}
      onPointerDown={drag.onPointerDown}
      onDoubleClick={(e) => {
        const id = wordAt(e);
        const s = id === null ? undefined : transcript.sentences.find((x) => x.id === sentenceOf.get(id));
        if (s) quietly(() => onPickRange(s.wordIds[0], s.wordIds[s.wordIds.length - 1]));
      }}
      onContextMenu={(e) => {
        const id = wordAt(e);
        if (id === null) return;
        e.preventDefault();
        onWordMenu(id, e.clientX, e.clientY);
      }}
      {...follow.on}
      data-testid="transcript"
      className="flex-1 min-h-0 cursor-text overflow-auto px-5 py-3 select-none"
    >
      <div style={{ height: v.padTop }} />
      {win.map((p) => {
        // **只把 activeWordId 傳給真的含有它的那一段。**
        // 傳給每一段的話，播放線每動一次、所有的 memo 全部失效 ——
        // 實測 57 分鐘的節目每格要 274 毫秒（3.7 fps），而真正需要重畫的只有兩段。
        const here = activeSentence >= 0 && paraOf.get(String(activeSentence)) === p.key ? activeWordId : -1;
        return (
          <ParaRow
            key={p.key}
            rowRef={v.measure(p.key)}
            para={p}
            atMs={toOut(d, p.startMs)}
            words={words}
            activeWordId={playing ? here : -1}
            caretWordId={playing || selection ? -1 : here}
            cutWordIds={cutWordIds}
            hidden={hidden}
            marks={marks}
            tails={tails}
            hearingId={hearingId}
            selection={selection}
            onParaClick={onParaClick}
            onCutToggle={onCutToggle}
            onCutRestore={onCutRestore}
            onCutHear={onCutHear}
            hitWordIds={hitWordIds}
            activeHitWordIds={activeHitWordIds}
          />
        );
      })}
      <div style={{ height: v.padBottom }} />
      {follow.away && (
        // 晚一點才淡入：點一個字的時候也會放手一瞬間，不要閃一下
        <div className="sticky bottom-0 z-10 flex h-0 items-end justify-end [animation:modal-backdrop-in_.14s_.25s_both]">
          <IconButton icon={LocateFixed} label={t("回到正在播的地方")} onClick={follow.back} className="border border-fg/10 bg-elevated shadow-e2" data-testid="follow-back" />
        </div>
      )}
    </div>
  );
}

/** 按了不搶焦點：接著按空白鍵還是播放，不是再按一次這顆。 */
const keepFocus = (e: React.MouseEvent) => e.preventDefault();

const ParaRow = memo(function ParaRow({
  rowRef,
  para,
  atMs,
  words,
  activeWordId,
  caretWordId,
  cutWordIds,
  hidden,
  marks,
  tails,
  hearingId,
  selection,
  onParaClick,
  onCutToggle,
  onCutRestore,
  onCutHear,
  hitWordIds,
  activeHitWordIds,
}: RowProps) {
  const cutText = (r: CutRun) => {
    const text = words.slice(r.from, Math.min(r.to + 1, r.from + 60)).map((w, i, a) => spaced(w.text, a[i + 1]?.text)).join("");
    return r.to - r.from >= 60 ? `${text}…` : text;
  };
  return (
    <div ref={rowRef} data-pid={para.id} className="flex gap-4 py-2">
      <button
        type="button"
        onMouseDown={keepFocus}
        onClick={() => onParaClick(para)}
        className="mono w-12 shrink-0 cursor-pointer self-start pt-1.5 text-right text-[11px] text-fg/35 tabular-nums hover:text-accent"
        title={t("選這一段")}
      >
        {formatMs(atMs, { millis: false })}
      </button>
      <p className="min-w-0 max-w-[46rem] flex-1 text-[16px] leading-[2] break-words">
        {para.sentences.map((s) => {
          const shown = s.wordIds.filter((id) => words[id] && !hidden.has(id));
          const tail = shown[shown.length - 1];
          const nodes = s.wordIds.map((id) => {
            const w = words[id];
            if (!w) return null;
            const run = marks.get(id);
            const off = hidden.has(id);
            const hearing = id === hearingId;
            if (off && !run) return null;
            const cls = [
              "word-chip",
              id === tail ? "word-chip--end" : "",
              id === activeWordId ? "word-chip--active" : "",
              id === caretWordId ? "word-chip--caret" : "",
              cutWordIds.has(id) ? "word-chip--cut" : "",
              picked(w, selection) ? "word-chip--sel" : "",
              activeHitWordIds?.has(id) ? "word-chip--hit word-chip--hit-active" : hitWordIds?.has(id) ? "word-chip--hit" : "",
            ]
              .filter(Boolean)
              .join(" ");
            // 打開著的那一串，最後一個字後面放「放回來」
            const back = off ? undefined : tails.get(id);
            return (
              <Fragment key={id}>
                {run && (
                  <button
                    type="button"
                    data-cut={run.from}
                    aria-expanded={!off}
                    onMouseDown={keepFocus}
                    onClick={() => onCutToggle(run)}
                    className={`cut-mark ${off && picked(w, selection) ? "cut-mark--sel" : ""}`}
                    title={t("剪掉了 {len}：{text}", { len: formatMs(run.endMs - run.startMs, { millis: false }), text: cutText(run) })}
                  >
                    ⋯
                  </button>
                )}
                {run && !off && (
                  <button type="button" data-hear={run.from} onMouseDown={keepFocus} onClick={() => onCutHear(run)} className="cut-tool cut-tool--main" title={hearing ? t("停止") : t("聽接起來的樣子")} aria-label={hearing ? t("停止") : t("聽接起來的樣子")}>
                    {hearing ? <Square size={12} fill="currentColor" /> : <Play size={14} fill="currentColor" />}
                  </button>
                )}
                {!off && (
                  <span data-wid={id} className={cls}>
                    {spaced(w.text, id === tail ? undefined : words[id + 1]?.text)}
                  </span>
                )}
                {back && (
                  <button type="button" data-restore={back.to} onMouseDown={keepFocus} onClick={() => onCutRestore(back)} className="cut-tool" title={t("放回來")} aria-label={t("放回來")}>
                    <ArchiveRestore size={15} />
                  </button>
                )}
              </Fragment>
            );
          });
          return (
            <span key={s.id} data-sid={s.id}>
              {nodes}
            </span>
          );
        })}
      </p>
    </div>
  );
}, sameRow);
