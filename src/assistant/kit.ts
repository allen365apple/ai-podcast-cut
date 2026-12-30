// 最後更新：2026-12-31 04:54（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：把使用者的步驟重做回來，不會變成算 AI 做的
// 給 AI 用的工具共用的零件。工具本身在 tools.ts（逐字稿）、editTools.ts（時間軸）、soundTools.ts（聲音）、hear.ts（聽）。
import { cutRangeOf } from "../analysis/outline";
import type { CutRange } from "../analysis/cuts";
import type { Transcript } from "../analysis/types";
import { t as tr } from "../i18n";
import { joinSides, keepable, useEdits, wasUndone, type Side } from "../store/edits";
import { useProject } from "../store/project";
import { activeRange } from "../store/timeline";
import { useTranscript } from "../store/transcript";
import { formatDuration, formatMs } from "../time";
import { COLORS } from "../tracks/colors";
import { derivedOf, timelineOf } from "../tracks/current";
import { srcRanges, type Derived } from "../tracks/derive";
import { endOf, type Timeline } from "../tracks/model";
import type { Part } from "./record";

/** 工具跑完：`text` 給 AI 看，`label` 是對話裡那一行給人看的，`edit` = 有改到剪輯（可以復原）。 */
export interface ToolOut {
  text: string;
  label: string;
  edit?: boolean;
  /** 列一份清單給使用者勾（對話裡畫成勾選框，不是一行字）。 */
  pick?: Extract<Part, { kind: "pick" }>;
  /** 放一張回報卡片。 */
  report?: Extract<Part, { kind: "report" }>;
  /** 這一步是聽聲音（對話裡畫耳朵）。 */
  ear?: boolean;
  /** 要退就會連使用者自己改的一起退：列成清單讓他自己按。由舊到新。 */
  more?: readonly object[];
  /** 等了一陣子才做完的工具自己講做了哪幾筆：等的時候使用者也可能在改，不能用「前後差」算。 */
  made?: object[];
}

/** 要等的工具拿得到的東西。 */
export interface Wait {
  /** 這段回答是哪一家在答。 */
  backend: string;
  /** 這一次回答已經聽了幾段。 */
  heard: { n: number };
  /** 對話還在不在（使用者按了停、換了話題就是 false）。 */
  live: () => boolean;
  /** 現在在做什麼（顯示在對話最下面）。 */
  busy: (text: string) => void;
  /** 按停的時候要做的事。 */
  onStop: (fn: () => void) => void;
  /** 能不能把聲音傳給現在這一家 AI；沒問過就問，等使用者按。 */
  mayHear: () => Promise<boolean>;
}

export interface ToolSpec {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  run: (mediaId: string, args: Record<string, unknown>) => ToolOut;
  /** 要等的工具走這裡（run 只負責講「不能這樣用」）。 */
  later?: (mediaId: string, args: Record<string, unknown>, wait: Wait) => Promise<ToolOut>;
  /** 現在用不用得到；用不到就不放進 ChatGPT／Gemini 每一輪的清單，省字。 */
  when?: (mediaId: string, backend: string) => boolean;
}

/** 講得出原因的失敗：原樣回給 AI，它才知道怎麼換個做法。 */
export class ToolError extends Error {}

const LOCKED = "主軌鎖住了，請使用者先解鎖。";
const SWITCHED = "使用者已經換到別的錄音了，這段對話講的那一份現在沒開著。";
const NO_TEXT = "這個錄音還沒有逐字稿，請使用者先轉出逐字稿。";

/** 沒做成的那一步，對話裡給人看的一行。原因是寫給 AI 看的，只有使用者自己要處理的才照講。 */
export function failLine(tool: string, why: string): string {
  if (why === LOCKED) return tr("主軌鎖住了，先解鎖才能改");
  if (why === SWITCHED) return tr("已經換到別的錄音，這一步沒有做");
  if (why === NO_TEXT) return tr("這個錄音還沒有逐字稿");
  return tool === "find_text" ? tr("搜尋沒成功，換個方式再試") : tr("這一步沒做成");
}

export type Args = Record<string, unknown>;

export const obj = (v: unknown): Args => (v && typeof v === "object" && !Array.isArray(v) ? (v as Args) : {});
export const int = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? Math.round(v) : typeof v === "string" && /^\d+$/.test(v.trim()) ? Number(v.trim()) : null);
export const text = (v: unknown, max: number): string => (typeof v === "string" ? v.trim().slice(0, max) : "");
/** 有給、而且是數字；沒給回 undefined。 */
export function num(v: unknown, name: string): number | undefined {
  if (v === undefined || v === null) return undefined;
  const n = typeof v === "string" && v.trim() ? Number(v) : v;
  if (typeof n !== "number" || !Number.isFinite(n)) throw new ToolError(`${name} 要是數字。`);
  return n;
}
export const bool = (v: unknown): boolean | undefined => (typeof v === "boolean" ? v : v === "true" ? true : v === "false" ? false : undefined);
export const given = (v: unknown): boolean => v !== undefined && v !== null && v !== "";

/** 給的字要是清單裡的一個；沒給回 undefined。 */
export function among<T extends string>(v: unknown, name: string, list: readonly T[]): T | undefined {
  if (!given(v)) return undefined;
  const hit = list.find((x) => x === String(v).trim());
  if (!hit) throw new ToolError(`${name} 只有：${list.join("、")}。`);
  return hit;
}
/** 給的數字要是清單裡的一個；沒給回 undefined。 */
export function step(v: unknown, name: string, list: readonly number[]): number | undefined {
  const n = num(v, name);
  if (n !== undefined && !list.includes(n)) throw new ToolError(`${name} 只有：${list.join("、")}。`);
  return n;
}

export const NUM = { type: "integer", minimum: 0 } as const;
/** 第幾句：跟 AI、跟人都從 1 數；程式裡面的索引從 0 開始，進出只在 `sentence` 和 `nth` 換。 */
export const LINE = { type: "integer", minimum: 1 } as const;
export const nth = (index: number): number => index + 1;
const TIME = { type: "string", description: "成品時間 m:ss 或 m:ss.mmm" } as const;
/** 「哪一段」：每個會動到某一段的工具都收同樣三種寫法。 */
export const WHERE = { from: LINE, to: LINE, start: TIME, end: TIME } as const;
export const WHERE_HELP = "哪一段：給句子編號 from、to，或成品時間 start、end（m:ss）；都不給就是使用者現在選取的那一段。";

/** 只看專案有沒有開著，沒有逐字稿也行（配樂、音量、軌道不需要逐字稿）。 */
export function open(mediaId: string): { tl: Timeline; d: Derived } {
  if (useProject.getState().activeMediaId !== mediaId) throw new ToolError(SWITCHED);
  return { tl: timelineOf(mediaId), d: derivedOf(mediaId) };
}

export function need(mediaId: string): { t: Transcript; d: Derived } {
  const { d } = open(mediaId);
  const t = useTranscript.getState().byMedia[mediaId];
  if (!t?.sentences.length) throw new ToolError(NO_TEXT);
  return { t, d };
}

/** AI 給的「第幾句」→ 索引（檢查過範圍）。 */
export function sentence(t: Transcript, v: unknown, name: string): number {
  const i = int(v);
  if (i === null || i < 1 || i > t.sentences.length) throw new ToolError(`${name} 要是 1 到 ${t.sentences.length} 之間的句子編號。`);
  return i - 1;
}

/** 來源時間落在哪一句（索引；落在兩句中間算後面那一句）。 */
export function sentenceAt(t: Transcript, srcMs: number): number {
  let lo = 0;
  let hi = t.sentences.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (t.sentences[mid].endMs <= srcMs) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export const spanText = (list: readonly { from: number; to: number }[]) => list.map((r) => (r.from === r.to ? `${nth(r.from)}` : `${nth(r.from)}–${nth(r.to)}`)).join("、");
export const lengthLine = (d: Derived) => `成品現在長 ${formatDuration(d.outMs)}。`;
export const locked = (mediaId: string) => (timelineOf(mediaId).tracks[0].locked ? LOCKED : null);
/** 主軌鎖著就不要開始。 */
export function needMain(tl: Timeline): void {
  if (tl.tracks[0].locked) throw new ToolError(LOCKED);
}

/** 給 AI 看的精確時間：1:02.35（後面的 0 不寫）。 */
export const clock = (ms: number): string => formatMs(ms).replace(/\.?0+$/, "");

/** 「1:30」「1:02:03.5」「90」（秒）→ 毫秒。 */
export function timeOf(v: unknown, name: string): number {
  if (typeof v === "number" && Number.isFinite(v) && v >= 0) return Math.round(v * 1000);
  const m = /^(?:(\d+):)?(?:(\d+):)?(\d+(?:\.\d+)?)$/.exec(typeof v === "string" ? v.trim() : "");
  if (!m) throw new ToolError(`${name} 要寫成 m:ss，例如 "1:30"。`);
  const [a, b, sec] = [m[1], m[2], Number(m[3])];
  const [h, min] = b === undefined ? [0, Number(a ?? 0)] : [Number(a), Number(b)];
  return Math.round((h * 3600 + min * 60 + sec) * 1000);
}

/**
 * 主錄音的這一段來源，在主軌上出現在哪（成品時間）。複製過的會有好幾份，一份一段；
 * 中間剪掉幾個字的還是同一份。靜音的不算。
 */
export function runsOf(tl: Timeline, mediaId: string, r: CutRange): CutRange[] {
  const out: CutRange[] = [];
  let last: { srcEnd: number; at: number } | null = null;
  tl.tracks[0].clips.forEach((c, i) => {
    const [a, b] = [Math.max(c.inMs, r.startMs), Math.min(c.outMs, r.endMs)];
    if (c.mediaId !== mediaId || c.muted || b <= a) return;
    const span = { startMs: c.startMs + a - c.inMs, endMs: c.startMs + b - c.inMs };
    if (last && last.at === i - 1 && a >= last.srcEnd) out[out.length - 1].endMs = span.endMs;
    else out.push(span);
    last = { srcEnd: b, at: i };
  });
  return out;
}

export interface Place {
  /** 成品上的哪幾段。用句子講、而且那幾句複製過，就不只一段。 */
  runs: CutRange[];
  /** 主錄音的哪幾段（效果記在錄音上）。 */
  src: CutRange[];
  /** 給人看的說法：「第 3–5 句」「1:30–1:59」。 */
  say: string;
}

/** 看懂「哪一段」。 */
export function where(mediaId: string, args: Args): Place {
  const { tl, d } = open(mediaId);
  if (given(args.from)) {
    const { t } = need(mediaId);
    const from = sentence(t, args.from, "from");
    const to = given(args.to) ? sentence(t, args.to, "to") : from;
    if (to < from) throw new ToolError(`to（${nth(to)}）不能比 from（${nth(from)}）小。`);
    const r = cutRangeOf(t, from, to);
    const runs = runsOf(tl, mediaId, r);
    if (!runs.length) throw new ToolError(`第 ${spanText([{ from, to }])} 句在成品裡聽不到（已經剪掉了）。`);
    return { runs, src: [r], say: tr("第 {s} 句", { s: spanText([{ from, to }]) }) };
  }
  let r: CutRange | null;
  if (given(args.start) || given(args.end)) {
    r = { startMs: given(args.start) ? timeOf(args.start, "start") : 0, endMs: given(args.end) ? Math.min(timeOf(args.end, "end"), d.outMs) : d.outMs };
    if (r.startMs >= d.outMs) throw new ToolError(`成品只有 ${clock(d.outMs)}，沒有那個時間。`);
    if (r.endMs - r.startMs < 20) throw new ToolError("end 要比 start 晚。");
  } else {
    r = activeRange();
    if (!r) throw new ToolError(`要講是哪一段。${WHERE_HELP}現在沒有選取。`);
  }
  return { runs: [r], src: srcRanges(d, r), say: `${formatDuration(r.startMs)}–${formatDuration(r.endMs)}` };
}

/** 主軌上在這幾段裡的片段，先在頭尾切開。回切好的時間軸，和每一段裡的片段 id（依時間）。 */
export function carveOut(tl: Timeline, runs: readonly CutRange[], split: (tl: Timeline, ms: number, ids: readonly string[]) => Timeline): { tl: Timeline; ids: string[][] } {
  const inside = (x: Timeline, r: CutRange) => x.tracks[0].clips.filter((c) => endOf(c) > r.startMs && c.startMs < r.endMs);
  let next = tl;
  for (const r of runs) for (const ms of [r.startMs, r.endMs]) next = split(next, ms, inside(next, r).map((c) => c.id));
  // 離邊緣太近的切不動，所以認片段時放寬一點
  return { tl: next, ids: runs.map((r) => inside(next, r).filter((c) => c.startMs >= r.startMs - 40 && endOf(c) <= r.endMs + 40).map((c) => c.id)) };
}

type Past = readonly object[];
export const pastNow = (): Past => useEdits.getState().past;
/** 這之後多出來的復原紀錄。比對的是哪幾筆，不是第幾筆：紀錄滿了會從前面丟。 */
export const editsSince = (before: Past): object[] => {
  const had = new Set(before);
  return useEdits.getState().past.filter((p) => !had.has(p));
};

/** 一個工具裡連做了好幾筆修改：併成一筆，使用者按一次復原就全部回去。 */
export function mergeSince(before: Past, label: string): void {
  const had = new Set(before);
  const { past } = useEdits.getState();
  const made = past.filter((p) => !had.has(p));
  if (made.length < 2) return;
  // 剪輯內容以外的東西（目標響度這些）每一筆各自記著怎麼換回去：全部照順序做
  const sides = made.flatMap((p) => p.side ?? []);
  const side = sides.length ? joinSides(sides) : undefined;
  useEdits.setState({ past: [...past.filter((p) => had.has(p)), { ...made[made.length - 1], label, before: made[0].before, side }] });
}

/** AI 在這段對話裡做的修改（復原紀錄裡的那幾筆）。 */
let mine = new WeakSet<object>();
/** 記下這幾筆是 AI 做的。重做回來的不算新的：本來是誰做的就還是誰做的。 */
export const own = (edits: readonly object[]) => edits.forEach((p) => !wasUndone(p) && mine.add(p));
/** 重新整理之後接回來的：存著的時候就是它做的。 */
export const ownAgain = (edits: readonly object[]) => edits.forEach((p) => mine.add(p));
export const isMine = (p: object): boolean => mine.has(p);
/** 清空對話：之前做的不再算「這段對話做的」。 */
export const disown = (): void => void (mine = new WeakSet());

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * 改一樣不在剪輯內容裡的東西（專案名稱、上架資料、詞表、目標響度），記成一筆復原。
 * 復原的時候那樣東西已經被使用者改成別的了，就不去蓋掉它。沒有變化回 false。
 */
export function swap<T>(mediaId: string, label: string, get: () => T, set: (v: T) => void, next: T, kind?: string): boolean {
  const was = get();
  set(next);
  const now = get();
  if (same(was, now)) return false;
  useEdits.getState().note(mediaId, label, swapSide(get, set, was, now, kind));
  return true;
}
const swapSide = <T>(get: () => T, set: (v: T) => void, was: T, now: T, kind?: string): Side => {
  const put = (from: T, to: T) => () => void (same(get(), from) && set(to));
  return { undo: put(now, was), redo: put(was, now), ...(kind ? { keep: () => ({ kind, data: { was, now } }) } : {}) };
};
/** 登記一種 `swap`：重新整理之後照名字找回怎麼讀、怎麼寫。 */
export const swapKind = <T>(kind: string, get: () => T, set: (v: T) => void): void => keepable<{ was: T; now: T }>(kind, (_id, x) => swapSide(get, set, x.was, x.now, kind));

/** 顏色用名字講（章節、標記）。 */
export function colorIn(v: unknown): number | undefined {
  if (!given(v)) return undefined;
  const q = String(v).trim().replace(/色$/, "");
  const i = COLORS.findIndex((c) => c.name === q);
  if (i < 0) throw new ToolError(`color 只有：${COLORS.map((c) => c.name).join("、")}。`);
  return i;
}
