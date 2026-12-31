// 最後更新：2026-12-31 05:05（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：搬動過的內容：選到好幾塊也標得出來，複製出來的文字照成品順序
// 逐字稿的排版資料。純函式，不碰 DOM。
import type { Sentence, Transcript, Word } from "../analysis/types";

export interface Para {
  /** 第一句的 id。 */
  id: number;
  key: string;
  sentences: Sentence[];
  startMs: number;
  endMs: number;
  /** 一句一行的時候才有：這一句是不是一段的開頭。 */
  lead?: boolean;
  /** 複製出來的那一份（開頭精華）才有：是第幾份、它的名字、這一段是不是那一份的開頭。 */
  copy?: { n: number; name: string; head: boolean };
}

/** 逐字稿上標出來的範圍。also：複製的那一份裡也有選到（時間見 copies.ts）。 */
export interface Marked {
  startMs: number;
  endMs: number;
  /** 選到的在錄音裡是好幾塊（中間有搬過的）：只算這幾塊，startMs、endMs 是第一塊的。 */
  parts?: { startMs: number; endMs: number }[];
  also?: { startMs: number; endMs: number };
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

/** 一句一行。原本一段的開頭記著，畫面上留一點空隙。 */
export function lines(paras: readonly Para[]): Para[] {
  return paras.flatMap((p) => p.sentences.map((s, i) => ({ id: s.id, key: String(s.id), sentences: [s], startMs: s.startMs, endMs: s.endMs, lead: i === 0, ...(p.copy === undefined ? {} : { copy: { ...p.copy, head: p.copy.head && !i } }) })));
}

/** 這個字級的一行多高：字愈大，行距的比例愈小。gap 是使用者再調鬆調緊的百分比，再緊也不會讓上下兩行疊在一起。 */
export const lineHeight = (size: number, gap = 100): number => Math.max(Math.ceil(size * 1.15), Math.round(((size * 1.5 + 8) * gap) / 100));

/** 接起來的樣子前後各寫幾個字。 */
const AROUND_CHARS = 5;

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

/** 記號上最多寫幾個字。 */
const PEEK_CHARS = 10;

/**
 * 剪掉的地方記號上寫什麼：剪了一整句以上就寫開頭幾個字，看得出剪了什麼；只是句子中間少幾個字就不寫（空的），
 * 不然一行裡會擠滿剪掉的字。
 */
export function peek(words: readonly Word[], s: Pick<Sentence, "wordIds">, r: Pick<CutRun, "from" | "to">): string {
  if (r.from > s.wordIds[0] || r.to < s.wordIds[s.wordIds.length - 1]) return "";
  const list = words.slice(r.from, Math.min(r.to + 1, r.from + PEEK_CHARS + 1));
  const text = list.map((w, i) => spaced(w.text, list[i + 1]?.text)).join("").trim();
  const chars = [...text];
  return chars.length > PEEK_CHARS || r.to - r.from >= list.length ? `${chars.slice(0, PEEK_CHARS).join("")}…` : text;
}

/** 一串字的每一個 id。 */
export const idsOf = (r: Pick<CutRun, "from" | "to">): number[] => Array.from({ length: r.to - r.from + 1 }, (_, i) => r.from + i);

/** 剪掉 r 之後，前面留著的最後幾個字、後面留著的最前幾個字。 */
export function around(words: readonly Word[], cut: ReadonlySet<number>, r: CutRun, order?: { ids: readonly number[]; pos: readonly number[] } | null): { before: string; after: string } {
  const at = (n: number) => (order ? order.ids[n] : n);
  const take = (from: number, step: 1 | -1) => {
    const got: Word[] = [];
    let n = 0;
    for (let i = from; words[at(i)] && n < AROUND_CHARS; i += step) {
      const id = at(i);
      if (cut.has(id)) continue;
      got.push(words[id]);
      n += words[id].text.trim().length;
    }
    if (step < 0) got.reverse();
    return got.map((w, i) => spaced(w.text, got[i + 1]?.text)).join("");
  };
  const before = take((order ? order.pos[r.from] : r.from) - 1, -1);
  const after = take((order ? order.pos[r.to] : r.to) + 1, 1);
  return { before: before && `…${before}`, after: after && `${after}…` };
}

/** 點開的那一串還開著嗎：放回來一部分之後剩下的照樣開著；又多剪了別的字就收起來，不然剛刪的字會攤在那裡。 */
export function stillOpen(r: CutRun, opened: ReadonlySet<number> | null): boolean {
  if (!opened) return false;
  for (let id = r.from; id <= r.to; id++) if (!opened.has(id)) return false;
  return true;
}

/**
 * 放回來的字不再算「點開來看的」：之後又剪掉它，要照樣收起來。都放回來了就回 null。
 * nudged：微調時多了或少了的字留著，按復原回到調之前，那一串才會照樣開著。
 */
export function keepOpen(opened: ReadonlySet<number>, cut: ReadonlySet<number>, nudged?: ReadonlySet<number>): ReadonlySet<number> | null {
  const ids = [...opened];
  if (!ids.some((id) => cut.has(id))) return null;
  const left = ids.filter((id) => cut.has(id) || nudged?.has(id));
  return left.length === opened.size ? opened : new Set(left);
}

/** 停著的時候游標在第幾個字前面：剪掉的字跳過，落在停頓裡就是下一個字。後面沒有字了回 -1。 */
export function caretAt(words: readonly Word[], idx: number, ms: number, cut: ReadonlySet<number>): number {
  let i = idx < 0 ? 0 : words[idx].endMs <= ms ? idx + 1 : idx;
  while (i < words.length && cut.has(words[i].id)) i++;
  return i < words.length ? i : -1;
}

/** 選到的字：一半以上在範圍裡，跟「剪掉哪些字」同一個標準，反白的就是會剪掉的。 */
export function picked(w: Pick<Word, "startMs" | "endMs">, sel: Marked | null): boolean {
  if (sel?.also && picked(w, sel.also)) return true;
  if (sel?.parts) return sel.parts.some((p) => picked(w, p));
  return !!sel && 2 * (Math.min(w.endMs, sel.endMs) - Math.max(w.startMs, sel.startMs)) >= w.endMs - w.startMs && w.endMs > sel.startMs && w.startMs < sel.endMs;
}

const LATIN_END = /[A-Za-z0-9]$/;
const LATIN_START = /^[A-Za-z0-9]/;

/** 中文字連著排；英文字之間要空一格。 */
export function spaced(text: string, next: string | undefined): string {
  const a = text.trim();
  return next && LATIN_END.test(a) && LATIN_START.test(next.trim()) ? `${a} ` : a;
}

/**
 * 選到的字變成可以貼到別處的文字：跟畫面上一樣分行（byPara＝併成段落，否則一句一行），段落裡句子之間空一格（有標點就不用）。
 * 剪掉的字不帶；選的全部都是剪掉的，就照樣給那些字。
 */
export function textOfSelection(t: Pick<Transcript, "words" | "sentences">, sel: Marked, cut: ReadonlySet<number>, byPara: boolean, blocks: readonly Para[] = paragraphs(t.sentences)): string {
  const chosen = t.words.filter((w) => picked(w, sel));
  const kept = chosen.filter((w) => !cut.has(w.id));
  const ids = new Set((kept.length ? kept : chosen).map((w) => w.id));
  const said = (s: Sentence) => {
    const list = s.wordIds.filter((id) => ids.has(id)).map((id) => t.words[id]);
    return list.map((w, i) => spaced(w.text, list[i + 1]?.text)).join("").trim();
  };
  return (byPara ? blocks : lines(blocks)).map((p) => p.sentences.map(said).filter(Boolean).join(" ").replace(/([，。、？！；：…]) /g, "$1")).filter(Boolean).join("\n");
}
