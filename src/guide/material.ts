// 最後更新：2027-01-02 05:24（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：認得開錄前的試音
import type { Sentence, Transcript, Word } from "../analysis/types";
import { normText } from "../analysis/normalize";
import type { CutRange } from "../analysis/cuts";

export interface Line {
  text: string;
  startMs: number;
  endMs: number;
  words: { text: string; startMs: number; endMs: number }[];
}
export interface Chapter extends CutRange {
  title: string;
}

/** 練習的一段多長。 */
const LEN_MS = 80_000;
const MIN_MS = 45_000;
/** 一集的開頭多半在試音，從這裡之後找。 */
const FROM_MS = 30_000;
const PAD_MS = 200;
const PARTS = 4;

export function buildTranscript(lines: readonly Line[], durationMs: number): Transcript {
  const words: Word[] = [];
  const sentences: Sentence[] = [];
  const segments: Transcript["segments"] = [];
  lines.forEach((l, i) => {
    const ids = l.words.map((w) => words.push({ id: words.length, segId: i, text: w.text, norm: normText(w.text), startMs: w.startMs, endMs: w.endMs, prob: 1 }) - 1);
    if (!ids.length) return;
    segments.push({ id: i, startMs: l.startMs, endMs: l.endMs, text: l.text, avgLogprob: 0, noSpeechProb: 0, compressionRatio: 1, hallucination: false, wordIds: ids });
    sentences.push({ id: sentences.length, wordIds: ids, startMs: words[ids[0]].startMs, endMs: words[ids[ids.length - 1]].endMs, endsWithQuestion: /[?？]$/.test(l.text) });
  });
  return { words, segments, sentences, vad: [], durationMs, language: "zh", model: "practice" };
}

/** 這個章節名是不是開錄前的試音。只認很像的：「心理測試」不算。 */
export const isSoundcheck = (title: string): boolean => /試音|試麥|試錄|试音|试麦|试录|(測試|测试)(麥|麦|收音|錄音|录音|聲音|声音)|(麥克風|麦克风|收音|錄音|录音)(測試|测试)|開錄前|开录前|sound ?check|mic ?(check|test)|マイクテスト|収録前/i.test(title);

/** 從自己的逐字稿挑一段來練；整集太短回 null。 */
export function pickWindow(t: Transcript): CutRange | null {
  const s = t.sentences;
  const first = Math.max(0, s.findIndex((x) => x.startMs >= Math.min(FROM_MS, t.durationMs * 0.1)));
  const from = s[first];
  if (!from) return null;
  const last = s.filter((x) => x.startMs >= from.startMs && x.endMs <= from.startMs + LEN_MS).pop();
  if (!last || last.endMs - from.startMs < MIN_MS) return null;
  return { startMs: Math.max(0, from.startMs - PAD_MS), endMs: Math.min(t.durationMs, last.endMs + PAD_MS) };
}

/** 切那一段的逐字稿（時間從零開始），平均分成四章。 */
export function clipOf(t: Transcript, r: CutRange): { transcript: Transcript; chapters: Chapter[] } {
  const lines = t.sentences
    .filter((s) => s.startMs >= r.startMs && s.endMs <= r.endMs)
    .map((s): Line => {
      const ws = s.wordIds.map((id) => t.words[id]).map((w) => ({ text: w.text, startMs: w.startMs - r.startMs, endMs: w.endMs - r.startMs }));
      return { text: ws.map((w) => w.text).join(""), startMs: s.startMs - r.startMs, endMs: s.endMs - r.startMs, words: ws };
    });
  const transcript = buildTranscript(lines, Math.round(r.endMs - r.startMs));
  return { transcript, chapters: quarters(transcript) };
}

function quarters(t: Transcript): Chapter[] {
  const cuts = [0];
  for (let i = 1; i < PARTS; i++) {
    const want = (t.durationMs * i) / PARTS;
    // 接縫放在兩句中間，最靠近四分之一的那一個
    const gaps = t.sentences.slice(1).map((s, k) => Math.round((t.sentences[k].endMs + s.startMs) / 2));
    const near = gaps.filter((g) => g > cuts[cuts.length - 1] + 1000).sort((a, b) => Math.abs(a - want) - Math.abs(b - want))[0];
    if (near) cuts.push(near);
  }
  return cuts.map((startMs, i) => ({ title: "", startMs, endMs: cuts[i + 1] ?? t.durationMs }));
}
