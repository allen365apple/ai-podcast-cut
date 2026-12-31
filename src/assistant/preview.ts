// 最後更新：2026-12-31 01:36（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新檔：AI 改了剪輯之後，「試聽」要播哪幾段
// 拿改之前、改之後的時間軸比（純函式）：聽得出差別的地方才有，改名字、換顏色、切一刀不算。
import type { CutRange } from "../analysis/cuts";
import { endOf, type Clip, type Timeline } from "../tracks/model";

const BEFORE = 2000;
const AFTER = 3000;

/** 聽起來是同一段的併回一段：只是切開、上色的不算改到。 */
function heard(clips: readonly Clip[]): Clip[] {
  const out: Clip[] = [];
  for (const c of clips) {
    const p = out[out.length - 1];
    const same = p && !p.fadeOutMs && !c.fadeInMs && !c.join && !c.xfade && p.mediaId === c.mediaId && p.outMs === c.inMs && endOf(p) === c.startMs && (p.gainDb ?? 0) === (c.gainDb ?? 0) && !!p.muted === !!c.muted;
    if (same) out[out.length - 1] = { ...p, outMs: c.outMs, fadeOutMs: c.fadeOutMs };
    else out.push(c);
  }
  return out;
}

const sound = (c: Clip | undefined): string => (c ? JSON.stringify([c.mediaId, c.inMs, c.outMs, c.startMs, c.gainDb ?? 0, !!c.muted, c.fadeInMs ?? 0, c.fadeOutMs ?? 0, c.join ?? null, c.xfade ?? null]) : "");
/** 接點：前一段在哪裡結束、後一段從哪裡開始（來源時間），跟它排在成品的哪裡無關。 */
const seams = (clips: readonly Clip[]): Map<string, number> => new Map(clips.slice(1).map((c, i) => [`${clips[i].mediaId}:${clips[i].outMs}|${c.mediaId}:${c.inMs}`, c.startMs]));

function changedIn(was: readonly Clip[], now: readonly Clip[]): number[] {
  const [a, b] = [heard(was), heard(now)];
  const had = seams(a);
  const fresh = [...seams(b)].flatMap(([k, ms]) => (had.has(k) ? [] : [ms]));
  // 開頭換了一段（複製到最前面、剪掉第一句）：從頭聽
  const head = a.length && b.length && (a[0].mediaId !== b[0].mediaId || a[0].inMs !== b[0].inMs) ? [b[0].startMs] : [];
  if (head.length || fresh.length) return [...head, ...fresh];
  const i = b.findIndex((c, k) => sound(c) !== sound(a[k]));
  if (i < 0) return [];
  const [x, y] = [a[i], b[i]];
  // 放回來：同一段變長了，從接回去的那裡聽
  return [x && x.mediaId === y.mediaId && x.inMs === y.inMs && x.startMs === y.startMs && x.outMs < y.outMs ? endOf(x) : y.startMs];
}

/** 改過的地方，前後各多聽一點；靠在一起的併成一段。沒有聽得出來的就是空的。 */
export function changedSpots(before: Timeline, after: Timeline, totalMs: number): CutRange[] {
  const main = changedIn(before.tracks[0]?.clips ?? [], after.tracks[0]?.clips ?? []);
  // 主軌沒動才看別條（後面跟著往後推的配樂不算）
  const at = main.length ? main : after.tracks.slice(1).flatMap((t) => changedIn(before.tracks.find((x) => x.id === t.id)?.clips ?? [], t.clips).slice(0, 1));
  const out: CutRange[] = [];
  for (const ms of [...at].sort((x, y) => x - y)) {
    const r = { startMs: Math.max(0, ms - BEFORE), endMs: Math.min(totalMs, ms + AFTER) };
    const p = out[out.length - 1];
    if (p && r.startMs <= p.endMs) p.endMs = Math.max(p.endMs, r.endMs);
    else if (r.endMs > r.startMs) out.push(r);
  }
  return out;
}
