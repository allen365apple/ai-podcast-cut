// 最後更新：2027-01-02 04:50（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：剪輯紀錄認得「接上錄音」「放回主要錄音」
// 剪輯紀錄的 store。不改 store/edits.ts：訂閱它，比對每一筆修改前後「剪掉的範圍」，有差才記。
// 復原、重做、併進上一筆（同一次拖曳、連按早一點晚一點）靠復原紀錄的變化分辨。
import { practicing } from "../guide/flag";
import { create } from "zustand";
import type { CutRange } from "../analysis/cuts";
import type { Outline } from "../analysis/outline";
import type { Transcript } from "../analysis/types";
import { useEdits } from "../store/edits";
import { useProject } from "../store/project";
import { useTranscript } from "../store/transcript";
import type { Timeline } from "../tracks/model";
import { holesOf } from "../tracks/ops";
import { diffHoles, emptyJournal, withEvent, withEventReplaced, withJoin, withOutline, withUndone, type Journal, type Origin } from "./model";

interface JournalStore {
  byMedia: Record<string, Journal>;
  /** 讀檔後放進來（null = 這一集沒有紀錄）。 */
  load: (mediaId: string, journal: Journal | null) => void;
  clear: (mediaId: string) => void;
}

export const useJournal = create<JournalStore>((set) => ({
  byMedia: {},
  load: (mediaId, journal) =>
    set((s) => {
      const { [mediaId]: _old, ...rest } = s.byMedia;
      return { byMedia: journal ? { ...rest, [mediaId]: journal } : rest };
    }),
  clear: (mediaId) =>
    set((s) => {
      const { [mediaId]: _old, ...rest } = s.byMedia;
      return { byMedia: rest };
    }),
}));

export const journalOf = (mediaId: string): Journal | null => useJournal.getState().byMedia[mediaId] ?? null;

const put = (mediaId: string, fn: (j: Journal) => Journal): void => useJournal.setState((s) => ({ byMedia: { ...s.byMedia, [mediaId]: fn(s.byMedia[mediaId] ?? emptyJournal()) } }));

// ---- 這一刀是從哪裡下手的 ----

let current: Origin | null = null;

/**
 * 在 fn 裡做的修改都算是從 origin 下手的。要包在真正修改的那一行外面（同步）。
 * 包了好幾層以最外面那一層為準：AI 對話呼叫的剪字，算 AI 的。
 */
export function withOrigin<T>(origin: Origin, fn: () => T): T {
  if (current) return fn();
  current = origin;
  try {
    return fn();
  } finally {
    current = null;
  }
}

/** 沒有特別標的修改：時間軸上拉邊緣、移動接點算修邊，匯入算匯入，其餘都是時間軸上直接剪。 */
const TRIM_LABELS = new Set(["修剪", "移動接點"]);
/** 只改名字、把下一段錄音接上來、把整份錄音放回來：都不是在剪內容。 */
const NAME_LABELS = new Set(["取名字", "拿掉名字", "接上錄音", "放回主要錄音"]);
const byLabel = (label: string): Origin => (TRIM_LABELS.has(label) ? "trim" : label === "匯入剪接" ? "import" : "timeline");

// ---- 看著每一筆修改 ----

type Edits = ReturnType<typeof useEdits.getState>;
type Patch = Edits["past"][number];

/** 復原紀錄裡的每一筆，對到剪輯紀錄的哪幾筆。 */
const byPatch = new WeakMap<Patch, number[]>();
/** 重新整理要把復原紀錄存起來再接回去：這個對照也跟著存（見 store/history.ts）。 */
export const notesOf = (p: Patch): number[] | undefined => byPatch.get(p);
export const linkNotes = (p: Patch, ns: number[]): void => void byPatch.set(p, ns);

const sourceMs = (mediaId: string): number => useProject.getState().media.find((m) => m.id === mediaId)?.probe?.duration_ms ?? useTranscript.getState().byMedia[mediaId]?.durationMs ?? 0;

/** null = 還沒剪過，沒有剪掉任何地方。 */
const holes = (tl: Timeline | null, mediaId: string, durationMs: number): CutRange[] => (tl ? holesOf(tl, mediaId, durationMs) : []);

const mark = (p: Patch, undone: boolean): void => {
  const ns = byPatch.get(p);
  if (ns?.length) put(p.mediaId, (j) => withUndone(j, ns, undone));
};

/** 給 useEdits.subscribe 用。匯出是為了測試。 */
export function watch(s: Edits, prev: Edits, now: () => number = Date.now): void {
  if (practicing() || (s.past === prev.past && s.future === prev.future)) return;
  const top = s.past[s.past.length - 1];
  const prevTop = prev.past[prev.past.length - 1];
  const prevNext = prev.future[prev.future.length - 1];
  // 復原：最上面那一筆搬到「可以重做」那一疊
  if (prevTop && s.future.length === prev.future.length + 1 && s.future[s.future.length - 1] === prevTop) return mark(prevTop, true);
  // 重做：搬回來
  if (prevNext && top === prevNext && s.past.length === prev.past.length + 1) return mark(prevNext, false);
  // 不是新的一筆（清掉某個錄音、讀檔）
  if (!top || top === prevTop || prev.past.includes(top)) return;

  // 從尾巴數起、被這一筆取代掉的那幾筆：併進上一筆是一筆；AI 一個工具連做好幾筆、事後併成一筆是好幾筆
  const tail: Patch[] = [];
  for (let i = prev.past.length - 1; i >= 0 && !s.past.includes(prev.past[i]); i--) tail.push(prev.past[i]);
  const carried = tail.flatMap((p) => byPatch.get(p) ?? []);
  const id = top.mediaId;
  if (s.timelines[id] === prev.timelines[id]) {
    // 時間軸沒動：事後併成一筆的，復原時要整批一起標
    if (carried.length) byPatch.set(top, carried);
    return;
  }
  if (NAME_LABELS.has(top.label)) return;
  const dur = sourceMs(id);
  const d = diffHoles(holes(top.before.timeline, id, dur), holes(top.after.timeline, id, dur));
  const changed = d.removed.length > 0 || d.restored.length > 0;
  if (tail.length === 1 && tail[0].before === top.before && carried.length) {
    // 併進上一筆：同一筆紀錄改成從頭到現在的差別
    put(id, (j) => withEventReplaced(j, carried[0], d));
    if (changed) byPatch.set(top, carried);
    return;
  }
  // 切開、搬動、上色這類沒有多剪也沒有放回的修改不記
  if (!changed) return;
  let n = 0;
  put(id, (j) => {
    const r = withEvent(j, { at: now(), origin: current ?? byLabel(top.label), ...d });
    n = r.n;
    return r.journal;
  });
  byPatch.set(top, [n]);
}

useEdits.subscribe((s, prev) => watch(s, prev));

// ---- AI 當下的提議：之後會被人調整、被下一次分析蓋掉，所以當場留一份 ----

const round = (r: CutRange): CutRange => ({ startMs: Math.round(r.startMs), endMs: Math.round(r.endMs) });

/** AI 接順回來了：原本剪哪裡、它建議改成剪哪裡。 */
export function noteJoin(mediaId: string, cut: CutRange, proposed: CutRange, reason: string, at = Date.now()): void {
  put(mediaId, (j) => withJoin(j, { at, cut: round(cut), proposed: round(proposed), reason: reason.slice(0, 300) }));
  useProject.getState().markDirty();
}

/** AI 分好章節了：每一段、每個小重點在哪裡，哪些它標成閒聊。 */
export function noteOutline(mediaId: string, outline: Outline, tr: Transcript, note = "", at = Date.now()): void {
  const span = (from: number, to: number): CutRange | null => {
    const a = tr.sentences[from];
    const b = tr.sentences[to];
    return a && b && b.endMs > a.startMs ? { startMs: a.startMs, endMs: b.endMs } : null;
  };
  const parts = outline.parts.flatMap((p) => {
    const r = span(p.from, p.to);
    if (!r) return [];
    const points = p.points.flatMap((x) => {
      const s = span(x.from, x.to);
      return s ? [{ title: x.title, chat: x.chat, ...s }] : [];
    });
    return [{ title: p.title, ...r, points }];
  });
  if (!parts.length) return;
  put(mediaId, (j) => withOutline(j, { at, note: note.slice(0, 600), parts }));
  useProject.getState().markDirty();
}
