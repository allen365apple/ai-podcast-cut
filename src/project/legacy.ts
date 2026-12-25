// 最後更新：2026-12-26 05:45（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：舊格式的剪輯轉成軌道與片段
// 舊的專案檔把剪輯記成「剪除、切點、貼上、配樂」四份清單，這裡一次轉成軌道與片段。
// 舊的四份會原樣留在存檔的 v1 裡（pipeline/persist.ts），轉錯了還查得到。
import { addTrack, setClip, setTrack, splitAt, tidy } from "../tracks/ops";
import { clipId, endOf, newTimeline, type Clip, type Timeline } from "../tracks/model";
import { derive, toOut } from "../tracks/derive";
import type { Word } from "../analysis/types";

type Rec = Record<string, unknown>;
export interface Legacy {
  candidates?: unknown;
  decisions?: unknown;
  splits?: unknown;
  pastes?: unknown;
  overlays?: unknown;
  effects?: unknown;
}

const list = (v: unknown): Rec[] => (Array.isArray(v) ? v.filter((x): x is Rec => !!x && typeof x === "object") : []);
const num = (v: unknown, or = NaN) => (typeof v === "number" && Number.isFinite(v) ? v : or);
const str = (v: unknown) => (typeof v === "string" && v ? v : null);

export const hasLegacyEdits = (r: Legacy): boolean => [r.candidates, r.splits, r.pastes, r.overlays].some((x) => Array.isArray(x) && x.length > 0) || list(r.effects).some((e) => GAIN.has(String(e.kind)));

/** 靜音、音量、淡入淡出現在是片段自己的設定；留在效果清單裡的只有降噪這一類。 */
export const isRangeEffect = (e: { kind: string }) => !GAIN.has(e.kind);

const MERGE_GAP = 120;
const MIN_KEEP = 80;
const GAIN = new Set(["mute", "gain", "fade_in", "fade_out"]);

interface Hole {
  a: number;
  b: number;
  join?: Clip["join"];
}

/** 手動剪除實際剪掉的範圍。邊界對齊字的，前後照以前輸出時的規則多剪一點。 */
function holes(r: Legacy, words: readonly Word[], durationMs: number): Hole[] {
  const state = (r.decisions ?? {}) as Record<string, Rec | undefined>;
  // 以前的規則與 AI 挑的贅字不算：那個功能拿掉了，沒有地方可以處理它們
  const cuts = list(r.candidates).filter((c) => c.source === "user" && ["auto", "accepted"].includes(String(state[String(c.id)]?.state)));
  const gone = new Set(cuts.flatMap((c) => (Array.isArray(c.wordIds) ? (c.wordIds as number[]) : [])));
  const out: Hole[] = [];
  for (const c of cuts) {
    let a = num(c.startMs);
    let b = num(c.endMs);
    if (!(b > a)) continue;
    const ids = Array.isArray(c.wordIds) ? (c.wordIds as number[]) : [];
    const first = words[ids[0]];
    const last = words[ids[ids.length - 1]];
    if (first && last) {
      let p = first.id - 1;
      while (p >= 0 && gone.has(p)) p--;
      let n = last.id + 1;
      while (n < words.length && gone.has(n)) n++;
      if (Math.abs(a - first.startMs) <= 1) a = Math.min(first.startMs, Math.max(first.startMs - 40, p >= 0 ? words[p].endMs + 20 : 0));
      if (Math.abs(b - last.endMs) <= 1) b = Math.max(last.endMs, Math.min(last.endMs + 60, n < words.length ? words[n].startMs - 20 : durationMs));
    }
    const j = (c.meta as Rec | undefined)?.join as Rec | undefined;
    const base = j?.base as Rec | undefined;
    const join = base && num(base.endMs) > num(base.startMs) ? { base: { startMs: Math.round(num(base.startMs)), endMs: Math.round(num(base.endMs)) }, reason: str(j?.reason) ?? "" } : undefined;
    out.push({ a: Math.max(0, a), b: Math.min(durationMs, b), ...(join ? { join } : {}) });
  }
  out.sort((x, y) => x.a - y.a);
  const wordIn = (a: number, b: number) => words.some((w) => w.startMs >= a && w.endMs <= b + 1 && !gone.has(w.id));
  const merged: Hole[] = [];
  for (const h of out) {
    const prev = merged[merged.length - 1];
    if (prev && (h.a <= prev.b || (h.a - prev.b < MERGE_GAP && !wordIn(prev.b, h.a)))) merged[merged.length - 1] = { a: prev.a, b: Math.max(prev.b, h.b), join: h.join ?? prev.join };
    else merged.push(h);
  }
  return merged;
}

/** 舊的四份清單 → 時間軸。 */
export function migrate(r: Legacy, mediaId: string, durationMs: number, words: readonly Word[]): Timeline {
  const end = Math.round(durationMs);
  type Piece = { a: number; b: number; gap?: number; paste?: boolean; join?: Clip["join"] };
  let pieces: Piece[] = [];
  let at = 0;
  let join: Clip["join"];
  for (const h of holes(r, words, durationMs)) {
    if (h.a - at >= MIN_KEEP || (h.a > at && words.some((w) => w.startMs >= at && w.endMs <= h.a))) pieces.push({ a: at, b: Math.round(h.a), ...(join ? { join } : {}) });
    at = Math.round(h.b);
    join = h.join;
  }
  if (end > at) pieces.push({ a: at, b: end, ...(join ? { join } : {}) });

  for (const s of list(r.splits).sort((x, y) => num(x.ms) - num(y.ms))) {
    const ms = Math.round(num(s.ms));
    const i = pieces.findIndex((p) => ms - p.a >= MIN_KEEP && p.b - ms >= MIN_KEEP);
    if (i < 0) continue;
    const p = pieces[i];
    const gap = Math.max(0, Math.round(num(s.gapMs, 0)));
    pieces.splice(i, 1, { ...p, b: ms, ...(gap ? { gap } : {}) }, { a: ms, b: p.b, ...(p.gap ? { gap: p.gap } : {}) });
  }
  for (const s of list(r.pastes).sort((x, y) => num(x.atMs) - num(y.atMs))) {
    const [a, b, ms] = [num(s.srcStartMs), num(s.srcEndMs), num(s.atMs)].map(Math.round);
    if (!(b - a >= 20) || !(ms >= 0) || a < 0) continue;
    const block: Piece = { a, b: Math.min(b, end), paste: true };
    const i = pieces.findIndex((p) => !p.paste && ms < p.b);
    if (i < 0) pieces.push(block);
    else if (ms - pieces[i].a < MIN_KEEP) pieces.splice(i, 0, block);
    else if (pieces[i].b - ms < MIN_KEEP) pieces.splice(i + 1, 0, block);
    else pieces.splice(i, 1, { ...pieces[i], b: ms, gap: undefined }, block, { a: ms, b: pieces[i].b, gap: pieces[i].gap });
  }
  pieces = pieces.filter((p) => p.b > p.a);

  let out = 0;
  const clips = pieces.map((p): Clip => {
    const c: Clip = { id: clipId(), mediaId, inMs: p.a, outMs: p.b, startMs: out, ...(p.join ? { join: p.join } : {}) };
    out = endOf(c) + (p.gap ?? 0);
    return c;
  });
  let tl: Timeline = { ...newTimeline(mediaId, 0), autoJoin: !pieces.some((p) => p.gap) };
  tl = tidy({ ...tl, tracks: [{ ...tl.tracks[0], clips }, ...tl.tracks.slice(1)] });
  tl = gains(tl, mediaId, end, list(r.effects));
  return beds(tl, mediaId, end, list(r.overlays));
}

/** 靜音、增益、淡入淡出以前是另外一份清單，現在是片段自己的屬性。 */
function gains(tl: Timeline, mediaId: string, srcMs: number, effects: Rec[]): Timeline {
  for (const e of effects) {
    const [a, b] = [num(e.startMs), num(e.endMs)];
    if (!GAIN.has(String(e.kind)) || !(b > a)) continue;
    const d = derive(tl, mediaId, srcMs);
    const [from, to] = [Math.round(toOut(d, a)), Math.round(toOut(d, b, "prev"))];
    if (to <= from) continue;
    for (const ms of [from, to]) tl = splitAt(tl, ms, tl.tracks[0].clips.map((c) => c.id));
    const hit = tl.tracks[0].clips.filter((c) => c.startMs >= from - 40 && endOf(c) <= to + 40);
    if (!hit.length) continue;
    if (e.kind === "mute") tl = setClip(tl, hit.map((c) => c.id), { muted: true });
    else if (e.kind === "gain") for (const c of hit) tl = setClip(tl, [c.id], { gainDb: (c.gainDb ?? 0) + num(e.db, 0) });
    else if (e.kind === "fade_in") tl = setClip(tl, [hit[0].id], { fadeInMs: to - from });
    else tl = setClip(tl, [hit[hit.length - 1].id], { fadeOutMs: to - from });
  }
  return tl;
}

/** 配樂與音效各自放到自己的軌道；疊在一起的多開一條。 */
function beds(tl: Timeline, mediaId: string, srcMs: number, overlays: Rec[]): Timeline {
  const d = derive(tl, mediaId, srcMs);
  const items = overlays.flatMap((o) => {
    const [inMs, outMs] = [Math.round(num(o.srcInMs)), Math.round(num(o.srcOutMs))];
    const src = str(o.mediaId);
    const start = Number.isFinite(num(o.anchorSrcMs)) ? toOut(d, num(o.anchorSrcMs)) : num(o.outStartMs);
    if (!src || !(outMs > inMs) || !Number.isFinite(start)) return [];
    const clip: Clip = { id: clipId(), mediaId: src, inMs, outMs, startMs: Math.max(0, Math.round(start)) };
    for (const [k, v] of [["gainDb", o.gainDb], ["fadeInMs", o.fadeInMs], ["fadeOutMs", o.fadeOutMs]] as const) if (num(v, 0)) clip[k] = num(v);
    return [{ clip, music: o.lane !== "sfx", duck: Array.isArray(o.points) && o.points.length > 0 }];
  });
  if (!items.length) return tl;
  // 轉過來的軌道放在主軌下面，預設那條空的不留
  let next: Timeline = { ...tl, tracks: [tl.tracks[0]] };
  for (const music of [true, false]) {
    const rows: { clips: Clip[]; duck: boolean }[] = [];
    for (const x of items.filter((i) => i.music === music).sort((p, q) => p.clip.startMs - q.clip.startMs)) {
      const row = rows.find((r) => endOf(r.clips[r.clips.length - 1]) <= x.clip.startMs && r.duck === x.duck);
      if (row) row.clips.push(x.clip);
      else rows.push({ clips: [x.clip], duck: x.duck });
    }
    for (const r of rows) {
      const added = addTrack(next);
      next = setTrack(added.tl, added.id, { name: music ? "配樂" : "音效", duck: r.duck });
      next = { ...next, tracks: next.tracks.map((t) => (t.id === added.id ? { ...t, clips: r.clips } : t)) };
    }
  }
  return tidy(next);
}
