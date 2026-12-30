// 最後更新：2026-12-31 05:06（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：引用搬動過的內容：文字照成品順序
// 引用就寫在那一句話的開頭（Markdown 的 >），所以排隊、再問一次、交接給別的 AI 都不用另外處理。
import { allText, blocksOf, COPY_AT, sentenceIn, shownOf } from "../transcript/copies";
import { picked, spaced, textOfSelection, type Marked } from "../transcript/paragraphs";
import type { Transcript } from "../analysis/types";
import { formatDuration, formatMs } from "../time";
import { toOut, type Derived } from "../tracks/derive";
import { endOf, type Clip } from "../tracks/model";
import { textOf, type Msg } from "./record";

export interface Quote {
  /** 給人看的位置，例如「19:19–19:50」。 */
  at: string;
  /** 哪一句到哪一句（索引，從 0；寫進引用時從 1 數）。 */
  from: number;
  to: number;
  text: string;
  /** 回覆 AI 的某一則，不是逐字稿；at 是「回覆 AI」，沒有句子編號。 */
  reply?: true;
  /** 時間軸上的片段。said：那裡有字幕（from、to 才算數）；more：太多段，還有幾段沒列編號。 */
  clip?: { track: string; ids: string[]; said: boolean; more?: number };
}

/** 太長的引用只帶頭尾：AI 有句子編號，要全文自己會讀。 */
const HEAD = 500;
const TAIL = 200;
const GAP = "……（中間省略）……";
const CUT = "已剪掉";
export const REPLY = "回覆 AI";
const short = (s: string) => (s.length > HEAD + TAIL + GAP.length ? `${s.slice(0, HEAD)}${GAP}${s.slice(-TAIL)}` : s);

export function quoteOf(t: Transcript, d: Derived, sel: Marked): Quote | null {
  const seen = allText(t, shownOf(t, d));
  const ids = new Set(seen.sentences.flatMap((s) => (s.wordIds.some((id) => seen.words[id] && picked(seen.words[id], sel)) ? [sentenceIn(s.id)] : [])));
  const has = t.sentences.flatMap((s, i) => (ids.has(s.id) ? [i] : []));
  const all = textOfSelection(seen, sel, new Set(d.cuts.flatMap((c) => c.wordIds)), true, blocksOf(t, shownOf(t, d), d));
  if (!has.length || !all) return null;
  const copy = sel.also ?? (sel.startMs >= COPY_AT ? sel : null);
  const [a, b] = copy ? [copy.startMs - COPY_AT, copy.endMs - COPY_AT] : [toOut(d, sel.startMs), toOut(d, sel.parts?.[sel.parts.length - 1].endMs ?? sel.endMs, "prev")];
  return {
    at: b > a ? `${formatDuration(a)}–${formatDuration(b)}` : CUT,
    from: has[0],
    to: has[has.length - 1],
    text: short(all),
  };
}

const code = (ms: number) => formatMs(ms).replace(/\.?0+$/, "");
/** 引用裡最多列幾個片段編號；更多的寫還有幾段，AI 才不會以為只有這些。 */
const IDS_MAX = 12;

/** 這一段聲音的字幕，和它是第幾句到第幾句。別的音檔沒有字幕，寫檔名。 */
function said(t: Transcript | null, d: Derived, c: Clip, nameOf: (mediaId: string) => string): { text: string; lines: number[] } {
  const own = c.mediaId === d.mediaId;
  const inside = (id: number) => {
    const w = t?.words[id];
    const mid = w ? (w.startMs + w.endMs) / 2 : -1;
    return mid >= c.inMs && mid < c.outMs;
  };
  const lines: number[] = [];
  const text = (own && t ? t.sentences : [])
    .flatMap((s, i) => {
      const words = s.wordIds.filter(inside).map((id) => t!.words[id]);
      if (!words.length) return [];
      lines.push(i);
      return [words.map((w, k) => spaced(w.text, words[k + 1]?.text)).join("").trim()];
    })
    .join(" ")
    .replace(/([，。、？！；：…]) /g, "$1");
  return { text: text || (own ? "（這一段沒有字幕）" : `「${nameOf(c.mediaId)}」`), lines };
}

function clipQuote(at: string, track: string, clips: readonly Clip[], lines: readonly number[], text: string): Quote {
  const has = lines.length > 0;
  return { at, from: has ? Math.min(...lines) : 0, to: has ? Math.max(...lines) : 0, text, clip: { track, ids: clips.slice(0, IDS_MAX).map((c) => c.id), said: has, ...(clips.length > IDS_MAX ? { more: clips.length - IDS_MAX } : {}) } };
}

/** 時間軸上的這幾段：時間碼、哪一軌、片段編號，加上那裡的字幕。 */
export function quoteClips(t: Transcript | null, d: Derived, clips: readonly Clip[], nameOf: (mediaId: string) => string, track: string): Quote | null {
  const list = [...clips].sort((a, b) => a.startMs - b.startMs);
  if (!list.length) return null;
  const parts = list.map((c) => said(t, d, c, nameOf));
  return clipQuote(`${code(list[0].startMs)}–${code(Math.max(...list.map(endOf)))}`, track, list, parts.flatMap((p) => p.lines), short(parts.map((p) => p.text).join("\n")));
}

/** 兩段接起來的地方：前一段的結尾、後一段的開頭。 */
export function quoteSeam(t: Transcript | null, d: Derived, left: Clip, right: Clip, nameOf: (mediaId: string) => string, track: string): Quote {
  const [a, b] = [said(t, d, left, nameOf), said(t, d, right, nameOf)];
  return clipQuote(code(right.startMs), `${track}的接點`, [left, right], [...a.lines.slice(-1), ...b.lines.slice(0, 1)], `${a.text.slice(-60)} ／ ${b.text.slice(0, 60)}`);
}

/** 回覆 AI 的這一則。它沒寫字、只列了清單或動了剪輯的，就引用那幾項。 */
export function replyTo(m: Pick<Msg, "parts">): Quote | null {
  const did = () => m.parts.flatMap((p) => (p.kind === "pick" ? p.items.map((x) => `第 ${x.from + 1}–${x.to + 1} 句「${x.title}」`) : p.kind === "step" && p.ok ? [p.label] : []));
  const said = textOf(m).replace(/\*\*|`/g, "").replace(/^#{1,6}\s+/gm, "");
  const text = said || did().join("\n");
  return text ? { at: REPLY, from: 0, to: 0, text: short(text), reply: true } : null;
}

const lead = (q: Quote) =>
  q.reply ? `〔${REPLY}〕` : q.clip ? `〔時間軸 ${q.at}，${q.clip.track.replace(/[〔〕\n]/g, " ")}${q.clip.said ? `，第 ${q.from + 1}–${q.to + 1} 句` : ""}，片段 ${q.clip.ids.join(" ")}${q.clip.more ? `（還有 ${q.clip.more} 段沒列）` : ""}〕` : `〔${q.at}，第 ${q.from + 1}–${q.to + 1} 句〕`;
const block = (q: Quote) => [lead(q), ...q.text.split("\n")].map((x) => `> ${x}`).join("\n");

/** 引用加上他打的話，變成送出去的那一句。 */
export const withQuotes = (quotes: readonly Quote[], ask: string): string => [...quotes.map(block), ask].join("\n\n");

const LEAD = /^> 〔(?:時間軸 ([^，〕]+)，([^〕]*?)(?:，第 (\d+)–(\d+) 句)?，片段 ([^〕（]*)(?:（還有 (\d+) 段沒列）)?|([^〕]+?)，第 (\d+)–(\d+) 句|回覆 AI)〕\n((?:> .*(?:\n|$))+)\n?/;

/** 拆回來：前面的引用、後面他打的話。畫面上分開畫。 */
export function splitQuotes(message: string): { quotes: Quote[]; ask: string } {
  const quotes: Quote[] = [];
  let ask = message;
  for (let m = LEAD.exec(ask); m; m = LEAD.exec(ask)) {
    const text = m[10].trimEnd().replace(/^> /gm, "");
    quotes.push(
      m[1]
        ? { at: m[1], from: Number(m[3] ?? 1) - 1, to: Number(m[4] ?? 1) - 1, text, clip: { track: m[2], ids: m[5].split(" "), said: m[3] !== undefined, ...(m[6] ? { more: Number(m[6]) } : {}) } }
        : m[7]
          ? { at: m[7], from: Number(m[8]) - 1, to: Number(m[9]) - 1, text }
          : { at: REPLY, from: 0, to: 0, text, reply: true },
    );
    ask = ask.slice(m[0].length);
  }
  return { quotes, ask };
}
