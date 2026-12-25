// 最後更新：2026-12-26 00:39（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：點字或拖過去選取，右鍵剪掉 / 放回來
import { useCallback, useMemo, useRef, useState } from "react";
import { ArchiveRestore, Pencil, Scissors } from "lucide-react";
import { coverage } from "../analysis/cuts";
import { correctAll, correctWord, occurrences } from "../analysis/correct";
import { addHotword, parseHotwords, serializeHotwords } from "../analysis/hotwords";
import { assignWords, sentenceSpeakers, speakerColor, type SpeakerState } from "../analysis/speakers";
import type { TextHit } from "../analysis/textSearch";
import type { Candidate, DecisionMap, Sentence } from "../analysis/types";
import { analyzeWithPreflight, importTranscript, openSettings } from "../commands/appActions";
import { useT } from "../i18n";
import { jumpTo } from "../preview/playerRef";
import { useDecisions } from "../store/decisions";
import { usePlayback } from "../store/playback";
import { selectActiveMedia, useProject } from "../store/project";
import { useSettings } from "../store/settings";
import { useTimeline } from "../store/timeline";
import { useTranscript } from "../store/transcript";
import { useUi, type UiMode } from "../store/ui";
import WaveContextMenu, { type MenuItem } from "../timeline/WaveContextMenu";
import { cutSelection, cutsOf, restoreSelection, toggleWord } from "../timeline/selectionActions";
import TranscriptEditor from "../transcript/TranscriptEditor";
import TranscriptPlaceholder from "../transcript/TranscriptPlaceholder";
import TranscriptSearch from "../transcript/TranscriptSearch";
import { toast, uiPrompt } from "../ui";

const EMPTY_C: Candidate[] = [];
const EMPTY_D: DecisionMap = {};
const EMPTY_SPK: SpeakerState = { list: [], turns: [] };

/**
 * 逐字稿區：搜尋列、講者篩選、逐字稿本體（或還沒有逐字稿時的佔位）、字的右鍵。
 */
export default function TranscriptArea({ variant = "pro" }: { variant?: UiMode }) {
  const t = useT();
  const simple = variant === "simple";
  const active = useProject(selectActiveMedia);
  const mediaId = active?.id ?? null;
  const transcript = useTranscript((s) => (mediaId ? s.byMedia[mediaId] ?? null : null));
  const candidates = useDecisions((s) => (mediaId ? s.candidates[mediaId] ?? EMPTY_C : EMPTY_C));
  const decisions = useDecisions((s) => (mediaId ? s.decisions[mediaId] ?? EMPTY_D : EMPTY_D));
  const speakers = useDecisions((s) => (mediaId ? s.speakers[mediaId] ?? EMPTY_SPK : EMPTY_SPK));
  const selection = useTimeline((s) => s.selection);
  const setSelection = useTimeline((s) => s.setSelection);
  const searchOpen = useUi((s) => s.transcriptSearch);
  const setSearchOpen = useUi((s) => s.setTranscriptSearch);
  // handler 要穩住識別，所以讀 ref 而不是把這兩個放進依賴
  const transcriptRef = useRef(transcript);
  transcriptRef.current = transcript;
  const mediaIdRef = useRef(mediaId);
  mediaIdRef.current = mediaId;
  const anchorWord = useRef<number | null>(null);
  const [onlySpeaker, setOnlySpeaker] = useState<string | null>(null);
  const [wordMenu, setWordMenu] = useState<{ id: number; x: number; y: number } | null>(null);
  const [searchHits, setSearchHits] = useState<{ hits: TextHit[]; at: number }>({ hits: [], at: 0 });
  const hitWordIds = useMemo(() => new Set(searchHits.hits.flatMap((h) => h.wordIds)), [searchHits]);
  const activeHitWordIds = useMemo(() => new Set(searchHits.hits[searchHits.at]?.wordIds ?? []), [searchHits]);

  // 這幾個 handler **一定要穩住識別**：逐字稿的每一列都是 memo 的，收到新函式就全部失效 ——
  // 父元件在播放線每動一次就會重繪，實測 57 分鐘的節目拖十次播放線就是 22800 次列重繪。
  const selectWords = useCallback(
    (from: number, to: number) => {
      const w = transcriptRef.current?.words;
      const a = w?.[Math.min(from, to)];
      const b = w?.[Math.max(from, to)];
      if (a && b) setSelection({ startMs: a.startMs, endMs: Math.max(a.endMs, b.endMs), words: true });
    },
    [setSelection],
  );
  const onWordClick = useCallback(
    (wordId: number, shift: boolean) => {
      const w = transcriptRef.current?.words[wordId];
      if (!w) return;
      if (shift && anchorWord.current != null) {
        selectWords(anchorWord.current, wordId);
        return;
      }
      anchorWord.current = wordId;
      jumpTo(w.startMs);
      // 已經按了 I 在等 O：點字只是移動播放線，不能把標好的那一端洗掉
      const tl = useTimeline.getState();
      if (tl.pendingIn == null && tl.pendingOut == null) selectWords(wordId, wordId);
    },
    [selectWords],
  );
  const onWordDrag = useCallback(
    (from: number, to: number) => {
      anchorWord.current = from;
      selectWords(from, to);
    },
    [selectWords],
  );
  // 跟在波形上拖一段一樣：停著的時候播放線跟到開頭，按空白鍵就從這一段開始聽
  const onWordDragEnd = useCallback(() => {
    const sel = useTimeline.getState().selection;
    if (sel && !usePlayback.getState().playing) jumpTo(sel.startMs);
  }, []);
  const onWordToggle = useCallback((wordId: number) => {
    const w = transcriptRef.current?.words[wordId];
    if (w && mediaIdRef.current) toggleWord(mediaIdRef.current, w);
  }, []);
  const onWordMenu = useCallback(
    (id: number, x: number, y: number) => {
      const w = transcriptRef.current?.words[id];
      const sel = useTimeline.getState().selection;
      // 右鍵點在選取外面：先換成選那個字，選單才知道要對誰動手
      if (w && !(sel && w.startMs < sel.endMs && w.endMs > sel.startMs)) selectWords(id, id);
      setWordMenu({ id, x, y });
    },
    [selectWords],
  );
  const onSentenceClick = useCallback(
    (s: Sentence) => {
      if (!s.wordIds.length) return;
      anchorWord.current = s.wordIds[0];
      jumpTo(s.startMs);
      selectWords(s.wordIds[0], s.wordIds[s.wordIds.length - 1]);
    },
    [selectWords],
  );
  const onSearchHits = useCallback((hits: TextHit[], at: number) => setSearchHits({ hits, at }), []);

  // 講者標籤：段落 → 字 → 句。一句一個講者（換人的接縫上少數幾個字被串音判錯是常態，
  // 句層的多數決正好把它吸收掉），沒有標籤時整條路都不算。
  const sentenceSpeaker = useMemo(() => {
    if (!transcript || !speakers.turns.length) return undefined;
    return sentenceSpeakers(transcript.sentences, transcript.words, assignWords(transcript.words, speakers.turns));
  }, [transcript, speakers.turns]);

  /**
   * 修正辨識錯誤。**只改文字不動時間軸** —— 字的起訖是辨識器對出來的，
   * 改文字不代表那段聲音變了，所以剪輯決策與 EDL 完全不受影響。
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
      toast.info(t("順便加進領域詞，下一次辨識器就認得了"));
    }
  };

  const wordMenuItems = (wordId: number): MenuItem[] => {
    const n = transcript ? occurrences(transcript, wordId) : 0;
    const cut = mediaId && selection ? coverage(cutsOf(mediaId), selection) : 0;
    return [
      ...(cut < 0.999 ? [{ label: t("剪掉"), icon: Scissors, shortcut: "Delete", onClick: () => void cutSelection() } as MenuItem] : []),
      ...(cut > 0 ? [{ label: t("放回來"), icon: ArchiveRestore, shortcut: "R", onClick: () => void restoreSelection() } as MenuItem] : []),
      { separator: true },
      { label: t("修正這個字…"), icon: Pencil, onClick: () => void applyCorrection(wordId, false) },
      ...(n > 1 ? [{ label: t("整份都改掉（{n} 處）…", { n }), icon: Pencil, onClick: () => void applyCorrection(wordId, true) } as MenuItem] : []),
    ];
  };

  if (!active) return null;

  return (
    <>
      {!simple && transcript && searchOpen && mediaId && (
        <TranscriptSearch mediaId={mediaId} transcript={transcript} onHits={onSearchHits} onClose={() => setSearchOpen(false)} />
      )}
      {!simple && transcript && speakers.list.length > 0 && (
        <div title={t("只看這個人說的話")} className="flex flex-wrap items-center gap-1 border-b border-fg/8 px-4 py-1.5">
          <button
            type="button"
            onClick={() => setOnlySpeaker(null)}
            className={`rounded-xs border px-2 py-0.5 text-[11px] ${onlySpeaker === null ? "border-accent bg-accent/12 text-accent" : "border-fg/15 text-fg/50 hover:bg-fg/5"}`}
          >
            {t("全部人")}
          </button>
          {speakers.list.map((sp) => {
            const on = onlySpeaker === sp.id;
            return (
              <button
                key={sp.id}
                type="button"
                onClick={() => setOnlySpeaker(on ? null : sp.id)}
                className={`rounded-xs border px-2 py-0.5 text-[11px] ${on ? "" : "border-fg/15 text-fg/50 hover:bg-fg/5"}`}
                style={on ? { borderColor: speakerColor(sp.colorIndex), color: speakerColor(sp.colorIndex), background: `${speakerColor(sp.colorIndex)}1f` } : undefined}
              >
                {sp.label}
              </button>
            );
          })}
        </div>
      )}
      {transcript ? (
        <TranscriptEditor
          transcript={transcript}
          candidates={candidates}
          decisions={decisions}
          selection={selection}
          onWordClick={onWordClick}
          onWordDrag={onWordDrag}
          onWordDragEnd={onWordDragEnd}
          onWordToggle={onWordToggle}
          onWordMenu={onWordMenu}
          onSentenceClick={onSentenceClick}
          hitWordIds={hitWordIds}
          activeHitWordIds={activeHitWordIds}
          sentenceSpeaker={sentenceSpeaker}
          speakers={speakers.list}
          onlySpeaker={onlySpeaker}
        />
      ) : (
        <TranscriptPlaceholder mediaId={mediaId} onAnalyze={() => analyzeWithPreflight()} onImport={() => void importTranscript()} onOpenSettings={(focus) => openSettings(focus ?? null)} />
      )}
      {wordMenu && <WaveContextMenu x={wordMenu.x} y={wordMenu.y} items={wordMenuItems(wordMenu.id)} onClose={() => setWordMenu(null)} />}
    </>
  );
}
