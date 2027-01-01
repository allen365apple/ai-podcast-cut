// 最後更新：2027-01-02 05:29（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：摘要不到一分鐘寫秒數，一刀都沒剪就不寫；拿掉留白幾毫秒那一行
// 剪輯經驗檔。以「最後留在時間軸上的每一刀」為準（紀錄漏記也不會漏刀），再用剪輯紀錄補上是怎麼剪的。純函式。
import { cutWordIds, type Cut, type CutRange } from "../analysis/cuts";
import type { Word } from "../analysis/types";
import type { Section } from "../tracks/sections";
import { minus, overlaps, union, type Journal, type JournalEvent, type Origin } from "./model";

export const NOTES_SCHEMA = "aicut.cut-notes/1";

/** 剪掉的字太多就只留頭尾這麼多字。 */
const TEXT_MAX = 360;
/** 前後文各帶幾個字（詞）。 */
const CONTEXT_WORDS = 16;
/** 放回來的要至少這麼長、或裡面有字才算「反悔」；更短的是調刀口。 */
const REGRET_MS = 400;
/** 兩個時間差在這以內當成一樣。 */
const SAME_MS = 2;

export interface NotesInput {
  /** 專案名稱（沒取就是音檔的名字）。 */
  name: string;
  mediaName: string;
  durationMs: number;
  /** 剪完的長度。 */
  outMs: number;
  words: readonly Word[];
  /** 最後剪掉的每一段，依時間排（tracks/derive.ts 的 cuts）。 */
  cuts: readonly Cut[];
  /** 只輸出入點到出點時，跟那一段無關的來源範圍（排好、不重疊）：不算剪掉也不算留下。 */
  outside?: readonly CutRange[];
  sections: readonly Section[];
  journal: Journal | null;
  app: string;
  /** 輸出的時間（ISO）。 */
  at: string;
}

export interface Stats {
  n: number;
  median: number;
  p25: number;
  p75: number;
}

export interface NoteCut {
  startMs: number;
  endMs: number;
  lenMs: number;
  /** words 剪掉了字；pause 只剪掉沒有字的停頓。 */
  kind: "words" | "pause";
  /** 被剪掉的字。 */
  text: string;
  wordCount: number;
  /** 接起來之後，刀口前面、後面留著的話。 */
  before: string;
  after: string;
  /** 怎麼剪的，剪掉最多的排前面。unknown = 開始記錄之前就剪了。 */
  how: (Origin | "unknown")[];
  chapter?: string;
  /** 刀口離字多遠：lead 第一個被剪的字之前多剪多少、tail 最後一個被剪的字之後多剪多少；gap 是離留下的字多遠（負的 = 切進字裡）。 */
  edges?: { leadMs: number; tailMs: number; gapBeforeMs: number | null; gapAfterMs: number | null };
  /** 接起來之後，前後留下的字之間停多久（left）。只剪停頓的那種另外有原本停多久（was）。 */
  pause?: { wasMs?: number; leftMs: number };
  /** 接點調過：base 是調之前剪的範圍，shift 是最後比 base 多（正）或少（負）多少。 */
  join?: { baseStartMs: number; baseEndMs: number; shiftStartMs: number; shiftEndMs: number; aiReason?: string; aiStartMs?: number; aiEndMs?: number; hand?: true };
  /** 第一次剪下去的範圍（跟最後不一樣才有）。 */
  first?: CutRange;
  /** 這一刀前後動過幾次。 */
  touches?: number;
}

export interface NoteRegret {
  startMs: number;
  endMs: number;
  lenMs: number;
  text: string;
  /** 當初怎麼剪的、後來怎麼放回來的。 */
  cutBy: Origin[];
  backBy: Origin;
}

export interface NoteJoin {
  cut: CutRange;
  proposed: CutRange;
  /** AI 說原本就很順。 */
  same: boolean;
  reason: string;
  /** 最後那裡剪的範圍；null = 後來整段放回來了。 */
  final: CutRange | null;
  /** 最後就是照 AI 建議的。 */
  kept: boolean;
}

export interface NoteOutlinePart {
  title: string;
  startMs: number;
  endMs: number;
  /** 這一段最後被剪掉多少（0–1）。 */
  cutPct: number;
  points: { title: string; chat: boolean; startMs: number; endMs: number; cutPct: number }[];
}

export interface CutNotes {
  schema: typeof NOTES_SCHEMA;
  episode: {
    name: string;
    media: string;
    exportedAt: string;
    app: string;
    durationMs: number;
    outMs: number;
    cutMs: number;
    cutCount: number;
    /** 有沒有過程紀錄。false = 只知道最後剪了哪裡，不知道怎麼剪的。 */
    recorded: boolean;
    /** 過程紀錄從什麼時候開始（ISO）。 */
    recordedFrom?: string;
  };
  cuts: NoteCut[];
  /** 剪了又放回來的。 */
  regrets: NoteRegret[];
  /** 最後定下來的章節。 */
  chapters: { title: string; startMs: number; endMs: number }[];
  ai: {
    joins: NoteJoin[];
    /** AI 最近一次分的章節，跟最後剪的結果對照。 */
    outline: { at: string; note: string; parts: NoteOutlinePart[] } | null;
  };
  habits: {
    byHow: Record<string, { count: number; ms: number }>;
    lengths: Record<"under1s" | "from1to5s" | "from5to30s" | "over30s", { count: number; ms: number }>;
    wordCuts: { count: number; leadMs: Stats | null; tailMs: Stats | null; gapBeforeMs: Stats | null; gapAfterMs: Stats | null; leftPauseMs: Stats | null };
    pauseCuts: { count: number; wasMs: Stats | null; leftMs: Stats | null };
    /** AI 接順：問了幾次、幾次說原本就順、幾次照用、幾次之後又自己調；調了多少（最後 − AI 建議）。 */
    joins: { asked: number; same: number; keptAsProposed: number; adjustedAfter: number; shiftStartMs: Stats | null; shiftEndMs: Stats | null };
    /** 自己按早一點晚一點調過的（沒有經過 AI）：最後 − 原本。 */
    nudged: { count: number; shiftStartMs: Stats | null; shiftEndMs: Stats | null };
    regrets: { count: number; ms: number };
    /** 按過復原的剪接有幾筆。 */
    undone: number;
    /** AI 標成閒聊的小重點：幾個、其中幾個最後真的剪掉（八成以上）。 */
    chat: { flagged: number; cut: number; plainCut: number };
  };
}

const LATIN_END = /[A-Za-z0-9]$/;
const LATIN_START = /^[A-Za-z0-9]/;

/** 中文字連著排；英文字之間空一格。 */
export function joinWords(ws: readonly Pick<Word, "text">[]): string {
  let out = "";
  for (const w of ws) {
    const s = w.text.trim();
    if (!s) continue;
    out += out && LATIN_END.test(out) && LATIN_START.test(s) ? ` ${s}` : s;
  }
  return out;
}

const clip = (s: string): string => (s.length <= TEXT_MAX ? s : `${s.slice(0, TEXT_MAX / 2)}……${s.slice(-TEXT_MAX / 2)}`);

export function stats(xs: readonly number[]): Stats | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const q = (p: number) => {
    const i = (s.length - 1) * p;
    const lo = Math.floor(i);
    return Math.round(s[lo] + (s[Math.min(lo + 1, s.length - 1)] - s[lo]) * (i - lo));
  };
  return { n: s.length, median: q(0.5), p25: q(0.25), p75: q(0.75) };
}

const same = (a: CutRange, b: CutRange): boolean => Math.abs(a.startMs - b.startMs) <= SAME_MS && Math.abs(a.endMs - b.endMs) <= SAME_MS;
const len = (r: CutRange): number => r.endMs - r.startMs;
const covered = (r: CutRange, cuts: readonly CutRange[]): number => (len(r) > 0 ? cuts.reduce((s, c) => s + Math.max(0, Math.min(c.endMs, r.endMs) - Math.max(c.startMs, r.startMs)), 0) / len(r) : 0);
const pct = (x: number): number => Math.round(Math.min(1, x) * 100) / 100;

/** 有這麼多跟輸出的那一段無關，就當成不在裡面。 */
const AWAY = 0.9;

/** 紀錄裡跟輸出的那一段無關的拿掉。 */
function inScope(j: Journal, outside: readonly CutRange[]): Journal {
  const keep = (rs: readonly CutRange[]) => minus(union(rs), outside);
  return {
    ...j,
    events: j.events.map((e) => ({ ...e, removed: keep(e.removed), restored: keep(e.restored) })).filter((e) => e.removed.length || e.restored.length),
    joins: j.joins.filter((x) => covered(x.proposed, outside) < AWAY),
  };
}

/** 沒有紀錄的部分短於這個不算：前後多剪的那一點誤差。 */
const UNKNOWN_MS = 50;

/** 這一刀是哪些動作剪出來的，剪掉最多的排前面。先剪一小句、後來整章剪掉的，算整章。 */
function madeBy(c: CutRange, made: readonly JournalEvent[]): (Origin | "unknown")[] {
  const ms = new Map<Origin | "unknown", number>();
  let known: CutRange[] = [];
  for (const e of made) {
    const here = e.removed.filter((r) => overlaps(r, c)).map((r) => ({ startMs: Math.max(r.startMs, c.startMs), endMs: Math.min(r.endMs, c.endMs) }));
    ms.set(e.origin, (ms.get(e.origin) ?? 0) + here.reduce((n, r) => n + len(r), 0));
    known = union([...known, ...here]);
  }
  const rest = len(c) - known.reduce((n, r) => n + len(r), 0);
  if (!made.length || rest > UNKNOWN_MS) ms.set("unknown", rest);
  return [...ms].sort((a, b) => b[1] - a[1]).map(([k]) => k);
}

export function buildNotes(input: NotesInput): CutNotes {
  const { words } = input;
  const cuts = [...input.cuts].sort((a, b) => a.startMs - b.startMs);
  const outside = input.outside ?? [];
  /** 這一段有多少跟輸出的無關；幾乎都無關的就不寫。 */
  const away = (r: CutRange) => covered(r, outside);
  const here = (r: CutRange) => away(r) < AWAY;
  const journal = input.journal && outside.length ? inScope(input.journal, outside) : input.journal;
  const sections = input.sections.filter(here);
  const cutPct = (r: CutRange) => pct(covered(r, cuts) / (1 - away(r)));
  const live = (journal?.events ?? []).filter((e) => !e.undone);

  // 哪些字被剪掉了
  const gone = new Uint8Array(words.length);
  for (const c of cuts) for (const i of c.wordIds) if (i >= 0 && i < gone.length) gone[i] = 1;
  // 放在外面的片段：接起來之後聽不到，前後文不能帶到
  for (const r of outside) for (const i of cutWordIds(words, r)) gone[i] = 1;
  /** 時間 ms 之前（含）開始的最後一個字。 */
  const lastStartingBefore = (ms: number): number => {
    let lo = 0;
    let hi = words.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (words[mid].startMs < ms) lo = mid + 1;
      else hi = mid;
    }
    return lo - 1;
  };
  const keptBefore = (i: number, n: number): Word[] => {
    const out: Word[] = [];
    for (let k = i; k >= 0 && out.length < n; k--) if (!gone[k]) out.unshift(words[k]);
    return out;
  };
  const keptAfter = (i: number, n: number): Word[] => {
    const out: Word[] = [];
    for (let k = i; k < words.length && out.length < n; k++) if (!gone[k]) out.push(words[k]);
    return out;
  };
  const textIn = (r: CutRange): { text: string; count: number } => {
    const ws: Word[] = [];
    for (let k = Math.max(0, lastStartingBefore(r.startMs)); k < words.length && words[k].startMs < r.endMs; k++) {
      const w = words[k];
      if ((Math.min(w.endMs, r.endMs) - Math.max(w.startMs, r.startMs)) * 2 >= w.endMs - w.startMs && w.endMs > r.startMs) ws.push(w);
    }
    return { text: clip(joinWords(ws)), count: ws.length };
  };
  const chapterAt = (ms: number): string | undefined => sections.find((s) => s.startMs <= ms && ms < s.endMs)?.title || undefined;
  const joinNotes = journal?.joins ?? [];

  const noteCuts = cuts.map((c): NoteCut => {
    const ids = c.wordIds.filter((i) => i >= 0 && i < words.length);
    const first = ids.length ? ids[0] : lastStartingBefore(c.startMs) + 1;
    const last = ids.length ? ids[ids.length - 1] : first - 1;
    const prev = keptBefore(first - 1, CONTEXT_WORDS);
    const next = keptAfter(last + 1, CONTEXT_WORDS);
    const p = prev[prev.length - 1];
    const n = next[0];
    const near = { startMs: c.startMs - 1, endMs: c.endMs + 1 };
    const made = live.filter((e) => e.removed.some((r) => overlaps(r, c)));
    const touched = live.filter((e) => e.removed.some((r) => overlaps(r, near)) || e.restored.some((r) => overlaps(r, near)));
    const how = madeBy(c, made);
    const out: NoteCut = {
      startMs: c.startMs,
      endMs: c.endMs,
      lenMs: len(c),
      kind: ids.length ? "words" : "pause",
      text: clip(joinWords(ids.map((i) => words[i]))),
      wordCount: ids.length,
      before: joinWords(prev),
      after: joinWords(next),
      how,
    };
    const chapter = chapterAt(c.startMs);
    if (chapter) out.chapter = chapter;
    // 中間隔著外面的片段，來源時間相減不是真的停頓
    const gapBeforeMs = p && !outside.some((r) => overlaps(r, { startMs: p.endMs, endMs: c.startMs })) ? c.startMs - p.endMs : null;
    const gapAfterMs = n && !outside.some((r) => overlaps(r, { startMs: c.endMs, endMs: n.startMs })) ? n.startMs - c.endMs : null;
    if (ids.length) out.edges = { leadMs: words[first].startMs - c.startMs, tailMs: c.endMs - words[last].endMs, gapBeforeMs, gapAfterMs };
    if (p && n && gapBeforeMs !== null && gapAfterMs !== null) out.pause = { ...(ids.length ? {} : { wasMs: n.startMs - p.endMs }), leftMs: gapBeforeMs + gapAfterMs };
    if (c.join) {
      const { base, reason, hand } = c.join;
      // AI 當下建議的範圍：找最近一次、原本剪的就是 base 的那一筆
      const ai = reason ? [...joinNotes].reverse().find((j) => same(j.cut, base) || overlaps(j.proposed, c)) : undefined;
      out.join = {
        baseStartMs: base.startMs,
        baseEndMs: base.endMs,
        shiftStartMs: c.startMs - base.startMs,
        shiftEndMs: c.endMs - base.endMs,
        ...(reason ? { aiReason: reason } : {}),
        ...(ai ? { aiStartMs: ai.proposed.startMs, aiEndMs: ai.proposed.endMs } : {}),
        ...(hand ? { hand: true as const } : {}),
      };
    }
    if (made.length) {
      const rs = made[0].removed.filter((r) => overlaps(r, c));
      const firstCut = { startMs: Math.min(...rs.map((r) => r.startMs)), endMs: Math.max(...rs.map((r) => r.endMs)) };
      if (!same(firstCut, c)) out.first = firstCut;
    }
    if (touched.length > 1) out.touches = touched.length;
    return out;
  });

  // 剪了又放回來的：調刀口的小進小出不算
  const FINE: ReadonlySet<Origin> = new Set<Origin>(["nudge", "trim", "ai-join", "revert"]);
  const regrets: NoteRegret[] = [];
  for (const e of live) {
    if (FINE.has(e.origin)) continue;
    for (const r of union(minus(union(e.restored), cuts))) {
      const { text, count } = textIn(r);
      if (len(r) < REGRET_MS && !count) continue;
      const cutBy = [...new Set(live.filter((x) => x.n < e.n && x.removed.some((y) => overlaps(y, r))).map((x) => x.origin))];
      const dup = regrets.find((x) => overlaps(x, r));
      if (dup) {
        dup.startMs = Math.min(dup.startMs, r.startMs);
        dup.endMs = Math.max(dup.endMs, r.endMs);
        dup.lenMs = len(dup);
        dup.text = textIn(dup).text;
      } else regrets.push({ startMs: r.startMs, endMs: r.endMs, lenMs: len(r), text, cutBy, backBy: e.origin });
    }
  }
  regrets.sort((a, b) => a.startMs - b.startMs);

  const joins = joinNotes.map((j): NoteJoin => {
    const final = cuts.find((c) => overlaps(c, j.proposed)) ?? null;
    return { cut: j.cut, proposed: j.proposed, same: same(j.cut, j.proposed), reason: j.reason, final: final ? { startMs: final.startMs, endMs: final.endMs } : null, kept: !!final && same(final, j.proposed) };
  });

  const lastOutline = journal?.outlines[journal.outlines.length - 1];
  const outline = lastOutline
    ? {
        at: new Date(lastOutline.at).toISOString(),
        note: lastOutline.note,
        parts: lastOutline.parts.filter(here).map((p) => ({ title: p.title, startMs: p.startMs, endMs: p.endMs, cutPct: cutPct(p), points: p.points.filter(here).map((x) => ({ ...x, cutPct: cutPct(x) })) })),
      }
    : null;

  // ---- 整集的習慣數字 ----
  const byHow: Record<string, { count: number; ms: number }> = {};
  const lengths = { under1s: { count: 0, ms: 0 }, from1to5s: { count: 0, ms: 0 }, from5to30s: { count: 0, ms: 0 }, over30s: { count: 0, ms: 0 } };
  for (const c of noteCuts) {
    const h = (byHow[c.how[0]] ??= { count: 0, ms: 0 });
    h.count++;
    h.ms += c.lenMs;
    const b = c.lenMs < 1000 ? lengths.under1s : c.lenMs < 5000 ? lengths.from1to5s : c.lenMs < 30000 ? lengths.from5to30s : lengths.over30s;
    b.count++;
    b.ms += c.lenMs;
  }
  const wc = noteCuts.filter((c) => c.kind === "words");
  const pc = noteCuts.filter((c) => c.kind === "pause");
  const nums = (xs: (number | null | undefined)[]): number[] => xs.filter((x): x is number => typeof x === "number");
  const aiJoined = noteCuts.filter((c) => c.join?.aiReason && c.join.aiStartMs !== undefined);
  const handOnly = noteCuts.filter((c) => c.join?.hand && !c.join.aiReason);
  const points = outline?.parts.flatMap((p) => p.points) ?? [];
  const events = journal?.events ?? [];

  return {
    schema: NOTES_SCHEMA,
    episode: {
      name: input.name,
      media: input.mediaName,
      exportedAt: input.at,
      app: input.app,
      durationMs: Math.round(input.durationMs),
      outMs: Math.round(input.outMs),
      cutMs: noteCuts.reduce((s, c) => s + c.lenMs, 0),
      cutCount: noteCuts.length,
      recorded: events.length > 0,
      ...(events.length ? { recordedFrom: new Date(Math.min(...events.map((e: JournalEvent) => e.at))).toISOString() } : {}),
    },
    cuts: noteCuts,
    regrets,
    chapters: sections.map((s) => ({ title: s.title, startMs: s.startMs, endMs: s.endMs })),
    ai: { joins, outline },
    habits: {
      byHow,
      lengths,
      wordCuts: {
        count: wc.length,
        leadMs: stats(nums(wc.map((c) => c.edges?.leadMs))),
        tailMs: stats(nums(wc.map((c) => c.edges?.tailMs))),
        gapBeforeMs: stats(nums(wc.map((c) => c.edges?.gapBeforeMs))),
        gapAfterMs: stats(nums(wc.map((c) => c.edges?.gapAfterMs))),
        leftPauseMs: stats(nums(wc.map((c) => c.pause?.leftMs))),
      },
      pauseCuts: { count: pc.length, wasMs: stats(nums(pc.map((c) => c.pause?.wasMs))), leftMs: stats(nums(pc.map((c) => c.pause?.leftMs))) },
      joins: {
        asked: joins.length,
        same: joins.filter((j) => j.same).length,
        keptAsProposed: joins.filter((j) => !j.same && j.kept).length,
        adjustedAfter: joins.filter((j) => !j.same && j.final && !j.kept).length,
        shiftStartMs: stats(aiJoined.filter((c) => c.join!.hand).map((c) => c.startMs - c.join!.aiStartMs!)),
        shiftEndMs: stats(aiJoined.filter((c) => c.join!.hand).map((c) => c.endMs - c.join!.aiEndMs!)),
      },
      nudged: { count: handOnly.length, shiftStartMs: stats(handOnly.map((c) => c.join!.shiftStartMs)), shiftEndMs: stats(handOnly.map((c) => c.join!.shiftEndMs)) },
      regrets: { count: regrets.length, ms: regrets.reduce((s, r) => s + r.lenMs, 0) },
      undone: events.filter((e) => e.undone && e.removed.length > 0).length,
      chat: { flagged: points.filter((x) => x.chat).length, cut: points.filter((x) => x.chat && x.cutPct >= 0.8).length, plainCut: points.filter((x) => !x.chat && x.cutPct >= 0.8).length },
    },
  };
}

/** 檔名用的時間：20261229-1642。 */
export function stamp(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

/** 給人看的幾行摘要（輸出完顯示）。回傳要翻譯的句子與參數。 */
export function summaryLines(n: CutNotes): { key: string; vars: Record<string, string | number> }[] {
  const out: { key: string; vars: Record<string, string | number> }[] = [];
  const mins = (ms: number) => (ms / 60000).toFixed(1);
  const cut = n.episode.cutMs;
  if (n.episode.cutCount) out.push(cut < 60_000 ? { key: "這一集剪了 {n} 刀，共 {s} 秒", vars: { n: n.episode.cutCount, s: cut < 10_000 ? (cut / 1000).toFixed(1) : Math.round(cut / 1000) } } : { key: "這一集剪了 {n} 刀，共 {m} 分鐘", vars: { n: n.episode.cutCount, m: mins(cut) } });
  const h = n.habits.byHow;
  const text = (h.words?.count ?? 0) + (h.search?.count ?? 0);
  const line = (h.timeline?.count ?? 0) + (h.trim?.count ?? 0);
  const ai = (h.ai?.count ?? 0) + (h.chapter?.count ?? 0);
  if (n.episode.recorded) out.push({ key: "逐字稿上剪 {a} 刀、時間軸上剪 {b} 刀、整塊章節或 AI 剪 {c} 刀", vars: { a: text, b: line, c: ai } });
  if (h.unknown?.count) out.push({ key: "開始記錄之前就剪好的有 {n} 刀，不知道是怎麼剪的", vars: { n: h.unknown.count } });
  const j = n.habits.joins;
  if (j.asked) out.push({ key: "AI 接順 {n} 次，其中 {k} 次你又自己調過", vars: { n: j.asked, k: j.adjustedAfter } });
  if (n.habits.regrets.count) out.push({ key: "剪了又放回來 {n} 處", vars: { n: n.habits.regrets.count } });
  return out;
}
