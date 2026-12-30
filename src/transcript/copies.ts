// 最後更新：2026-12-31 05:05（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：搬動過就照成品順序排、照成品順序選
// 正片的字釘在錄音上，剪掉還看得到記號；複製出來的只列聽得到的字，時間是成品的。
// 兩種時間放在同一個陣列裡：複製的字接在正片後面，時間寫成 COPY_AT＋成品時間，照樣一路往後，
// 找「現在唸到哪個字」「選到哪些字」都不用分兩套。純函式，不碰 DOM。
import { wordCut, type CutRange } from "../analysis/cuts";
import type { Sentence, Transcript, Word } from "../analysis/types";
import { toOut, type Derived, type Keep } from "../tracks/derive";
import { findClip } from "../tracks/model";
import { bodyParas, orderOf, startOf, type Order } from "./order";
import { paragraphs, picked, type Para } from "./paragraphs";

/** 比這大的時間是複製那一份的：減掉它就是成品時間。沒有錄音會這麼長。 */
export const COPY_AT = 1e9;

/** 剪完之後在同一個地方的一份。 */
export interface CopyPart {
  /** 它自己取的名字。 */
  name: string;
  /** 成品時間。 */
  startMs: number;
  endMs: number;
  /** 第一個字、最後一個字的下一個。 */
  from: number;
  to: number;
  sentences: Sentence[];
}

export interface Shown {
  /** 正片的字，後面接著每一份複製的字。每一份前面隔一個空的，正片的最後面跟複製的最前面才分得開。 */
  words: Word[];
  /** 只有正片的字（逐字稿原本的那個陣列）。 */
  body: Word[];
  /** 正片有幾個字。 */
  base: number;
  copies: CopyPart[];
  /** 第 base 個以後的字是哪一個字的複製；隔開用的是 -1。 */
  origin: number[];
}

/** 每一份的句子編號隔開這麼多，才不會跟正片的、別份的撞在一起。 */
const SENTENCE_STEP = 1e6;

let last: { words: Word[]; sentences: Sentence[]; key: string; shown: Shown } | null = null;

/** 逐字稿上看得到的字。複製出來的那幾份沒動過，就回同一個物件：正片剪一刀不用整份重畫。 */
export function shownOf(t: Pick<Transcript, "words" | "sentences">, d: Derived): Shown {
  const keeps = d.copies.size ? d.keeps.filter((k) => d.copies.has(k.clipId)) : [];
  const nameOf = (k: Keep) => findClip(d.tl, k.clipId)?.clip.name ?? "";
  const names = keeps.map(nameOf);
  const key = keeps.map((k, i) => [k.srcStartMs, k.srcEndMs, k.outStartMs, names[i]].join()).join("|");
  if (last && last.words === t.words && last.sentences === t.sentences && last.key === key) return last.shown;
  const shown = build(t, keeps, names);
  last = { words: t.words, sentences: t.sentences, key, shown };
  return shown;
}

function build(t: Pick<Transcript, "words" | "sentences">, keeps: readonly Keep[], names: readonly string[]): Shown {
  const base = t.words.length;
  if (!keeps.length) return { words: t.words, body: t.words, base, copies: [], origin: [] };
  const sentenceOf = new Map<number, Sentence>();
  for (const s of t.sentences) for (const id of s.wordIds) sentenceOf.set(id, s);
  const words = t.words.slice();
  const origin: number[] = [];
  const copies: CopyPart[] = [];
  let step = 0;
  let lastSrc = -1;
  keeps.forEach((k, i) => {
    let part = copies[copies.length - 1];
    if (!part || part.name !== names[i] || k.outStartMs > part.endMs + 1) {
      const at = COPY_AT + k.outStartMs;
      words.push({ ...t.words[0], id: words.length, text: "", norm: "", startMs: at, endMs: at });
      origin.push(-1);
      copies.push((part = { name: names[i], startMs: k.outStartMs, endMs: k.outEndMs, from: words.length, to: words.length, sentences: [] }));
      lastSrc = Infinity;
    }
    part.endMs = Math.max(part.endMs, k.outEndMs);
    const by = COPY_AT + k.outStartMs - k.srcStartMs;
    for (const w of t.words) {
      if (w.startMs >= k.srcEndMs) break;
      const mid = (w.startMs + w.endMs) / 2;
      if (mid < k.srcStartMs || mid >= k.srcEndMs) continue;
      const s = sentenceOf.get(w.id);
      if (!s) continue;
      // 又從前面的內容接起：同一句話會再出現一次，要算另一句
      if (w.id <= lastSrc) step++;
      lastSrc = w.id;
      const id = words.length;
      // 交叉淡化疊到的地方，後一段的字不能排到前一段的字前面
      const startMs = Math.max(words[id - 1].startMs, Math.max(w.startMs, k.srcStartMs) + by);
      const endMs = Math.max(startMs, Math.min(w.endMs, k.srcEndMs) + by);
      words.push({ ...w, id, startMs, endMs });
      origin.push(w.id);
      part.to = id + 1;
      const sid = step * SENTENCE_STEP + s.id;
      const open = part.sentences[part.sentences.length - 1];
      if (open?.id === sid) {
        open.wordIds.push(id);
        open.endMs = Math.max(open.endMs, endMs);
      } else part.sentences.push({ ...s, id: sid, wordIds: [id], startMs, endMs });
    }
  });
  return { words, body: t.words, base, copies: copies.filter((p) => p.sentences.length), origin };
}

/** 看得到的句子，連複製的那幾份一起，給「選到哪些文字」用。 */
export const allText = (t: Pick<Transcript, "words" | "sentences">, s: Shown): Pick<Transcript, "words" | "sentences"> =>
  s.copies.length ? { words: s.words, sentences: [...s.copies.flatMap((p) => p.sentences), ...t.sentences] } : t;

/** 複製的句子原本是哪一句（句子的 id）。 */
export const sentenceIn = (id: number): number => id % SENTENCE_STEP;

/** 逐字稿上的時間 → 成品時間。 */
export const outOfShown = (d: Derived, ms: number): number => (ms >= COPY_AT ? ms - COPY_AT : toOut(d, ms));

/** 播放線在逐字稿的哪個時間：在複製的那一份裡面就是那一份的，不然就是錄音的。 */
export const nowInShown = (s: Shown, outMs: number, srcMs: number): number => (s.copies.some((p) => outMs >= p.startMs && outMs < p.endMs) ? COPY_AT + outMs : srcMs);

/** 這個字在錄音裡是哪一個字。 */
export const originOf = (s: Shown, id: number): number => (id < s.base ? id : (s.origin[id - s.base] ?? -1));

/** 第 n 個字縫（第 n 個字的前面）在哪一份：-1 是正片。 */
const partAt = (s: Shown, gap: number): number => (gap <= s.base ? -1 : s.copies.findIndex((p) => gap >= p.from && gap <= p.to));

/** 選到的字：正片的用錄音時間；有碰到複製那一份的用成品時間。 */
export type Picked = { words: CutRange } | { out: CutRange } | null;

/** 正片裡搬動過：照畫面上的先後選。選到的在錄音裡接得起來就用錄音時間，不然用成品時間。 */
function pickMoved(s: Shown, o: Order, a: number, b: number): Picked {
  const place = (gap: number) => o.pos[Math.min(Math.floor(gap), s.base - 1)] + (gap > Math.floor(gap) || gap >= s.base ? 1 : 0);
  const [x, y] = [place(Math.min(a, b)), place(Math.max(a, b))];
  const [from, to] = [Math.min(x, y), Math.max(x, y)];
  if (from === to) return null;
  const ids = o.ids.slice(from, to);
  const run = ids.findIndex((id, i) => id !== ids[0] + i);
  const kept = ids.map((_, i) => from + i).filter((i) => o.kept[i]);
  if (run >= 0 && kept.length) return { out: { startMs: o.from[kept[0]], endMs: Math.max(...kept.map((i) => o.to[i])) } };
  const list = (run < 0 ? ids : ids.slice(0, run)).map((id) => s.words[id]);
  return { words: { startMs: list[0].startMs, endMs: Math.max(...list.map((w) => w.endMs)) } };
}

/** 從一個字縫選到另一個字縫。n = 第 n 個字的前面；n+0.5 = 第 n 個字的後面（搬動過的時候，後面不一定是第 n+1 個字）。 */
export function pickBetween(s: Shown, d: Derived, a: number, b: number): Picked {
  const order = orderOf(s.body, d);
  if (order && Math.max(a, b) < s.base) return pickMoved(s, order, a, b);
  const [first, second] = [Math.min(a, b), Math.max(a, b)];
  const [from, to] = [Math.ceil(first), Math.ceil(second)];
  if (from === to) return null;
  const [p, q] = [partAt(s, from), partAt(s, to)];
  if (p === q) {
    const [x, y] = [s.words[from], s.words[to - 1]];
    const r = { startMs: x.startMs, endMs: Math.max(x.endMs, y.endMs) };
    return p < 0 ? { words: r } : { out: { startMs: r.startMs - COPY_AT, endMs: r.endMs - COPY_AT } };
  }
  // 從這一份拖到另一份：成品上兩個字縫中間的都算
  const at = (gap: number, part: number) => {
    const end = part < 0 ? s.base : s.copies[part].to;
    return gap < end ? outOfShown(d, s.words[gap].startMs) : part < 0 ? toOut(d, s.words[gap - 1].endMs, "prev") : s.words[gap - 1].endMs - COPY_AT;
  };
  const inBody = (gap: number) => {
    const i = order!.pos[Math.min(Math.floor(gap), s.base - 1)];
    return gap > Math.floor(gap) || gap >= s.base ? order!.to[i] : order!.from[i];
  };
  const [x, y] = [order && p < 0 ? inBody(first) : at(from, p), order && q < 0 ? inBody(second) : at(to, q)];
  return { out: { startMs: Math.min(x, y), endMs: Math.max(x, y) } };
}

/** 隔壁沒有字的聲音這麼短就一起剪；再長的可能是沒寫出來的笑聲。 */
const PAUSE_MS = 2000;

/**
 * 在複製的那一份剪掉幾個字，成品上實際要剪哪裡（跟正片剪字一樣，前後的停頓一起處理）。
 * 碰到的不只一份就照選的剪。
 */
export function copyCut(s: Shown, d: Derived, r: CutRange): CutRange {
  const part = s.copies.find((p) => r.startMs >= p.startMs - 1 && r.endMs <= p.endMs + 1);
  if (!part) return r;
  const sel = { startMs: COPY_AT + r.startMs, endMs: COPY_AT + r.endMs };
  const ids = s.words.slice(part.from, part.to).filter((w) => picked(w, sel)).map((w) => w.id);
  if (!ids.length) return r;
  const [a, b] = [ids[0], ids[ids.length - 1]];
  const cut = wordCut({ words: s.words } as Transcript, [], sel);
  let { startMs, endMs } = { startMs: cut.startMs - COPY_AT, endMs: cut.endMs - COPY_AT };
  const keepAt = (id: number) => {
    const mid = (s.words[id].startMs + s.words[id].endMs) / 2 - COPY_AT;
    return d.keeps.find((k) => d.copies.has(k.clipId) && mid >= k.outStartMs && mid < k.outEndMs);
  };
  // 隔壁的字不在這一份裡（剪掉了、或這一份就從這裡開始）：剪到接起來的地方，不留一小段沒聲音的
  if (originOf(s, a - 1) !== originOf(s, a) - 1) {
    const edge = keepAt(a)?.outStartMs ?? part.startMs;
    startMs = r.startMs - edge <= PAUSE_MS ? edge : Math.max(edge, startMs);
  }
  if ((b + 1 < part.to ? originOf(s, b + 1) : -1) !== originOf(s, b) + 1) {
    const edge = keepAt(b)?.outEndMs ?? part.endMs;
    endMs = edge - r.endMs <= PAUSE_MS ? edge : Math.min(edge, endMs);
  }
  return { startMs: Math.max(part.startMs, startMs), endMs: Math.min(part.endMs, endMs) };
}

/** 把每一份的段落放進正片的段落中間，位置跟成品一樣：前面是比它早的正片，後面是比它晚的。 */
export function withCopies(body: readonly Para[], s: Shown, d: Derived): Para[] {
  const out = body.slice();
  for (const [n, part] of s.copies.entries()) {
    const mine = paragraphs(part.sentences).map((p, i): Para => ({ ...p, copy: { n, name: part.name, head: !i } }));
    let [row, at, best] = [-1, 0, Infinity];
    out.forEach((p, i) => {
      if (p.copy !== undefined) return;
      p.sentences.forEach((x, j) => {
        const ms = startOf(d, s.words, x.wordIds, null);
        if (ms >= part.startMs && ms < best) [row, at, best] = [i, j, ms];
      });
    });
    if (row < 0) {
      out.push(...mine);
      continue;
    }
    const p = out[row];
    const cut = (list: Sentence[]): Para => ({ id: list[0].id, key: String(list[0].id), sentences: list, startMs: list[0].startMs, endMs: list[list.length - 1].endMs });
    // 前一份剛好也放在這裡：要接在它後面，out 裡它已經排在 row 前面了
    out.splice(row, 1, ...(at ? [cut(p.sentences.slice(0, at))] : []), ...mine, at ? cut(p.sentences.slice(at)) : p);
  }
  return out;
}

/** 畫面上的段落：正片照成品順序，複製的那幾份放在中間。 */
export function blocksOf(t: Pick<Transcript, "words" | "sentences">, s: Shown, d: Derived): Para[] {
  const body = bodyParas(t, orderOf(t.words, d));
  return s.copies.length ? withCopies(body, s, d) : body;
}
