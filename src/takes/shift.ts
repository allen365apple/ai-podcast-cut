// 最後更新：2027-01-02 06:15（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：接上的那一段片段換編號時，兩邊用過的編號都避開
// 純函式。主要錄音的代號從頭到尾不變，接在前面的話它的每一個來源時間都要往後移，才還是指著同一句話。
import type { CutRange } from "../analysis/cuts";
import type { NoisePrint } from "../analysis/levels";
import { basisOf, transcriptKey, type Outline, type OutlinePart } from "../analysis/outline";
import type { Sentence, Transcript, Word } from "../analysis/types";
import type { Journal } from "../journal/model";
import type { Snapshot } from "../store/edits";
import { continuous, newTimeline, trackEnd, trackId, type Clip, type Cue, type Timeline, type Track } from "../tracks/model";

const range = <T extends CutRange>(r: T, by: number): T => ({ ...r, startMs: r.startMs + by, endMs: r.endMs + by });

// ---- 時間軸與剪輯 ----

interface Move {
  /** 原本是哪個錄音、之後是哪個錄音。 */
  from: string;
  to: string;
  /** 來源時間往後多少。 */
  by: number;
}

/** 片段裡指著那份錄音的時間都跟著移。out：在時間軸上往後多少。 */
function moveClip(c: Clip, { from, to, by }: Move, out: number): Clip {
  const mine = c.mediaId === from;
  const x: Clip = { ...c, startMs: c.startMs + out, ...(mine ? { mediaId: to, inMs: c.inMs + by, outMs: c.outMs + by } : {}) };
  if (c.join && mine) x.join = { ...c.join, base: range(c.join.base, by) };
  if (c.xfade) x.xfade = { ...c.xfade, ...(c.xfade.src === from ? { src: to, out: c.xfade.out + by } : {}), ...(mine ? { in: c.xfade.in + by } : {}) };
  return x;
}

export function moveTimeline(tl: Timeline, m: Move, out: number): Timeline {
  return {
    ...tl,
    tracks: tl.tracks.map((t) => ({ ...t, clips: t.clips.map((c) => moveClip(c, m, out)) })),
    ...(tl.removed
      ? { removed: tl.removed.map((r) => (r.clips.some((c) => c.mediaId === m.from) ? { ...range(r, m.by), clips: r.clips.map((c) => moveClip(c, m, 0)), splits: r.splits.map((s) => s + m.by) } : r)) }
      : {}),
  };
}

/** 剪輯以外、時間記在錄音上的那幾樣。分軌另外算（見 join.ts）。 */
export const moveRest = (s: Pick<Snapshot, "effects" | "markers" | "sections">, by: number): Pick<Snapshot, "effects" | "markers" | "sections"> => ({
  effects: s.effects.map((e) => range(e, by)),
  markers: s.markers.map((m) => ({ ...m, ms: m.ms + by })),
  sections: s.sections.map((x) => range(x, by)),
});

export interface Half {
  /** null = 還沒剪過。 */
  timeline: Timeline | null;
  effects: Snapshot["effects"];
  markers: Snapshot["markers"];
  sections: Snapshot["sections"];
  /** 原本是哪個錄音。 */
  id: string;
  /** 在接好的那一份裡從哪裡到哪裡。 */
  at: number;
  endMs: number;
}

const byStart = <T extends CutRange>(a: T, b: T) => a.startMs - b.startMs;
/** 兩邊的代號剛好一樣：後面那個換一個。 */
const unlike = <T extends { id: string }>(had: readonly { id: string }[], list: readonly T[]): T[] => {
  const used = new Set(had.map((x) => x.id));
  return list.map((x) => (used.has(x.id) ? { ...x, id: `${x.id}~${used.size}` } : x));
};
const allClips = (tl: Timeline) => tl.tracks.flatMap((t) => t.clips);

/**
 * 前一段和後一段的剪輯併成一份。id 是接好之後的代號；mine 是主要錄音的那一段，軌道的設定照它的。
 * 兩段都沒剪過就還是「沒剪過」，整份原樣放著。
 */
export function joinEdits(id: string, first: Half, second: Half, mine: Half): Pick<Snapshot, "timeline" | "effects" | "markers" | "sections"> {
  const other = mine === first ? second : first;
  const [a, b] = [moveRest(mine, mine.at), moveRest(other, other.at)];
  const rest = {
    effects: [...a.effects, ...unlike(a.effects, b.effects)].sort(byStart),
    markers: [...a.markers, ...unlike(a.markers, b.markers)].sort((x, y) => x.ms - y.ms),
    sections: [...a.sections, ...unlike(a.sections, b.sections)].sort(byStart),
  };
  if (!first.timeline && !second.timeline) return { timeline: null, ...rest };

  const own = (h: Half): Timeline => {
    if (h.timeline) return moveTimeline(h.timeline, { from: h.id, to: id, by: h.at }, 0);
    const tl = newTimeline(id, h.endMs - h.at);
    return moveTimeline(tl, { from: id, to: id, by: h.at }, 0);
  };
  const [x, y] = [own(mine), own(other)];
  // 接上的那一段有跟主要錄音一樣的編號就換一個，兩邊用過的都避開：編號重複的話，刪一段會連另一段一起刪
  const ids = new Set(allClips(x).map((c) => c.id));
  const used = new Set([...ids, ...allClips(y).map((c) => c.id)]);
  const renamed = new Map<string, string>();
  for (const { id: v } of allClips(y)) {
    if (!ids.has(v)) continue;
    let n = 1;
    while (used.has(`${v}~${n}`)) n++;
    used.add(`${v}~${n}`);
    renamed.set(v, `${v}~${n}`);
  }
  const named = (v: string) => renamed.get(v) ?? v;
  // 配樂記著它跟著哪兩段錄音，編號換了要一起換，不然會跑去跟著主要錄音的片段
  const cued = (c: Cue): Cue => ({ ...c, ...(c.next ? { next: named(c.next) } : {}), ...(c.out ? { out: { ...c.out, id: named(c.out.id) } } : {}), ...(c.in ? { in: { ...c.in, id: named(c.in.id) } } : {}) });
  const fresh = (c: Clip, out: number): Clip => ({ ...c, id: named(c.id), startMs: c.startMs + out, ...(c.cue ? { cue: cued(c.cue) } : {}) });
  const ahead = mine === first ? 0 : trackEnd(y.tracks[0]);
  const after = mine === first ? trackEnd(x.tracks[0]) : 0;
  const mineMain = x.tracks[0].clips.map((c) => ({ ...c, startMs: c.startMs + ahead }));
  const otherMain = y.tracks[0].clips.map((c) => fresh(c, after));
  const main = mine === first ? [...mineMain, ...otherMain] : [...otherMain, ...mineMain];
  const cut = mine === first ? mineMain.length : otherMain.length;
  // 接點兩邊連得起來就是同一段，跟一次加進來一樣
  const [l, r] = [main[cut - 1], main[cut]];
  const plain = l && r && continuous(l, r) && !l.fadeOutMs && !r.fadeInMs && l.name === r.name && l.color === r.color;
  const clips = plain ? [...main.slice(0, cut - 1), { ...l, outMs: r.outMs, ...(r.fadeOutMs ? { fadeOutMs: r.fadeOutMs } : {}) }, ...main.slice(cut + 1)] : main;
  // 那一段自己另外放的東西：各自多一條軌，錄音區的排在錄音區
  const extra: Track[] = y.tracks.slice(1).filter((t) => t.clips.length).map((t) => ({ ...t, id: trackId(), clips: t.clips.map((c) => fresh(c, after)) }));
  const mineRest = x.tracks.slice(1).map((t) => ({ ...t, clips: t.clips.map((c) => ({ ...c, startMs: c.startMs + ahead })) }));
  const kind = (k: Track["kind"]) => [...mineRest, ...extra].filter((t) => t.kind === k);
  const removed = [...(y.removed ?? []), ...(x.removed ?? [])];
  return { timeline: { ...x, tracks: [{ ...x.tracks[0], clips }, ...kind("voice"), ...kind("audio")], ...(removed.length ? { removed } : {}) }, ...rest };
}

// ---- 逐字稿 ----

/** 幾份逐字稿照順序接成一份，字、段落、句子重新編號。 */
export function joinTranscripts(list: readonly { t: Transcript; at: number }[], durationMs: number): Transcript | null {
  const first = list[0]?.t;
  if (!first) return null;
  const out: Transcript = { words: [], segments: [], sentences: [], vad: [], durationMs, language: first.language, model: first.model };
  for (const { t, at } of list) {
    const [w, g, s] = [out.words.length, out.segments.length, out.sentences.length];
    for (const x of t.words) out.words.push({ ...range(x, at), id: x.id + w, segId: x.segId + g });
    for (const x of t.segments) out.segments.push({ ...range(x, at), id: x.id + g, wordIds: x.wordIds.map((i) => i + w) });
    for (const x of t.sentences) out.sentences.push({ ...range(x, at), id: x.id + s, wordIds: x.wordIds.map((i) => i + w) });
    for (const x of t.vad) out.vad.push(range(x, at));
  }
  return out;
}

/** 從 r.startMs 開始、在 r.endMs 之前開口的句子是第幾句到第幾句（不含）。 */
export function sentencesIn(t: Transcript, r: CutRange): [number, number] {
  const from = t.sentences.findIndex((s) => s.startMs >= r.startMs);
  if (from < 0) return [t.sentences.length, t.sentences.length];
  const to = t.sentences.findIndex((s) => s.startMs >= r.endMs);
  return [from, to < 0 ? t.sentences.length : Math.max(from, to)];
}

/** 只拿其中一段出來，時間從那一段的開頭算。整句整句拿；一句都沒有回 null。 */
export function partOf(t: Transcript, r: CutRange): Transcript | null {
  const [a, b] = sentencesIn(t, r);
  if (a >= b) return null;
  const ids = new Map<number, number>();
  const words: Word[] = [];
  const segs = new Map<number, number[]>();
  const sentences: Sentence[] = t.sentences.slice(a, b).map((s, i) => {
    const wordIds = s.wordIds.map((id) => {
      const w = t.words[id];
      const at = words.length;
      ids.set(id, at);
      words.push({ ...range(w, -r.startMs), id: at });
      segs.set(w.segId, [...(segs.get(w.segId) ?? []), at]);
      return at;
    });
    return { ...range(s, -r.startMs), id: i, wordIds };
  });
  const segments = [...segs].map(([old, wordIds], i) => {
    for (const w of wordIds) words[w].segId = i;
    return { ...range(t.segments[old], -r.startMs), id: i, wordIds };
  });
  const vad = t.vad.filter((v) => v.endMs > r.startMs && v.startMs < r.endMs).map((v) => range(v, -r.startMs));
  return { ...t, words, segments, sentences, vad, durationMs: r.endMs - r.startMs };
}

// ---- 章節 ----

/** 大綱裡第 from 句到第 to 句（不含）的那一塊，編號從 0 算。 */
export function cutOutline(parts: readonly OutlinePart[], from: number, to: number): OutlinePart[] {
  const clip = <T extends { from: number; to: number }>(x: T): T[] => (x.to < from || x.from >= to ? [] : [{ ...x, from: Math.max(x.from, from) - from, to: Math.min(x.to, to - 1) - from }]);
  return parts.flatMap(clip).map((p) => ({ ...p, points: p.points.flatMap(clip) }));
}

const numbered = (parts: readonly OutlinePart[], by: number): OutlinePart[] =>
  parts.map((p) => ({ ...p, id: `p${p.from + by}`, from: p.from + by, to: p.to + by, points: p.points.map((x) => ({ ...x, id: `s${x.from + by}`, from: x.from + by, to: x.to + by })) }));

export interface OutlinePiece {
  /** 這一段分好的章節；還沒分是 null，就當成一整個大段，名字用 title。 */
  parts: readonly OutlinePart[] | null;
  /** 這一段有幾句。 */
  n: number;
  title: string;
}

/** 幾段的章節照順序接起來。都沒有分過就還是沒有。fits：原本就是照使用者塗的章節分的。 */
export function joinOutlines(list: readonly OutlinePiece[], t: Transcript, sections: Snapshot["sections"], was: Pick<Outline, "madeAt" | "basis">, fits: boolean): Outline | null {
  if (!list.some((x) => x.parts?.length)) return null;
  const parts: OutlinePart[] = [];
  let at = 0;
  for (const { parts: p, n, title } of list) {
    if (n > 0) parts.push(...numbered(p?.length ? p : [{ id: "", title, summary: "", from: 0, to: n - 1, points: [{ id: "", title, chat: false, from: 0, to: n - 1 }] }], at));
    at += n;
  }
  const basis = fits ? basisOf(sections, t) : was.basis;
  return { parts, transcript: transcriptKey(t), madeAt: was.madeAt, ...(basis ? { basis } : {}) };
}

/** 在上架台改過的章節名字：章節編號是「第幾句開始」，前面多了句子就跟著加。from：從第幾句開始才移。 */
export const moveTitles = (titles: Readonly<Record<string, string>>, by: number, from = 0): Record<string, string> =>
  Object.fromEntries(Object.entries(titles).flatMap(([id, v]) => {
    const m = /^p(\d+)$/.exec(id);
    if (!m || Number(m[1]) < from) return [[id, v]];
    return Number(m[1]) + by < 0 ? [] : [[`p${Number(m[1]) + by}`, v]];
  }));

// ---- 剪輯紀錄、噪音樣本 ----

/** 往前移的時候會有一部分落在開頭以前（那是拿掉的那一段），剪掉。 */
const late = (r: CutRange): boolean => r.endMs > 0;
const clampAt = <T extends CutRange>(r: T): T => (r.startMs < 0 ? { ...r, startMs: 0 } : r);
const ranges = <T extends CutRange>(list: readonly T[], by: number): T[] => list.map((r) => range(r, by)).filter(late).map(clampAt);

export function moveJournal(j: Journal, by: number): Journal {
  if (!by) return j;
  return {
    ...j,
    events: j.events.map((e) => ({ ...e, removed: ranges(e.removed, by), restored: ranges(e.restored, by) })),
    joins: j.joins.filter((x) => late(range(x.cut, by))).map((x) => ({ ...x, cut: clampAt(range(x.cut, by)), proposed: clampAt(range(x.proposed, by)) })),
    outlines: j.outlines.map((o) => ({ ...o, parts: ranges(o.parts, by).map((p) => ({ ...p, points: ranges(p.points, by) })) })),
  };
}

export const movePrint = (p: NoisePrint, by: number): NoisePrint => range(p, by);
