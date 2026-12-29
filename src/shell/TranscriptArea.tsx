// 最後更新：2026-12-29 18:13（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：選字之後可以按「問 AI」引用到對話；字的右鍵可以複製文字
import { useCallback, useMemo, useRef, useState } from "react";
import { ArchiveRestore, Copy, Pencil, Scissors } from "lucide-react";
import { coverage } from "../analysis/cuts";
import { correctAll, correctWord, occurrences } from "../analysis/correct";
import { addHotword, parseHotwords, serializeHotwords } from "../analysis/hotwords";
import type { TextHit } from "../analysis/textSearch";
import { analyzeWithPreflight, importTranscript } from "../commands/appActions";
import { formatShortcut } from "../commands/shortcut";
import { seekSrc } from "../engine/player";
import { useT } from "../i18n";
import { quoteOf } from "../assistant/quote";
import { useChat } from "../store/chat";
import { flipPanel, inFront } from "../store/dock";
import { usePlayback } from "../store/playback";
import { selectActiveMedia, useProject } from "../store/project";
import { useSettings } from "../store/settings";
import { useTimeline } from "../store/timeline";
import { useTranscript } from "../store/transcript";
import { useUi } from "../store/ui";
import WaveContextMenu, { type MenuItem } from "../timeline/WaveContextMenu";
import { copyWithText, deleteSelected, nudgeCut, restoreRange, restoreSelected, selectedSource } from "../timeline/actions";
import { derivedOf, useDerived } from "../tracks/current";
import type { CutRun } from "../transcript/paragraphs";
import TextViewBar from "../transcript/TextViewBar";
import TranscriptEditor from "../transcript/TranscriptEditor";
import TranscriptPlaceholder from "../transcript/TranscriptPlaceholder";
import TranscriptSearch from "../transcript/TranscriptSearch";
import { toast, uiPrompt } from "../ui";
import { withOrigin } from "../journal/store";

/**
 * 逐字稿區：標題與檢視列、搜尋列、逐字稿本體（或還沒有逐字稿時的佔位）、字的右鍵。
 */
export default function TranscriptArea() {
  const t = useT();
  const active = useProject(selectActiveMedia);
  const mediaId = active?.id ?? null;
  const transcript = useTranscript((s) => (mediaId ? s.byMedia[mediaId] ?? null : null));
  const d = useDerived(mediaId);
  const words = useTimeline((s) => s.words);
  const clips = useTimeline((s) => s.clips);
  const range = useTimeline((s) => s.range);
  const setWords = useTimeline((s) => s.setWords);
  // 時間軸上選一段，逐字稿也標出來；跳著選好幾段的不標
  const selection = useMemo(() => {
    if (words) return words;
    const src = clips.length || range ? selectedSource() : [];
    return src.length === 1 ? src[0] : null;
  }, [words, clips, range, d]); // eslint-disable-line react-hooks/exhaustive-deps
  const searchOpen = useUi((s) => s.transcriptSearch);
  const setSearchOpen = useUi((s) => s.setTranscriptSearch);
  // handler 要穩住識別，所以讀 ref 而不是把這兩個放進依賴
  const transcriptRef = useRef(transcript);
  transcriptRef.current = transcript;
  const mediaIdRef = useRef(mediaId);
  mediaIdRef.current = mediaId;
  const anchorWord = useRef<number | null>(null);
  const [wordMenu, setWordMenu] = useState<{ id: number; x: number; y: number } | null>(null);
  const [searchHits, setSearchHits] = useState<{ hits: TextHit[]; at: number; show: number }>({ hits: [], at: 0, show: 0 });
  const hitWordIds = useMemo(() => new Set(searchHits.hits.flatMap((h) => h.wordIds)), [searchHits]);
  const activeHitWordIds = useMemo(() => new Set(searchHits.hits[searchHits.at]?.wordIds ?? []), [searchHits]);

  // 這幾個 handler **一定要穩住識別**：逐字稿的每一段都是 memo 的，收到新函式就全部失效 ——
  // 父元件在播放線每動一次就會重繪，實測 57 分鐘的節目拖十次播放線就是 22800 次列重繪。
  const selectWords = useCallback(
    (from: number, to: number) => {
      const w = transcriptRef.current?.words;
      const a = w?.[from];
      const b = w?.[to];
      if (a && b && from <= to) setWords({ startMs: a.startMs, endMs: Math.max(a.endMs, b.endMs) });
      else useTimeline.getState().clearSelection();
    },
    [setWords],
  );
  const onSelect = useCallback(
    (from: number, to: number) => {
      anchorWord.current = from;
      selectWords(Math.min(from, to), Math.max(from, to) - 1);
    },
    [selectWords],
  );
  // 跟在波形上拖一段一樣：停著的時候播放線跟到開頭，按空白鍵就從這一段開始聽
  const toStart = useCallback(() => {
    const sel = useTimeline.getState().words;
    if (sel && !usePlayback.getState().playing) seekSrc(sel.startMs);
  }, []);
  const onCaret = useCallback(
    (at: number, shift: boolean) => {
      const w = transcriptRef.current?.words;
      if (!w?.length) return;
      if (shift && anchorWord.current != null) {
        selectWords(Math.min(anchorWord.current, at), Math.max(anchorWord.current, at) - 1);
        toStart();
        return;
      }
      anchorWord.current = at;
      seekSrc((w[at] ?? w[w.length - 1]).startMs);
      useTimeline.getState().clearSelection();
    },
    [selectWords, toStart],
  );
  const onPickRange = useCallback(
    (from: number, to: number) => {
      anchorWord.current = from;
      selectWords(from, to);
      toStart();
    },
    [selectWords, toStart],
  );
  const onRestore = useCallback((r: CutRun) => {
    if (mediaIdRef.current) withOrigin("words", () => restoreRange(mediaIdRef.current!, r, { words: true }));
  }, []);
  const onNudge = useCallback((r: CutRun, side: "start" | "end", dir: 1 | -1) => (mediaIdRef.current ? nudgeCut(mediaIdRef.current, r, side, dir) : null), []);
  const onWordMenu = useCallback(
    (id: number, x: number, y: number) => {
      const w = transcriptRef.current?.words[id];
      const sel = useTimeline.getState().words;
      // 右鍵點在選取外面：先換成選那個字，選單才知道要對誰動手
      if (w && !(sel && w.startMs < sel.endMs && w.endMs > sel.startMs)) selectWords(id, id);
      setWordMenu({ id, x, y });
    },
    [selectWords],
  );
  const onAsk = useCallback(() => {
    const id = mediaIdRef.current;
    const sel = useTimeline.getState().words;
    const q = id && sel && transcriptRef.current ? quoteOf(transcriptRef.current, derivedOf(id), sel) : null;
    if (!id || !q) return;
    useChat.getState().quote(id, q);
    // 窗格關著就打開，疊在別的分頁後面就翻到前面
    if (!inFront("ai", useUi.getState().aiOpen)) flipPanel("ai", useUi.getState().aiOpen, useUi.getState().setAiOpen);
  }, []);
  const onSearchHits = useCallback((hits: TextHit[], at: number, show: number) => setSearchHits({ hits, at, show }), []);

  /**
   * 修正辨識錯誤。**只改文字不動時間軸** —— 字的起訖是辨識器對出來的，
   * 改文字不代表那段聲音變了，所以剪輯完全不受影響。
   */
  const applyCorrection = async (wordId: number, all: boolean) => {
    if (!mediaId || !transcript) return;
    const w = transcript.words.find((x) => x.id === wordId);
    if (!w) return;
    const next = await uiPrompt(t("這個字實際上是什麼？"), { defaultValue: w.text.trim() });
    if (next == null) return;
    const r = all ? correctAll(transcript, wordId, next) : correctWord(transcript, wordId, next);
    if (!r.changed) return;
    useTranscript.getState().setTranscript(mediaId, r.transcript);
    useProject.getState().markDirty();
    const n = r.count;
    toast.success(t("已改成「{w}」（{n} 處）", { w: next.trim(), n }));
    // 修正是這一次，領域詞是下一次 —— 兩件事接起來才不用改第二遍
    const words = parseHotwords(useSettings.getState().s.hotwords);
    if (!words.some((x) => x.toLowerCase() === next.trim().toLowerCase())) {
      void useSettings.getState().save({ hotwords: serializeHotwords(addHotword(words, next)) });
      toast.info(t("順便加進詞表，下一次辨識器就認得了"));
    }
  };

  const wordMenuItems = (wordId: number): MenuItem[] => {
    const n = transcript ? occurrences(transcript, wordId) : 0;
    const cut = selection ? coverage(d.cuts, selection) : 0;
    return [
      { label: t("複製"), icon: Copy, shortcut: formatShortcut("Ctrl+C"), onClick: copyWithText },
      ...(cut < 0.999 ? [{ label: t("剪掉"), icon: Scissors, shortcut: "Delete", onClick: () => void deleteSelected() } as MenuItem] : []),
      ...(cut > 0 ? [{ label: t("放回來"), icon: ArchiveRestore, shortcut: "R", onClick: () => void restoreSelected() } as MenuItem] : []),
      { separator: true },
      { label: t("修正這個字…"), icon: Pencil, onClick: () => void applyCorrection(wordId, false) },
      ...(n > 1 ? [{ label: t("整份都改掉（{n} 處）…", { n }), icon: Pencil, onClick: () => void applyCorrection(wordId, true) } as MenuItem] : []),
    ];
  };

  if (!active) return null;

  return (
    <>
      <TextViewBar bare={!transcript} />
      {transcript && searchOpen && mediaId && (
        <TranscriptSearch mediaId={mediaId} transcript={transcript} onHits={onSearchHits} onClose={() => setSearchOpen(false)} />
      )}
      {transcript ? (
        <TranscriptEditor
          transcript={transcript}
          d={d}
          selection={selection}
          onSelect={onSelect}
          onSelectEnd={toStart}
          onCaret={onCaret}
          onWordMenu={onWordMenu}
          onPickRange={onPickRange}
          onRestore={onRestore}
          onNudge={onNudge}
          hitWordIds={hitWordIds}
          activeHitWordIds={activeHitWordIds}
          showHit={searchHits.show}
          onAsk={words ? onAsk : undefined}
        />
      ) : (
        <TranscriptPlaceholder mediaId={mediaId} onAnalyze={() => analyzeWithPreflight()} onImport={() => void importTranscript()} />
      )}
      {wordMenu && <WaveContextMenu x={wordMenu.x} y={wordMenu.y} items={wordMenuItems(wordMenu.id)} onClose={() => setWordMenu(null)} />}
    </>
  );
}
