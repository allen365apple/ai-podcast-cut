// 最後更新：2026-12-31 04:10（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：換掉大綱的那一筆，重新整理之後也退得回去
import { create } from "zustand";
import { basisOf, transcriptKey, type Outline } from "../analysis/outline";
import type { Transcript } from "../analysis/types";
import type { Section } from "../tracks/sections";
import { keepable, useEdits, type Side } from "./edits";
import { useProject } from "./project";
import { useTranscript } from "./transcript";

/**
 * 章節大綱。跟節目筆記一樣不進 undo：它是 AI 讀完整集寫出來的東西，不是編輯。
 * 存進專案檔，重開不用再等 AI 讀一次。
 *
 * 例外是「照章節切開上色」那一類修改：它同時換掉大綱和時間軸，所以換掉的大綱掛在那一筆復原紀錄上
 * （見 outlineSide），復原時跟著回去 —— 原本沒有章節的，復原之後清單也是空的。
 *
 * 哪些章節刪掉了**不記在這裡**，由剪除範圍推出來 —— 記兩份的話，按復原之後兩邊就對不起來。
 */
/** 章節面板看哪一種：照使用者塗的顏色，或 AI 自己從頭分的。 */
export type OutlineView = "color" | "free";

/** 看哪一種不進專案檔，但要記在這個瀏覽器裡：上架台那一頁交給 AI 的章節，得跟剪輯台清單上列的是同一份。 */
const VIEW_KEY = "aicut:outline:view";

function savedViews(): Record<string, OutlineView> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(VIEW_KEY) ?? "{}");
    if (!v || typeof v !== "object") return {};
    return Object.fromEntries(Object.entries(v).filter((e): e is [string, OutlineView] => e[1] === "color" || e[1] === "free"));
  } catch {
    return {}; // 沒有 localStorage（測試、私密視窗）：照預設
  }
}

function keepViews(view: Record<string, OutlineView>): void {
  try {
    localStorage.setItem(VIEW_KEY, JSON.stringify(view));
  } catch {
    /* 存不了只是下次回到預設 */
  }
}

interface OutlineStore {
  byMedia: Record<string, Outline>;
  /** 塗了顏色之後另外留著的「AI 自己分的」那一份：兩種可以切著看，不用重跑。 */
  free: Record<string, Outline>;
  /** 現在看哪一種（個人的選擇，不存進專案，記在瀏覽器裡）。 */
  view: Record<string, OutlineView>;
  /**
   * 被換掉的舊大綱（最近幾份，不存檔）。大綱不進 undo，但章節的範圍會：重新分段之後按復原，
   * 章節回到舊的範圍，就從這裡把對得上的那一份找回來（見 pickOutline），名字和小重點才不會張冠李戴。
   */
  past: Record<string, Outline[]>;
  keep: (mediaId: string, outline: Outline) => void;
  set: (mediaId: string, outline: Outline | null) => void;
  setFree: (mediaId: string, outline: Outline | null) => void;
  setView: (mediaId: string, view: OutlineView) => void;
  /** 載入專案用：不標記 dirty。 */
  load: (mediaId: string, outline: Outline | null, free?: Outline | null) => void;
  /** AI 正在找接點的那幾段剪除（暫態）。 */
  joining: ReadonlySet<string>;
  setJoining: (cutId: string, on: boolean) => void;
}

const PAST_MAX = 8;

/**
 * 現在該用哪一份：存著的那份如果跟章節現在的範圍對得上就用它；對不上（多半是剛按了復原或重做），
 * 而被換掉的舊大綱裡有對得上的，就用那一份。都對不上還是用存著的，面板會提醒要重新分析。
 */
export function pickOutline(stored: Outline | null, past: readonly Outline[] | undefined, sections: readonly Section[], t: Transcript): Outline | null {
  if (!stored || !past?.length) return stored;
  const basis = basisOf(sections, t);
  if (stored.basis === basis) return stored;
  for (let i = past.length - 1; i >= 0; i--) if (past[i].transcript === stored.transcript && past[i].basis === basis) return past[i];
  return stored;
}

export const useOutline = create<OutlineStore>((set) => {
  const write = (slot: "byMedia" | "free", mediaId: string, outline: Outline | null, dirty: boolean) => {
    set((s) => {
      const next = { ...s[slot] };
      if (outline) next[mediaId] = outline;
      else delete next[mediaId];
      return { [slot]: next };
    });
    if (dirty) useProject.getState().markDirty();
  };
  return {
    byMedia: {},
    free: {},
    view: savedViews(),
    past: {},
    keep: (mediaId, outline) => set((s) => ({ past: { ...s.past, [mediaId]: [...(s.past[mediaId] ?? []), outline].slice(-PAST_MAX) } })),
    joining: new Set(),
    setJoining: (cutId, on) =>
      set((s) => {
        const joining = new Set(s.joining);
        if (on) joining.add(cutId);
        else joining.delete(cutId);
        return { joining };
      }),
    set: (mediaId, outline) => write("byMedia", mediaId, outline, true),
    setFree: (mediaId, outline) => write("free", mediaId, outline, true),
    setView: (mediaId, view) =>
      set((s) => {
        const next = { ...s.view, [mediaId]: view };
        keepViews(next);
        return { view: next };
      }),
    load: (mediaId, outline, free = null) => {
      set((s) => ({ past: { ...s.past, [mediaId]: [] } }));
      write("byMedia", mediaId, outline, false);
      write("free", mediaId, free, false);
    },
  };
});

/** 這個媒體現在能用的大綱：逐字稿換過之後，舊的句子編號對不上，不能再用。 */
export function outlineOf(mediaId: string): Outline | null {
  const { byMedia, past } = useOutline.getState();
  const o = byMedia[mediaId];
  const t = useTranscript.getState().byMedia[mediaId];
  return o && t && o.transcript === transcriptKey(t) ? pickOutline(o, past[mediaId], useEdits.getState().sections[mediaId] ?? [], t) : null;
}

/** 另外留著的「AI 自己分的」那一份（同樣要是這份逐字稿的才算）。 */
export function freeOutlineOf(mediaId: string): Outline | null {
  const o = useOutline.getState().free[mediaId];
  const t = useTranscript.getState().byMedia[mediaId];
  return o && t && o.transcript === transcriptKey(t) ? o : null;
}

/** 存著的兩份（不管對不對得上現在的範圍）。 */
export interface OutlinePair {
  main: Outline | null;
  free: Outline | null;
}

const pairOf = (mediaId: string): OutlinePair => {
  const s = useOutline.getState();
  return { main: s.byMedia[mediaId] ?? null, free: s.free[mediaId] ?? null };
};

/** 同一次分析出來的那一份。重新整理之後物件是新的，靠分析的時間認。 */
const sameOne = (a: Outline | null, b: Outline | null): boolean => a === b || (!!a && !!b && a.madeAt === b.madeAt && a.transcript === b.transcript && a.basis === b.basis);

/** 同一份，或同一種分法、中途只換過名字和小重點的。 */
const sameSplit = (a: Outline | null, b: Outline | null): boolean => sameOne(a, b) || (!!a && !!b && !!a.basis && a.basis === b.basis && a.transcript === b.transcript);

/**
 * 把 `placed`（那一筆修改放進去的）換回 `back`。只換還是那一筆放的那一份：
 * 之後使用者又請 AI 重新分析過的，是他另外花額度換來的，不跟著復原消失。
 * 回實際換下來的那兩份，反方向再走一次時放回去的就是它（中途改過的名字不會掉）。
 */
function swapOutline(mediaId: string, placed: OutlinePair, back: OutlinePair): OutlinePair {
  const store = useOutline.getState();
  const now = pairOf(mediaId);
  const seen = { ...placed };
  if (sameSplit(now.main, placed.main)) {
    seen.main = now.main;
    if (now.main !== back.main) store.set(mediaId, back.main);
  }
  if (sameOne(now.free, placed.free) && now.free !== back.free) store.setFree(mediaId, back.free);
  return seen;
}

/**
 * 一筆修改會順手換掉大綱時用：先拿 `side` 交給 commit，大綱換好之後叫 `done()`。
 * 復原那一筆，大綱回到 commit 之前；重做再換回來。
 */
export function outlineSide(mediaId: string): { side: Side; done: () => void } {
  const rec = { before: pairOf(mediaId), after: pairOf(mediaId) };
  return { side: sideOf(mediaId, rec), done: () => void (rec.after = pairOf(mediaId)) };
}
interface Swapped {
  before: OutlinePair;
  after: OutlinePair;
}
const sideOf = (mediaId: string, rec: Swapped): Side => ({
  undo: () => void (rec.after = swapOutline(mediaId, rec.after, rec.before)),
  redo: () => void (rec.before = swapOutline(mediaId, rec.before, rec.after)),
  keep: () => ({ kind: "outline", data: { ...rec } }),
});
keepable<Swapped>("outline", (mediaId, rec) => sideOf(mediaId, { ...rec }));
