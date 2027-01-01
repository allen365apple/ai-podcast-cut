// 最後更新：2027-01-02 06:07（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：接上錄音之後配樂位置不重算（來源時間整個換過了）
// 每個錄音的剪輯：軌道與片段、範圍效果（降噪…）、標記。每次修改是一筆可復原的動作。
import { create } from "zustand";
import type { AudioEffect } from "../analysis/effects";
import { markerId, type Marker } from "../analysis/types";
import type { SoundSpec } from "../sound/spec";
import type { Stems } from "../stems/model";
import { keepCues, single } from "../tracks/cues";
import type { Timeline } from "../tracks/model";
import type { Section } from "../tracks/sections";
import { useProject } from "./project";

export interface Snapshot {
  /** null = 還沒剪過，整份錄音原樣放在主軌。 */
  timeline: Timeline | null;
  /** 位置是來源時間。 */
  effects: AudioEffect[];
  markers: Marker[];
  /** 塗了顏色的章節，依時間排、互不重疊。 */
  sections: Section[];
  /** 降噪、壓縮器、EQ。null = 沒動過聲音。 */
  sound: SoundSpec | null;
  /** 分軌（混音以外每支麥克風各一條）。null = 沒有。 */
  stems: Stems | null;
}

/**
 * 一筆修改順手換掉、但不在 Snapshot 裡的東西（章節大綱）：復原、重做這一筆時跟著換回去。
 * 寫在那一筆紀錄上，紀錄被丟掉（超過上限、之後又做了別的事不能重做）它也跟著沒了。
 */
export interface Side {
  undo: () => void;
  redo: () => void;
  /** 這一筆把錄音的時間整個往後移了（前面接上一段）：配樂的位置已經一起移好，不能再拿舊的時間去對。 */
  rebased?: true;
  /** 寫成存得起來的樣子，重新整理之後 `sideFrom` 才做得回來。沒有的就只活到重新整理。 */
  keep?: () => Kept | null;
}
export interface Kept {
  kind: string;
  data: unknown;
}

const kinds = new Map<string, (mediaId: string, data: never) => Side>();
/** 登記一種存得起來的「順手換掉的東西」。 */
export const keepable = <T>(kind: string, make: (mediaId: string, data: T) => Side): void => void kinds.set(kind, make as never);
/** 存著的那一份 → 可以用的。不認得的回 null。 */
export function sideFrom(mediaId: string, k: Kept): Side | null {
  if (k.kind === MANY) {
    const list = (k.data as Kept[]).map((x) => sideFrom(mediaId, x));
    return list.every((x) => x !== null) ? joinSides(list as Side[]) : null;
  }
  return kinds.get(k.kind)?.(mediaId, k.data as never) ?? null;
}
const MANY = "many";
/** 好幾個併成一個：照順序重做、倒著復原。 */
export const joinSides = (list: readonly Side[]): Side => ({
  undo: () => [...list].reverse().forEach((x) => x.undo()),
  redo: () => list.forEach((x) => x.redo()),
  keep: () => {
    const data = list.map((x) => x.keep?.() ?? null);
    return data.every((x) => x !== null) ? { kind: MANY, data } : null;
  },
});

export interface Patch {
  label: string;
  mediaId: string;
  before: Snapshot;
  after: Snapshot;
  /** 播放線要不要跟著內容走：剪掉、放回會，搬動片段不會。 */
  follow: boolean;
  /** 同一次拖曳裡的修改共用一個名字，合成一筆復原。 */
  merge?: string;
  side?: Side;
}

const MAX_HISTORY = 200;

/** 退掉過的那幾筆。再做回來的還是同一筆，誰做的不會因此換人。 */
const undone = new WeakSet<Patch>();
export const wasUndone = (p: object): boolean => undone.has(p as Patch);

interface EditsStore {
  timelines: Record<string, Timeline>;
  effects: Record<string, AudioEffect[]>;
  markers: Record<string, Marker[]>;
  sections: Record<string, Section[]>;
  sounds: Record<string, SoundSpec>;
  stems: Record<string, Stems>;
  past: Patch[];
  future: Patch[];
  /** 最近一次修改的 follow，播放引擎看這個決定播放線放哪。 */
  follow: boolean;
  /** 換掉其中幾份（一筆復原）。內容都沒變就不記，回 false。 */
  commit: (mediaId: string, label: string, next: Partial<Snapshot>, follow?: boolean, merge?: string, side?: Side) => boolean;
  /** 剪輯內容沒動，只記一筆復原：改的是專案名稱、上架資料、詞表這些不在 Snapshot 裡的東西。 */
  note: (mediaId: string, label: string, side: Side) => void;
  addMarker: (mediaId: string, ms: number, title?: string) => string;
  updateMarker: (mediaId: string, id: string, patch: Partial<Omit<Marker, "id">>) => void;
  removeMarker: (mediaId: string, id: string) => void;
  /** merge：連續幾次用同一個字串，復原時算一筆（拉拉桿用）。 */
  addEffects: (mediaId: string, list: AudioEffect[], label: string, merge?: string) => void;
  updateEffect: (mediaId: string, id: string, patch: Partial<Omit<AudioEffect, "id">>) => void;
  removeEffect: (mediaId: string, id: string) => void;
  undo: () => void;
  redo: () => void;
  /** 一次換掉最上面幾筆：off 退掉、on 做回來（都是由舊到新）。能不能這樣換由叫的人先確認。 */
  shift: (off: readonly Patch[], on: readonly Patch[]) => void;
  /** 重新整理之後：剪輯、復原紀錄都放回離開時的那一份。 */
  resume: (mediaId: string, state: Snapshot, past: Patch[], future: Patch[]) => void;
  /** 專案載入：直接放入，不記復原。 */
  load: (mediaId: string, next: Partial<Snapshot>) => void;
  clear: (mediaId: string) => void;
}

const NONE: never[] = [];
const byMs = (a: Marker, b: Marker) => a.ms - b.ms;
const byStart = (a: AudioEffect, b: AudioEffect) => a.startMs - b.startMs;
/** 同一種效果、同一段。 */
const spot = (e: AudioEffect) => `${e.kind}|${e.startMs}|${e.endMs}`;

export const useEdits = create<EditsStore>((set, get) => {
  const snapshot = (id: string): Snapshot => ({ timeline: get().timelines[id] ?? null, effects: get().effects[id] ?? NONE, markers: get().markers[id] ?? NONE, sections: get().sections[id] ?? NONE, sound: get().sounds[id] ?? null, stems: get().stems[id] ?? null });
  const put = (s: EditsStore, id: string, x: Snapshot) => {
    const swap = <T,>(all: Record<string, T>, v: T | null): Record<string, T> => {
      if (all[id] === (v ?? undefined)) return all;
      const next = { ...all };
      if (v) next[id] = v;
      else delete next[id];
      return next;
    };
    // 沒換的那一份保留原本的物件，只看其中一份的畫面才不會跟著重畫
    return {
      timelines: swap(s.timelines, x.timeline),
      sounds: swap(s.sounds, x.sound),
      stems: swap(s.stems, x.stems),
      effects: s.effects[id] === x.effects ? s.effects : { ...s.effects, [id]: x.effects },
      markers: s.markers[id] === x.markers ? s.markers : { ...s.markers, [id]: x.markers },
      sections: s.sections[id] === x.sections ? s.sections : { ...s.sections, [id]: x.sections },
    };
  };
  const commit: EditsStore["commit"] = (mediaId, label, next, follow = true, merge, side) => {
    const before = snapshot(mediaId);
    const after = { ...before, ...next };
    // 改主軌的動作有好幾十種，配樂跟著接點走只在這裡做一次，哪一種都不會漏
    if (before.timeline && after.timeline) after.timeline = (side?.rebased ? single : keepCues)(before.timeline, after.timeline);
    if ((Object.keys(after) as (keyof Snapshot)[]).every((k) => after[k] === before[k])) return false;
    const { past } = get();
    const last = past[past.length - 1];
    const same = !!merge && last?.merge === merge && last.mediaId === mediaId;
    const tied = side ?? (same ? last.side : undefined);
    const patch: Patch = { label, mediaId, before: same ? last.before : before, after, follow, ...(merge ? { merge } : {}), ...(tied ? { side: tied } : {}) };
    set((s) => ({ ...put(s, mediaId, after), follow, past: [...(same ? past.slice(0, -1) : past.slice(-(MAX_HISTORY - 1))), patch], future: [] }));
    useProject.getState().markDirty();
    return true;
  };
  const step = (from: "past" | "future") => {
    const list = get()[from];
    const p = list[list.length - 1];
    if (!p) return;
    const to = from === "past" ? "future" : "past";
    if (from === "past") undone.add(p);
    set((s) => ({ ...put(s, p.mediaId, from === "past" ? p.before : p.after), follow: p.follow, [from]: s[from].slice(0, -1), [to]: [...s[to], p] }));
    p.side?.[from === "past" ? "undo" : "redo"]();
    useProject.getState().markDirty();
  };

  return {
    timelines: {},
    effects: {},
    markers: {},
    sections: {},
    sounds: {},
    stems: {},
    past: [],
    future: [],
    follow: true,
    commit,
    note: (mediaId, label, side) => {
      const same = snapshot(mediaId);
      set((s) => ({ follow: false, past: [...s.past.slice(-(MAX_HISTORY - 1)), { label, mediaId, before: same, after: same, follow: false, side }], future: [] }));
      useProject.getState().markDirty();
    },

    addMarker: (id, ms, title = "") => {
      const m: Marker = { id: markerId(ms), ms: Math.max(0, Math.round(ms)), title };
      commit(id, "新增標記", { markers: [...snapshot(id).markers, m].sort(byMs) });
      return m.id;
    },
    updateMarker: (id, marker, patch) => {
      const list = snapshot(id).markers;
      if (list.some((m) => m.id === marker)) commit(id, "調整標記", { markers: list.map((m) => (m.id === marker ? { ...m, ...patch } : m)).sort(byMs) });
    },
    removeMarker: (id, marker) => {
      const list = snapshot(id).markers;
      if (list.some((m) => m.id === marker)) commit(id, "移除標記", { markers: list.filter((m) => m.id !== marker) });
    },

    addEffects: (id, list, label, merge) => {
      if (!list.length) return;
      const ids = new Set(list.map((e) => e.id));
      // 同一段再套一次同一種效果是「改數值」，不是再疊一層 —— 不然降噪按兩次就變兩倍。
      const same = new Set(list.map(spot));
      commit(id, label, { effects: [...snapshot(id).effects.filter((e) => !ids.has(e.id) && !same.has(spot(e))), ...list].sort(byStart) }, true, merge);
    },
    updateEffect: (id, effect, patch) => {
      const list = snapshot(id).effects;
      if (list.some((e) => e.id === effect)) commit(id, "調整效果", { effects: list.map((e) => (e.id === effect ? { ...e, ...patch } : e)).sort(byStart) });
    },
    removeEffect: (id, effect) => {
      const list = snapshot(id).effects;
      if (list.some((e) => e.id === effect)) commit(id, "移除效果", { effects: list.filter((e) => e.id !== effect) });
    },

    undo: () => step("past"),
    redo: () => step("future"),
    shift: (off, on) => {
      for (let i = 0; i < off.length; i++) step("past");
      if (!on.length) return;
      // 本來就是接下來要重做的那幾步：後面剩下的還能繼續重做，不要丟掉
      const { future } = get();
      if (!on.every((p, i) => future[future.length - 1 - i] === p)) set({ future: [...on].reverse() });
      for (let i = 0; i < on.length; i++) step("future");
    },
    resume: (id, state, past, future) => {
      future.forEach((p) => undone.add(p));
      // 分兩次：先放剪輯再放紀錄，剪輯紀錄（journal）才不會當成剛剪了一刀
      set((s) => put(s, id, state));
      set({ past, future });
    },
    load: (id, next) => set((s) => put(s, id, { timeline: null, effects: NONE, markers: NONE, sections: NONE, sound: null, stems: null, ...next })),
    clear: (id) =>
      set((s) => {
        const drop = <T,>(r: Record<string, T>) => {
          const next = { ...r };
          delete next[id];
          return next;
        };
        return { timelines: drop(s.timelines), effects: drop(s.effects), markers: drop(s.markers), sections: drop(s.sections), sounds: drop(s.sounds), stems: drop(s.stems), past: s.past.filter((p) => p.mediaId !== id), future: s.future.filter((p) => p.mediaId !== id) };
      }),
  };
});
