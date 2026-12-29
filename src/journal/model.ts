// 最後更新：2026-12-29 16:42（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：新增：剪輯紀錄的資料形狀與純函式（每一筆修改多剪了哪裡、放回了哪裡）
// 剪輯紀錄：每一筆會改到「剪掉哪些地方」的修改記一筆，連同是從哪裡下手的。
// 只記來源時間（毫秒），不記字：字在整理成檔案的時候才從逐字稿對出來，重新辨識過也不會錯位。
import type { CutRange } from "../analysis/cuts";

/**
 * 這一刀是從哪裡下手的。
 * words 逐字稿上選字刪掉、search 搜尋結果全部剪掉、chapter 章節面板整塊刪、
 * ai AI 對話動手剪、ai-join AI 接順、nudge 早一點晚一點、revert 還原接點、
 * trim 時間軸上拉邊緣或移動接點、timeline 時間軸上直接剪、import 匯入別的軟體的剪接。
 */
export const ORIGINS = ["words", "search", "chapter", "ai", "ai-join", "nudge", "revert", "trim", "timeline", "import"] as const;
export type Origin = (typeof ORIGINS)[number];

export interface JournalEvent {
  /** 這一集裡第幾筆（只增不減）。 */
  n: number;
  /** 什麼時候做的（毫秒時間戳）。 */
  at: number;
  origin: Origin;
  /** 這一筆多剪掉的範圍（來源時間）。 */
  removed: CutRange[];
  /** 這一筆放回來的範圍。 */
  restored: CutRange[];
  /** 之後被復原了。 */
  undone?: true;
}

/** AI 接順當下的提議：原本剪哪裡、它建議改成剪哪裡。之後人再調，這一份不會變。 */
export interface JoinNote {
  at: number;
  /** 接順之前剪掉的範圍。 */
  cut: CutRange;
  /** AI 建議改成剪這裡。跟 cut 一樣 = 它說原本就很順。 */
  proposed: CutRange;
  reason: string;
}

export interface OutlineNotePoint {
  title: string;
  /** AI 標成閒聊、離題。 */
  chat: boolean;
  startMs: number;
  endMs: number;
}

export interface OutlineNotePart {
  title: string;
  startMs: number;
  endMs: number;
  points: OutlineNotePoint[];
}

/** AI 分章節當下的結果，連同使用者交代它的話。 */
export interface OutlineNote {
  at: number;
  /** 使用者打字交代的話（沒有就是空的）。 */
  note: string;
  parts: OutlineNotePart[];
}

export interface Journal {
  v: 1;
  /** 下一筆的編號。 */
  next: number;
  events: JournalEvent[];
  joins: JoinNote[];
  outlines: OutlineNote[];
}

/** 一集最多留幾筆：超過先丟被復原的，再丟最舊的。 */
export const MAX_EVENTS = 4000;
export const MAX_JOINS = 600;
/** 章節只留最近幾次的結果。 */
export const MAX_OUTLINES = 4;

export const emptyJournal = (): Journal => ({ v: 1, next: 1, events: [], joins: [], outlines: [] });

export const isEmpty = (j: Journal | null | undefined): boolean => !j || (!j.events.length && !j.joins.length && !j.outlines.length);

const ok = (r: CutRange) => r.endMs > r.startMs;

/** 排好、併掉重疊與相連的。 */
export function union(ranges: readonly CutRange[]): CutRange[] {
  const rs = ranges.filter(ok).map((r) => ({ startMs: r.startMs, endMs: r.endMs })).sort((a, b) => a.startMs - b.startMs);
  const out: CutRange[] = [];
  for (const r of rs) {
    const last = out[out.length - 1];
    if (last && r.startMs <= last.endMs) last.endMs = Math.max(last.endMs, r.endMs);
    else out.push(r);
  }
  return out;
}

/** a 裡面、不在 b 裡面的部分。兩邊都要先排好、不重疊。 */
export function minus(a: readonly CutRange[], b: readonly CutRange[]): CutRange[] {
  const out: CutRange[] = [];
  let j = 0;
  for (const r of a) {
    let at = r.startMs;
    while (j < b.length && b[j].endMs <= at) j++;
    for (let k = j; k < b.length && b[k].startMs < r.endMs; k++) {
      if (b[k].startMs > at) out.push({ startMs: at, endMs: b[k].startMs });
      at = Math.max(at, b[k].endMs);
    }
    if (at < r.endMs) out.push({ startMs: at, endMs: r.endMs });
  }
  return out.filter(ok);
}

/** 修改前後「剪掉的範圍」差在哪。 */
export function diffHoles(before: readonly CutRange[], after: readonly CutRange[]): { removed: CutRange[]; restored: CutRange[] } {
  const a = union(before);
  const b = union(after);
  return { removed: minus(b, a), restored: minus(a, b) };
}

export const overlaps = (a: CutRange, b: CutRange): boolean => a.startMs < b.endMs && a.endMs > b.startMs;

/** 加一筆。超過上限時先丟被復原的，再丟最舊的。 */
export function withEvent(j: Journal, e: Omit<JournalEvent, "n">): { journal: Journal; n: number } {
  const n = j.next;
  let events = [...j.events, { ...e, n }];
  if (events.length > MAX_EVENTS) {
    const drop = events.length - MAX_EVENTS;
    const undone = events.filter((x) => x.undone).slice(0, drop).map((x) => x.n);
    const gone = new Set(undone);
    events = events.filter((x) => !gone.has(x.n));
    if (events.length > MAX_EVENTS) events = events.slice(events.length - MAX_EVENTS);
  }
  return { journal: { ...j, next: n + 1, events }, n };
}

/** 換掉某一筆的內容（同一次拖曳、連按早一點晚一點會併成一筆）；變成沒有差別就整筆拿掉。 */
export function withEventReplaced(j: Journal, n: number, patch: Pick<JournalEvent, "removed" | "restored">): Journal {
  const empty = !patch.removed.length && !patch.restored.length;
  return { ...j, events: j.events.flatMap((e) => (e.n !== n ? [e] : empty ? [] : [{ ...e, ...patch }])) };
}

/** 標成被復原，或重做回來。 */
export function withUndone(j: Journal, ns: readonly number[], undone: boolean): Journal {
  if (!ns.length) return j;
  const set = new Set(ns);
  return {
    ...j,
    events: j.events.map((e) => {
      if (!set.has(e.n) || !!e.undone === undone) return e;
      const { undone: _was, ...rest } = e;
      return undone ? { ...rest, undone: true as const } : rest;
    }),
  };
}

export function withJoin(j: Journal, note: JoinNote): Journal {
  return { ...j, joins: [...j.joins, note].slice(-MAX_JOINS) };
}

export function withOutline(j: Journal, note: OutlineNote): Journal {
  return { ...j, outlines: [...j.outlines, note].slice(-MAX_OUTLINES) };
}

// ---- 讀檔：專案檔會被手改、被別的版本寫過，壞掉的條目丟掉，不讓一筆壞資料拖垮整份 ----

const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const fin = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const str = (v: unknown, max: number): string => (typeof v === "string" ? v.slice(0, max) : "");

function range(v: unknown): CutRange | null {
  const o = rec(v);
  return o && fin(o.startMs) && fin(o.endMs) && o.endMs > o.startMs && o.startMs >= 0 ? { startMs: o.startMs, endMs: o.endMs } : null;
}

const ranges = (v: unknown): CutRange[] => (Array.isArray(v) ? v.flatMap((x) => range(x) ?? []) : []);

export function sanitizeJournal(v: unknown): Journal | null {
  const o = rec(v);
  if (!o || o.v !== 1) return null;
  const events = (Array.isArray(o.events) ? o.events : []).flatMap((x): JournalEvent[] => {
    const e = rec(x);
    if (!e || !fin(e.n) || !fin(e.at) || !ORIGINS.includes(e.origin as Origin)) return [];
    const removed = ranges(e.removed);
    const restored = ranges(e.restored);
    if (!removed.length && !restored.length) return [];
    return [{ n: e.n, at: e.at, origin: e.origin as Origin, removed, restored, ...(e.undone === true ? { undone: true as const } : {}) }];
  });
  const joins = (Array.isArray(o.joins) ? o.joins : []).flatMap((x): JoinNote[] => {
    const e = rec(x);
    const cut = range(e?.cut);
    const proposed = range(e?.proposed);
    return e && fin(e.at) && cut && proposed ? [{ at: e.at, cut, proposed, reason: str(e.reason, 300) }] : [];
  });
  const outlines = (Array.isArray(o.outlines) ? o.outlines : []).flatMap((x): OutlineNote[] => {
    const e = rec(x);
    if (!e || !fin(e.at) || !Array.isArray(e.parts)) return [];
    const parts = e.parts.flatMap((p): OutlineNotePart[] => {
      const q = rec(p);
      const r = range(q);
      if (!q || !r) return [];
      const points = (Array.isArray(q.points) ? q.points : []).flatMap((y): OutlineNotePoint[] => {
        const z = rec(y);
        const s = range(z);
        return z && s ? [{ title: str(z.title, 120), chat: z.chat === true, ...s }] : [];
      });
      return [{ title: str(q.title, 120), ...r, points }];
    });
    return parts.length ? [{ at: e.at, note: str(e.note, 600), parts }] : [];
  });
  const top = events.reduce((m, e) => Math.max(m, e.n), 0);
  const j: Journal = { v: 1, next: Math.max(fin(o.next) ? o.next : 1, top + 1), events: events.slice(-MAX_EVENTS), joins: joins.slice(-MAX_JOINS), outlines: outlines.slice(-MAX_OUTLINES) };
  return isEmpty(j) ? null : j;
}
