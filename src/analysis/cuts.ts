// 最後更新：2026-12-26 00:38（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：剪掉與放回一段時間的區間運算
// 手動剪除的區間運算：剪掉一段、放回一段、某一段被剪掉多少。純函式，不碰 store。
import { isActiveState, type Candidate, type DecisionMap, type Transcript } from "./types";

export interface CutRange {
  startMs: number;
  endMs: number;
}

/**
 * 「接順」調整過的剪除區記在 `meta.join`。
 *
 * `base` 是調整前的範圍：放回某個章節時從這裡算，AI 為了接順多剪的那一兩句才會一起回來。
 */
export interface JoinMeta {
  base: CutRange;
  reason: string;
}

/** 太短的殘片（放回一段之後剩下的）不留，聽起來只會是一個雜點。 */
export const MIN_CUT_MS = 20;

export function joinMeta(c: Candidate): JoinMeta | null {
  const j = c.meta?.join as Partial<JoinMeta> | undefined;
  const b = j?.base;
  if (!b || !Number.isFinite(b.startMs) || !Number.isFinite(b.endMs) || b.endMs <= b.startMs) return null;
  return { base: { startMs: b.startMs, endMs: b.endMs }, reason: typeof j?.reason === "string" ? j.reason : "" };
}

/** 真的會剪掉東西的手動剪除。 */
export function activeCuts(cands: readonly Candidate[], dec: DecisionMap): Candidate[] {
  return cands.filter((c) => c.source === "user" && isActiveState(dec[c.id]?.state));
}

/** 這段剪除原本要剪的範圍（接順之前）。 */
export const baseOf = (c: Candidate): CutRange => joinMeta(c)?.base ?? { startMs: c.startMs, endMs: c.endMs };

const overlap = (a: CutRange, b: CutRange) => Math.min(a.endMs, b.endMs) - Math.max(a.startMs, b.startMs);

/** range 裡被剪掉的比例（0–1）。byBase = 用接順之前的範圍算。 */
export function coverage(cuts: readonly Candidate[], range: CutRange, byBase = false): number {
  const len = range.endMs - range.startMs;
  if (len <= 0) return 0;
  const parts = cuts
    .map((c) => (byBase ? baseOf(c) : c))
    .filter((c) => overlap(c, range) > 0)
    .map((c) => ({ startMs: Math.max(c.startMs, range.startMs), endMs: Math.min(c.endMs, range.endMs) }))
    .sort((a, b) => a.startMs - b.startMs);
  let sum = 0;
  let at = -Infinity;
  for (const p of parts) {
    if (p.endMs <= at) continue;
    sum += p.endMs - Math.max(p.startMs, at);
    at = p.endMs;
  }
  return sum / len;
}

export interface NewCut extends CutRange {
  join?: JoinMeta;
}

/** 剪掉幾段：跟既有剪除重疊或貼在一起的併成一段，接縫才只有一個。 */
export function planCuts(cuts: readonly Candidate[], ranges: readonly CutRange[], touchMs = 1): { removeIds: string[]; add: NewCut[] } {
  type Piece = CutRange & { id?: string; base: CutRange; reason: string };
  let cur: Piece[] = cuts.map((c) => ({ id: c.id, startMs: c.startMs, endMs: c.endMs, base: baseOf(c), reason: joinMeta(c)?.reason ?? "" }));
  for (const range of ranges) {
    const hit = cur.filter((c) => overlap(c, range) >= -touchMs);
    // 整段本來就在某個剪除裡面：不用動
    if (hit.some((c) => c.startMs <= range.startMs && c.endMs >= range.endMs)) continue;
    const span = (list: CutRange[]): CutRange => ({ startMs: Math.min(...list.map((c) => c.startMs)), endMs: Math.max(...list.map((c) => c.endMs)) });
    cur = [
      ...cur.filter((c) => !hit.includes(c)),
      { ...span([range, ...hit]), base: span([range, ...hit.map((c) => c.base)]), reason: hit.map((c) => c.reason).find(Boolean) ?? "" },
    ];
  }
  const kept = new Set(cur.map((c) => c.id));
  return {
    removeIds: cuts.filter((c) => !kept.has(c.id)).map((c) => c.id),
    add: cur
      .filter((c) => !c.id)
      .map(({ startMs, endMs, base, reason }) => (base.startMs === startMs && base.endMs === endMs ? { startMs, endMs } : { startMs, endMs, join: { base, reason } })),
  };
}

/** 放回 range：從每段剪除裡扣掉它，剩下的留著。沒有剪到就回 null。 */
export function planRestore(cuts: readonly Candidate[], range: CutRange): { removeIds: string[]; add: CutRange[] } | null {
  const removeIds: string[] = [];
  const add: CutRange[] = [];
  for (const c of cuts) {
    if (overlap(c, range) <= 0 && overlap(baseOf(c), range) <= 0) continue;
    // 放回的是接順時多剪的那一點：從實際範圍扣；放回的是原本要剪的：接順作廢，從原本的範圍扣
    const from = overlap(baseOf(c), range) > 0 ? baseOf(c) : c;
    removeIds.push(c.id);
    if (range.startMs - from.startMs >= MIN_CUT_MS) add.push({ startMs: from.startMs, endMs: range.startMs });
    if (from.endMs - range.endMs >= MIN_CUT_MS) add.push({ startMs: range.endMs, endMs: from.endMs });
  }
  return removeIds.length ? { removeIds, add } : null;
}

/** 被這段時間剪掉的字：蓋到一半以上才算，只擦到邊的字還是聽得到。 */
export function cutWordIds(transcript: Transcript | null | undefined, range: CutRange): number[] {
  if (!transcript) return [];
  const out: number[] = [];
  for (const w of transcript.words) {
    if (w.startMs >= range.endMs) break;
    if (overlap(w, range) * 2 >= w.endMs - w.startMs && w.endMs > range.startMs) out.push(w.id);
  }
  return out;
}

const CLOSE_GAP_MS = 2000;

/**
 * 隔壁的字已經剪掉時，把中間那段停頓也一起剪。
 *
 * 一個字一個字刪的時候，字與字之間的空白不是任何一個字的，不收掉就會在成品裡留下一段沒聲音。
 * 太長的不收：那裡可能是逐字稿沒寫出來的笑聲。
 */
export function closeGap(transcript: Transcript | null | undefined, cuts: readonly Candidate[], range: CutRange): CutRange {
  const ids = cutWordIds(transcript, range);
  if (!transcript || !ids.length) return range;
  const cutOf = (i: number) => {
    const w = transcript.words[i];
    return w ? cuts.find((c) => overlap(c, w) * 2 >= Math.max(1, w.endMs - w.startMs)) : undefined;
  };
  const before = cutOf(ids[0] - 1);
  const after = cutOf(ids[ids.length - 1] + 1);
  return {
    startMs: before && range.startMs - before.endMs <= CLOSE_GAP_MS ? Math.min(range.startMs, before.endMs) : range.startMs,
    endMs: after && after.startMs - range.endMs <= CLOSE_GAP_MS ? Math.max(range.endMs, after.startMs) : range.endMs,
  };
}
