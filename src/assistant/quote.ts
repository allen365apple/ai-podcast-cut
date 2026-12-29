// 最後更新：2026-12-29 20:51（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：從精華的逐字稿引用：時間是精華的，句子編號還是原本那幾句
// 引用就寫在那一句話的開頭（Markdown 的 >），所以排隊、再問一次、交接給別的 AI 都不用另外處理。
import { allText, COPY_AT, sentenceIn, shownOf } from "../transcript/copies";
import { picked, textOfSelection, type Marked } from "../transcript/paragraphs";
import type { Transcript } from "../analysis/types";
import { formatDuration } from "../time";
import { toOut, type Derived } from "../tracks/derive";

export interface Quote {
  /** 給人看的位置，例如「19:19–19:50」。 */
  at: string;
  /** 第幾句到第幾句。 */
  from: number;
  to: number;
  text: string;
}

/** 太長的引用只帶頭尾：AI 有句子編號，要全文自己會讀。 */
const HEAD = 500;
const TAIL = 200;
const GAP = "……（中間省略）……";
const CUT = "已剪掉";

export function quoteOf(t: Transcript, d: Derived, sel: Marked): Quote | null {
  const seen = allText(t, shownOf(t, d));
  const ids = new Set(seen.sentences.flatMap((s) => (s.wordIds.some((id) => seen.words[id] && picked(seen.words[id], sel)) ? [sentenceIn(s.id)] : [])));
  const has = t.sentences.flatMap((s, i) => (ids.has(s.id) ? [i] : []));
  const all = textOfSelection(seen, sel, new Set(d.cuts.flatMap((c) => c.wordIds)), true);
  if (!has.length || !all) return null;
  const copy = sel.also ?? (sel.startMs >= COPY_AT ? sel : null);
  const [a, b] = copy ? [copy.startMs - COPY_AT, copy.endMs - COPY_AT] : [toOut(d, sel.startMs), toOut(d, sel.endMs, "prev")];
  return {
    at: b > a ? `${formatDuration(a)}–${formatDuration(b)}` : CUT,
    from: has[0],
    to: has[has.length - 1],
    text: all.length > HEAD + TAIL + GAP.length ? `${all.slice(0, HEAD)}${GAP}${all.slice(-TAIL)}` : all,
  };
}

const block = (q: Quote) => [`〔${q.at}，第 ${q.from}–${q.to} 句〕`, ...q.text.split("\n")].map((x) => `> ${x}`).join("\n");

/** 引用加上他打的話，變成送出去的那一句。 */
export const withQuotes = (quotes: readonly Quote[], ask: string): string => [...quotes.map(block), ask].join("\n\n");

const LEAD = /^> 〔(.+?)，第 (\d+)–(\d+) 句〕\n((?:> .*(?:\n|$))+)\n?/;

/** 拆回來：前面的引用、後面他打的話。畫面上分開畫。 */
export function splitQuotes(message: string): { quotes: Quote[]; ask: string } {
  const quotes: Quote[] = [];
  let ask = message;
  for (let m = LEAD.exec(ask); m; m = LEAD.exec(ask)) {
    quotes.push({ at: m[1], from: Number(m[2]), to: Number(m[3]), text: m[4].trimEnd().replace(/^> /gm, "") });
    ask = ask.slice(m[0].length);
  }
  return { quotes, ask };
}
