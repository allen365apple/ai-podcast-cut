// 最後更新：2026-12-31 03:14（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：剪掉整集最前面或最後面的字，外側那一小段沒聲音的一起剪，不留碎片
// 剪掉的範圍（來源時間）：某一段剪掉多少、剪字的時候前後要多剪多少、放回來要放多少。純函式。
import type { Transcript, Word } from "./types";

export interface CutRange {
  startMs: number;
  endMs: number;
}

/** 接起來的地方調過：調整前剪掉的範圍（來源時間）、AI 的理由（只有手動調過就是空的）。 */
export interface Join {
  base: CutRange;
  reason: string;
  /** 之後又手動調過早一點、晚一點。 */
  hand?: true;
}

/** 主錄音裡沒有用到的一段，由時間軸算出來（tracks/derive.ts）。 */
export interface Cut extends CutRange {
  id: string;
  /** 被剪掉的字。 */
  wordIds: number[];
  /** AI 接順過或手動調過：base 是調整前的範圍，放回來時從這裡算。 */
  join?: Join;
}

/** 原本要剪的範圍（接順、微調之前）。 */
export const baseOf = (c: Pick<Cut, "startMs" | "endMs" | "join">): CutRange => c.join?.base ?? { startMs: c.startMs, endMs: c.endMs };

const overlap = (a: CutRange, b: CutRange) => Math.min(a.endMs, b.endMs) - Math.max(a.startMs, b.startMs);

/** range 裡被剪掉的比例（0–1）。byBase = 用接順之前的範圍算。cuts 依時間排、互不重疊。 */
export function coverage(cuts: readonly Pick<Cut, "startMs" | "endMs" | "join">[], range: CutRange, byBase = false): number {
  const len = range.endMs - range.startMs;
  if (len <= 0) return 0;
  // 一集會有幾百刀，每個字都問一次：先跳到附近再加
  let lo = 0;
  if (!byBase) {
    let hi = cuts.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cuts[mid].endMs <= range.startMs) lo = mid + 1;
      else hi = mid;
    }
  }
  let sum = 0;
  for (let i = lo; i < cuts.length; i++) {
    const c = byBase ? baseOf(cuts[i]) : cuts[i];
    if (!byBase && c.startMs >= range.endMs) break;
    sum += Math.max(0, overlap(c, range));
  }
  return Math.min(1, sum / len);
}

/** 被這段時間剪掉的字：蓋到一半以上才算，只擦到邊的字還是聽得到。 */
export function cutWordIds(words: readonly Word[], range: CutRange): number[] {
  let lo = 0;
  let hi = words.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (words[mid].endMs <= range.startMs) lo = mid + 1;
    else hi = mid;
  }
  const out: number[] = [];
  for (let i = lo; i < words.length && words[i].startMs < range.endMs; i++) {
    const w = words[i];
    if (overlap(w, range) * 2 >= w.endMs - w.startMs && w.endMs > range.startMs) out.push(i);
  }
  return out;
}

/** 剪字時字的前後多剪這麼多，離留著的字至少 CLEAR_MS。團隊的剪輯守則可以改前兩個（setCutPads）。 */
const PAD_BEFORE_MS = 40;
const PAD_AFTER_MS = 60;
const CLEAR_MS = 20;
const pads = { before: PAD_BEFORE_MS, after: PAD_AFTER_MS };

/** 從剪輯守則來的預設；null = 照原本的。只影響之後剪的，已經剪好的不動。 */
export function setCutPads(before: number | null, after: number | null): void {
  pads.before = before ?? PAD_BEFORE_MS;
  pads.after = after ?? PAD_AFTER_MS;
}
/** 隔壁的字已經剪掉時，中間的停頓一起剪；太長的不剪，那裡可能是沒寫出來的笑聲。 */
const PAUSE_MS = 2000;

/**
 * 剪掉幾個字時，聲音實際要剪哪裡。
 *
 * 字的前後多剪一點，不留半個音；隔壁的字已經剪掉就剪到那一刀為止，不然會剩一小段沒聲音的空檔。
 */
export function wordCut(tr: Transcript | null | undefined, cuts: readonly Cut[], range: CutRange): CutRange {
  const ids = tr ? cutWordIds(tr.words, range) : [];
  if (!tr || !ids.length) return range;
  const first = tr.words[ids[0]];
  const last = tr.words[ids[ids.length - 1]];
  const p = tr.words[ids[0] - 1];
  const n = tr.words[ids[ids.length - 1] + 1];
  const cutOf = (w: Word | undefined) => w && cuts.find((c) => overlap(c, w) * 2 >= Math.max(1, w.endMs - w.startMs));
  const pc = cutOf(p);
  const nc = cutOf(n);
  let { startMs, endMs } = range;
  // 整集第一個字前面、最後一個字後面沒有別的字了：剩下的那一小段放著也沒用，跟著剪
  const head = !p && first.startMs <= PAUSE_MS;
  const rest = tr.durationMs - last.endMs;
  const foot = !n && rest > 0 && rest <= PAUSE_MS;
  if (Math.abs(startMs - first.startMs) <= 1)
    startMs = head ? 0 : pc && startMs - pc.endMs <= PAUSE_MS ? Math.min(startMs, pc.endMs) : Math.min(first.startMs, Math.max(first.startMs - pads.before, p && !pc ? p.endMs + CLEAR_MS : 0));
  if (Math.abs(endMs - last.endMs) <= 1)
    endMs = foot ? tr.durationMs : nc && nc.startMs - endMs <= PAUSE_MS ? Math.max(endMs, nc.startMs) : Math.max(last.endMs, Math.min(last.endMs + pads.after, n && !nc ? n.startMs - CLEAR_MS : Infinity));
  return { startMs, endMs };
}

/** 放回幾個字時，聲音實際要放回哪裡：旁邊還剪著的字照樣剪乾淨，沒有字的空檔全部放回來。 */
export function wordRestore(tr: Transcript | null | undefined, cuts: readonly Cut[], range: CutRange): CutRange {
  if (!tr) return range;
  let { startMs, endMs } = range;
  for (const c of cuts) {
    if (overlap(c, range) <= 0) continue;
    let before: Word | undefined;
    let after: Word | undefined;
    for (const id of c.wordIds) {
      const w = tr.words[id];
      if (w.endMs <= range.startMs + 1) before = w;
      else if (!after && w.startMs >= range.endMs - 1) after = w;
    }
    startMs = Math.min(startMs, before ? Math.max(before.endMs, Math.min(before.endMs + pads.after, range.startMs - CLEAR_MS)) : c.startMs);
    endMs = Math.max(endMs, after ? Math.min(after.startMs, Math.max(after.startMs - pads.before, range.endMs + CLEAR_MS)) : c.endMs);
  }
  return { startMs, endMs };
}
