// 最後更新：2026-12-26 05:45（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：刪字與播放位置改用多軌的剪輯；播放時不搶畫面
import { memo, useMemo } from "react";
import { LocateFixed } from "lucide-react";
import type { Sentence, Transcript } from "../analysis/types";
import { t, useLang } from "../i18n";
import { usePlayback } from "../store/playback";
import { wordIndexAt } from "../store/transcript";
import { formatMs } from "../time";
import { toOut, type Derived } from "../tracks/derive";
import { sameRow, type RowProps } from "./rowEquals";
import { useFollow } from "./useFollow";
import { useWordDrag } from "./useWordDrag";
import { useVirtual } from "../ui/useVirtual";
import { IconButton } from "../ui/index";

export interface TranscriptEditorProps {
  transcript: Transcript | null;
  d: Derived;
  /** 點一個字：播放線過去並選起來；shift = 從上次點的字選到這裡。 */
  onWordClick: (wordId: number, shift: boolean) => void;
  /** 按住拖過去：選 from 到 to。 */
  onWordDrag: (from: number, to: number) => void;
  onWordDragEnd: () => void;
  /** 雙擊：剪掉 / 放回來。 */
  onWordToggle: (wordId: number) => void;
  onWordMenu: (wordId: number, x: number, y: number) => void;
  /** 點句子前面的時間：選整句。 */
  onSentenceClick: (s: Sentence) => void;
  /** 目前的時間選取（標出落在範圍內的字）。 */
  selection: { startMs: number; endMs: number } | null;
  /** 搜尋命中的字（畫底色）；目前跳到的那一筆另外標起來。 */
  hitWordIds?: Set<number>;
  activeHitWordIds?: Set<number>;
}

/** 逐字稿：一句一列。劃線＝剪掉了；點字選取，拖過去選一段，Delete 剪掉。 */
export default function TranscriptEditor({
  transcript,
  d,
  selection,
  onWordClick,
  onWordDrag,
  onWordDragEnd,
  onWordToggle,
  onWordMenu,
  onSentenceClick,
  hitWordIds,
  activeHitWordIds,
}: TranscriptEditorProps) {
  const currentMs = usePlayback((s) => s.currentMs);
  const lang = useLang((s) => s.lang);

  const words = useMemo(() => transcript?.words ?? [], [transcript]);
  const activeIdx = useMemo(() => {
    const i = wordIndexAt(words, currentMs);
    return i >= 0 && words[i].endMs + 300 >= currentMs ? i : -1;
  }, [words, currentMs]);
  const activeWordId = activeIdx >= 0 ? words[activeIdx].id : -1;

  const cutWordIds = useMemo(() => new Set(d.cuts.flatMap((c) => c.wordIds)), [d.cuts]);

  const sentenceOf = useMemo(() => {
    const map = new Map<number, number>();
    transcript?.sentences.forEach((s) => s.wordIds.forEach((id) => map.set(id, s.id)));
    return map;
  }, [transcript]);
  const activeSentence = activeWordId >= 0 ? (sentenceOf.get(activeWordId) ?? -1) : -1;

  const rows = useMemo(() => transcript?.sentences ?? [], [transcript]);

  // 逐字稿是會跟著節目長度一起長的清單：57 分鐘就有 1140 句、將近一萬五千個 DOM 節點，
  // 三小時的錄音會是它的三倍。只畫看得到的那幾句。
  const rowKeys = useMemo(() => rows.map((s) => String(s.id)), [rows]);
  const v = useVirtual(rowKeys, 40);
  const win = rows.slice(v.start, v.end);
  const drag = useWordDrag(v.scrollRef, { extend: onWordDrag, done: onWordDragEnd });

  const follow = useFollow(v, activeSentence >= 0 ? String(activeSentence) : null, {
    rendered: win.some((s) => s.id === activeSentence),
    dragging: drag.dragging,
    // 停頓的時候沒有正在唸的字：回到剛唸完的那一句
    nowKey: () => {
      const i = rows.findIndex((s) => s.startMs > currentMs);
      const at = rows[i < 0 ? rows.length - 1 : Math.max(0, i - 1)];
      return at ? String(at.id) : null;
    },
  });

  if (!transcript) return null;

  return (
    <div key={lang} ref={v.scrollRef} onPointerDown={drag.onPointerDown} {...follow.on} data-testid="transcript" className="flex-1 min-h-0 overflow-auto px-4 py-3 text-[15px] leading-7 select-none">
      <div style={{ height: v.padTop }} />
      {win.map((s) => (
        <SentenceRow
          key={s.id}
          rowRef={v.measure(String(s.id))}
          sentence={s}
          atMs={toOut(d, s.startMs)}
          words={words}
          // **只把 activeWordId 傳給真的含有它的那一列。**
          // 傳給每一列的話，播放線每動一次、1140 個 memo 全部失效 ——
          // 實測 57 分鐘的節目每格要 274 毫秒（3.7 fps），而真正需要重畫的只有兩列。
          activeWordId={activeSentence === s.id ? activeWordId : -1}
          isActive={s.id === activeSentence}
          cutWordIds={cutWordIds}
          selection={selection}
          onWordClick={onWordClick}
          onWordToggle={onWordToggle}
          onWordMenu={onWordMenu}
          onSentenceClick={onSentenceClick}
          hitWordIds={hitWordIds}
          activeHitWordIds={activeHitWordIds}
        />
      ))}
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

const SentenceRow = memo(function SentenceRow({
  rowRef,
  sentence,
  atMs,
  words,
  activeWordId,
  isActive,
  cutWordIds,
  selection,
  onWordClick,
  onWordToggle,
  onWordMenu,
  onSentenceClick,
  hitWordIds,
  activeHitWordIds,
}: RowProps) {
  return (
    <div ref={rowRef} data-sid={sentence.id} className={`flex gap-3 rounded-md px-2 py-1 ${isActive ? "bg-accent/8" : ""}`}>
      <button type="button" onClick={() => onSentenceClick(sentence)} className="mono text-[11px] text-fg/35 hover:text-accent shrink-0 self-start pt-1.5 tabular-nums" title={t("選這一句")}>
        {formatMs(atMs, { millis: false })}
      </button>
      <div className="min-w-0 flex-1 flex flex-wrap">
        {sentence.wordIds.map((id) => {
          const w = words[id];
          if (!w) return null;
          const cls = [
            "word-chip",
            id === activeWordId ? "word-chip--active" : "",
            cutWordIds.has(id) ? "word-chip--cut" : "",
            selection && w.startMs < selection.endMs && w.endMs > selection.startMs ? "word-chip--sel" : "",
            activeHitWordIds?.has(id) ? "word-chip--hit word-chip--hit-active" : hitWordIds?.has(id) ? "word-chip--hit" : "",
          ]
            .filter(Boolean)
            .join(" ");
          return (
            <span
              key={id}
              data-wid={id}
              className={cls}
              onClick={(e) => onWordClick(id, e.shiftKey)}
              onDoubleClick={(e) => {
                e.preventDefault();
                onWordToggle(id);
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                onWordMenu(id, e.clientX, e.clientY);
              }}
            >
              {w.text}
            </span>
          );
        })}
      </div>
    </div>
  );
}, sameRow);
