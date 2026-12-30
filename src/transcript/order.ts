// 最後更新：2026-12-31 05:05（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：搬動過之後，逐字稿照成品的順序排
// 字的編號和時間都還是錄音的（剪、改錯字、章節都靠它），這裡只算「畫面上先後怎麼排」。
// 沒搬過就回 null，照錄音的順序，跟以前一模一樣。純函式，不碰 DOM。
import type { Sentence, Transcript, Word } from "../analysis/types";
import { hitOf, toOut, type Derived } from "../tracks/derive";
import { paragraphs, type Para } from "./paragraphs";

/** 正片的字照成品先後排。剪掉的字跟在它前面那個字後面。下面幾個陣列都是「排第幾個」對過去的。 */
export interface Order {
  /** 排第幾個 → 哪個字。 */
  ids: number[];
  /** 哪個字 → 排第幾個。 */
  pos: number[];
  /** 成品裡從哪唸到哪；剪掉的字是接起來的那一點。 */
  from: number[];
  to: number[];
  kept: boolean[];
}

const midOf = (w: Word) => (w.startMs + w.endMs) / 2;

/** 這個字在成品的哪裡；剪掉了回 null。 */
export function heardAt(d: Derived, w: Word): { startMs: number; endMs: number } | null {
  const k = hitOf(d, midOf(w));
  if (!k) return null;
  const by = k.outStartMs - k.srcStartMs;
  return { startMs: Math.max(w.startMs, k.srcStartMs) + by, endMs: Math.min(w.endMs, k.srcEndMs) + by };
}

const cache = new WeakMap<Derived, { words: readonly Word[]; order: Order | null }>();

/** 搬動過才有；沒搬過回 null。 */
export function orderOf(words: readonly Word[], d: Derived): Order | null {
  const known = cache.get(d);
  if (known?.words === words) return known.order;
  const order = find(words, d);
  cache.set(d, { words, order });
  return order;
}

function find(words: readonly Word[], d: Derived): Order | null {
  let far = -Infinity;
  const moved = d.keeps.some((k) => {
    if (d.copies.has(k.clipId)) return false;
    const back = k.srcStartMs < far;
    far = Math.max(far, k.srcStartMs);
    return back;
  });
  if (!moved) return null;
  let last = -Infinity;
  const at = words.map((w) => {
    const h = heardAt(d, w);
    if (h) last = h.startMs;
    return { h, rank: last };
  });
  const ids = words.map((_, i) => i).sort((a, b) => at[a].rank - at[b].rank || a - b);
  if (ids.every((id, i) => id === i)) return null;
  const pos: number[] = [];
  const [from, to, kept]: [number[], number[], boolean[]] = [[], [], []];
  let end = 0;
  ids.forEach((id, i) => {
    const { h } = at[id];
    pos[id] = i;
    if (h) end = h.endMs;
    from.push(h ? h.startMs : end);
    to.push(end);
    kept.push(!!h);
  });
  return { ids, pos, from, to, kept };
}

/** 同一句被搬成好幾處：後面幾處的編號加這麼多，才不會撞在一起；除以一百萬的餘數還是原本那一句（copies.ts 的 sentenceIn）。 */
const PIECE_STEP = 1e11;

/** 正片的段落，照成品順序。只有搬動的地方斷開，其他段落跟沒搬之前一樣。 */
export function bodyParas(t: Pick<Transcript, "words" | "sentences">, order: Order | null): Para[] {
  const body = paragraphs(t.sentences);
  if (!order) return body;
  const home = new Map<number, { p: Para; s: Sentence }>();
  for (const p of body) for (const s of p.sentences) for (const id of s.wordIds) home.set(id, { p, s });
  const out: Para[] = [];
  const used = new Map<number, number>();
  let was: { p: Para; s: Sentence; id: number } | null = null;
  for (const id of order.ids) {
    const h = home.get(id);
    if (!h) continue;
    const w = t.words[id];
    const same = was?.p === h.p && id > was.id;
    const row = same ? out[out.length - 1] : null;
    if (row && was?.s === h.s) {
      const s = row.sentences[row.sentences.length - 1];
      s.wordIds.push(id);
      s.endMs = Math.max(s.endMs, w.endMs);
      row.endMs = Math.max(row.endMs, s.endMs);
    } else {
      const n = used.get(h.s.id) ?? 0;
      used.set(h.s.id, n + 1);
      const s: Sentence = { ...h.s, id: h.s.id + n * PIECE_STEP, wordIds: [id], startMs: w.startMs, endMs: w.endMs };
      if (row) {
        row.sentences.push(s);
        row.endMs = Math.max(row.endMs, s.endMs);
      } else out.push({ id: s.id, key: String(s.id), sentences: [s], startMs: s.startMs, endMs: s.endMs });
    }
    was = { ...h, id };
  }
  return out;
}

/** 第幾句先、第幾句後（索引）；沒搬過回 null。 */
export function sentenceOrder(t: Pick<Transcript, "words" | "sentences">, d: Derived): number[] | null {
  const order = orderOf(t.words, d);
  if (!order) return null;
  const home: number[] = [];
  t.sentences.forEach((s, i) => s.wordIds.forEach((id) => (home[id] = i)));
  return [...new Set(order.ids.flatMap((id) => (home[id] === undefined ? [] : [home[id]])))];
}

/** 這幾個字在成品的哪裡開始。都剪掉了：接起來的那一點。 */
export function startOf(d: Derived, words: readonly Word[], ids: readonly number[], order: Order | null): number {
  for (const id of ids) {
    const h = words[id] && heardAt(d, words[id]);
    if (h) return h.startMs;
  }
  return order ? order.from[order.pos[ids[0]]] : toOut(d, words[ids[0]]?.startMs ?? 0);
}

/** 播放線現在在哪個字：播放中是正在唸的，停著是後面最近的那個。沒有回 -1。 */
export function wordNow(o: Order, outMs: number, playing: boolean, slackMs = 300): number {
  let now = -1;
  for (let i = 0; i < o.ids.length; i++) {
    if (!o.kept[i]) continue;
    if (!playing && o.to[i] > outMs) return o.ids[i];
    if (o.from[i] > outMs) break;
    now = i;
  }
  return playing && now >= 0 && o.to[now] + slackMs >= outMs ? o.ids[now] : -1;
}

/** 唸到哪個字了（停頓的時候是剛唸完的那個）。 */
export function wordBefore(o: Order, outMs: number): number {
  let now = o.ids[0] ?? -1;
  for (let i = 0; i < o.ids.length && o.from[i] <= outMs; i++) if (o.kept[i]) now = o.ids[i];
  return now;
}
