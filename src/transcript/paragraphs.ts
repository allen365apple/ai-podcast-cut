// 最後更新：2026-12-28 04:12（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：把短句併成段落、把剪掉的字收成一段一段
// 逐字稿的排版資料。純函式，不碰 DOM。
import type { Sentence, Word } from "../analysis/types";

export interface Para {
  /** 第一句的 id。 */
  id: number;
  key: string;
  sentences: Sentence[];
  startMs: number;
  endMs: number;
}

/** 一段的字數。用「幾個字」而不是文字長度：改錯字的時候分段才不會跟著跑掉。 */
const MIN_WORDS = 45;
const MAX_WORDS = 95;
/** 停這麼久就換段，只要這一段已經有幾句話了。 */
const PAUSE_MS = 700;
const FEW_WORDS = 25;

/** 辨識出來的一句只有十個字左右，併成段落才讀得下去。在停頓最長的地方換段。 */
export function paragraphs(sentences: readonly Sentence[]): Para[] {
  const list = sentences.filter((s) => s.wordIds.length);
  const out: Para[] = [];
  for (let i = 0; i < list.length; ) {
    let n = 0;
    let end = i;
    let best = -1;
    let bestGap = -Infinity;
    for (let j = i; j < list.length; j++) {
      const c = list[j].wordIds.length;
      if (j > i && n + c > MAX_WORDS) break;
      n += c;
      end = j;
      const gap = j + 1 < list.length ? list[j + 1].startMs - list[j].endMs : Infinity;
      if ((n >= MIN_WORDS && gap >= bestGap) || (n >= FEW_WORDS && gap >= PAUSE_MS)) {
        best = j;
        bestGap = gap;
        if (gap >= PAUSE_MS) break;
      }
    }
    if (best < 0) best = end;
    const part = list.slice(i, best + 1);
    out.push({ id: part[0].id, key: String(part[0].id), sentences: part, startMs: part[0].startMs, endMs: part[part.length - 1].endMs });
    i = best + 1;
  }
  return out;
}

/** 連著剪掉的一串字，畫面上收成一個記號。 */
export interface CutRun {
  from: number;
  to: number;
  startMs: number;
  endMs: number;
}

export function cutRuns(words: readonly Word[], cut: ReadonlySet<number>): CutRun[] {
  const out: CutRun[] = [];
  for (const id of [...cut].sort((a, b) => a - b)) {
    const w = words[id];
    if (!w) continue;
    const last = out[out.length - 1];
    if (last && last.to === id - 1) {
      last.to = id;
      last.endMs = Math.max(last.endMs, w.endMs);
    } else out.push({ from: id, to: id, startMs: w.startMs, endMs: w.endMs });
  }
  return out;
}

/** 選到的字：一半以上在範圍裡，跟「剪掉哪些字」同一個標準，反白的就是會剪掉的。 */
export function picked(w: Word, sel: { startMs: number; endMs: number } | null): boolean {
  return !!sel && 2 * (Math.min(w.endMs, sel.endMs) - Math.max(w.startMs, sel.startMs)) >= w.endMs - w.startMs && w.endMs > sel.startMs && w.startMs < sel.endMs;
}

const LATIN_END = /[A-Za-z0-9]$/;
const LATIN_START = /^[A-Za-z0-9]/;

/** 中文字連著排；英文字之間要空一格。 */
export function spaced(text: string, next: string | undefined): string {
  const a = text.trim();
  return next && LATIN_END.test(a) && LATIN_START.test(next.trim()) ? `${a} ` : a;
}
