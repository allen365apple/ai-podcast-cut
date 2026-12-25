// 最後更新：2026-12-26 03:20（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：時間軸改成片段：切開就是兩塊，可以點選、多選、拉邊緣
import { create } from "zustand";
import { applyOverride, NO_OVERRIDE, tapTempo, type BeatGrid, type GridOverride } from "../analysis/beats";
import { collectTargets, snapValue, toleranceMs, type SnapEnabled, type SnapKind, type SnapSources, type SnapTarget } from "../analysis/snap";
import type { CutRange } from "../analysis/cuts";
import { EMPTY_AXIS, pickClips, solidRange, toOut, type Axis } from "../timeline/axis";
import { usePlayback } from "./playback";

// 縮放、捲動用的都是**剪完之後**的時間（跟畫面上的片段一樣）；
// 選取、入出點、吸附目標記的是來源時間。兩邊的換算在 timeline/axis.ts。
export const MAX_PX_PER_SEC = 500;

/** 選取的最短長度：比這短就當作沒選（setSelection 會丟掉）。 */
export const MIN_RANGE_MS = 20;

/** 波形 / 頻譜 / 疊合（頻譜是 on-demand 的 PNG，見 timeline/SpectrogramLayer）。 */
export type TimelineViewMode = "wave" | "spectrum" | "both";

export interface TimeSelection {
  startMs: number;
  endMs: number;
  /** 從逐字稿選的（以字為單位），不是在波形上拖的。 */
  words?: boolean;
}

interface TimelineStore {
  /** null = 看全長。 */
  pxPerSec: number | null;
  /** 看全長時的比例，也是縮小的下限。剪短之後不會自己放大，要按「看全長」才重算。 */
  fitPxPerSec: number;
  /** 時間軸看得到的寬度（px）。 */
  viewWidth: number;
  /** 目前剪輯的座標：有哪些片段、各在哪裡。由 Workspace 跟著剪輯更新。 */
  axis: Axis;
  /** 選取的片段（來源範圍）。跟時間選取不會同時有。 */
  clips: CutRange[];
  showLoudness: boolean;
  viewMode: TimelineViewMode;
  setViewMode: (m: TimelineViewMode) => void;
  /** wave → spectrum → both → wave */
  cycleViewMode: () => void;
  /** 目前的時間選取（逐字稿選的字，或入點到出點）。 */
  selection: TimeSelection | null;
  /** 播放選取時是否循環。 */
  loopSelection: boolean;
  /** 畫面左緣是剪完之後的第幾毫秒。 */
  viewStartMs: number;
  /** 目前媒體的拍網格（剪音樂用；語音檔信心低時為 null）。 */
  beatGrid: BeatGrid | null;
  /** 時間軸上顯示拍線 / 小節線。 */
  showBeats: boolean;
  /**
   * 吸附：拖曳、切刀、修剪、逐字稿選取全部吸到同一組目標。
   * enabled 是總開關（快捷鍵 N），四個子項各自可關。
   */
  snap: SnapEnabled & { enabled: boolean };
  /** 吸附目標的來源（接縫 / 句界 / 字界 / 播放線 / 長度），由 UI 在 EDL 或逐字稿變動時餵進來。 */
  snapSources: SnapSources;
  /** 由 snapSources × snap 預先攤平；拖曳過程中每一幀都要用，不能每次重算。 */
  snapTargets: SnapTarget[];
  /** 最近一次吸到哪裡（波形上畫指示線）。 */
  lastSnapHit: { ms: number; kind: SnapKind } | null;
  /**
   * 精準修剪器正在看哪一個接縫（記位置而不是 afterKeepId）。
   *
   * keep 是從候選推導出來的，剪除區一移動、切點一生效，keep.id 就整個重新編號 ——
   * 用 id 當持久參照，面板會在你修剪完之後指到另一個接縫上。位置則不會騙人。
   */
  focusSeamMs: number | null;
  /** AI 偵測到的原始網格（未套人工修正）。 */
  rawGrid: BeatGrid | null;
  gridOverride: GridOverride;
  /** 敲拍的時間戳（毫秒，效能計時）。 */
  taps: number[];
  setBeatGrid: (g: BeatGrid | null) => void;
  /** 倍速 / 半速（AI 抓成半拍時一鍵修正）。 */
  scaleGrid: (factor: number) => void;
  /** 把某個時間點設成小節首拍。 */
  setDownbeatAt: (ms: number) => void;
  /** 敲一下（≥3 下就套用測到的 BPM）；回目前測到的 BPM。 */
  tap: (nowMs: number) => number | null;
  resetGrid: () => void;
  toggleBeats: () => void;
  /** 吸附總開關（N）。 */
  toggleSnap: () => void;
  /** 滑過波形就聽得到（Final Cut 的 audio skimming，Shift+S）。 */
  skim: boolean;
  toggleSkim: () => void;
  setSnapKind: (kind: keyof SnapEnabled, on: boolean) => void;
  setSnapSources: (src: SnapSources) => void;
  /** 吸附一個時間值（拖曳接縫 / 切刀 / 微調都走這支），順便記下吸到哪。 */
  snapMs: (ms: number) => number;
  clearSnapHit: () => void;
  setFocusSeam: (ms: number | null) => void;
  /**
   * I / O：用播放線標入點 / 出點。
   *
   * 只標了一端的時候**不能**先做出一個 1 ms 的選取當佔位 —— setSelection 有 20 ms 下限，
   * 那種佔位會當場被丟掉，使用者按了 I 再按 O 什麼都不會發生。所以先記在 pendingIn /
   * pendingOut，等另一端到齊才組成選取。回傳這一下有沒有湊成完整的一段。
   */
  markIn: (ms: number) => boolean;
  markOut: (ms: number) => boolean;
  /** 只清掉一端，另一端留著等新的。 */
  clearMark: (side: "in" | "out") => void;
  /** 只標了一端、還在等另一端的入 / 出點。 */
  pendingIn: number | null;
  pendingOut: number | null;
  setViewWidth: (px: number) => void;
  /** refit：不是使用者剪的（剛開檔、換檔），看全長時重新貼齊。 */
  setAxis: (axis: Axis, refit: boolean) => void;
  setPxPerSec: (px: number | null) => void;
  /** 縮放。anchorX = 固定住的位置（px）；不給就固定播放線，播放線不在畫面上時把它帶到中間。 */
  zoomBy: (factor: number, anchorX?: number) => void;
  fit: () => void;
  zoomToSelection: () => void;
  setViewStart: (outMs: number) => void;
  toggleLoudness: () => void;
  setSelection: (sel: TimeSelection | null) => void;
  setClips: (clips: CutRange[]) => void;
  toggleLoop: () => void;
}

/** 夾在 [fit, MAX]；fit 以下沒有意義（波形比容器窄）。 */
export function clampZoom(px: number, fit: number): number {
  const lo = Math.max(0.01, fit);
  return Math.max(lo, Math.min(MAX_PX_PER_SEC, px));
}

/** 從目前值乘上倍率；落回 fit（含誤差）就回 null 代表整段適配。 */
export function nextZoom(cur: number | null, fit: number, factor: number): number | null {
  const next = clampZoom((cur ?? fit) * factor, fit);
  return next <= fit * 1.001 ? null : next;
}

/** 看全長時右邊留一點空，最後一段的邊緣才抓得到。 */
const FIT_MARGIN_PX = 24;

type View = Pick<TimelineStore, "pxPerSec" | "fitPxPerSec" | "viewWidth" | "viewStartMs" | "axis">;

export const pxPerSecOf = (s: Pick<TimelineStore, "pxPerSec" | "fitPxPerSec">) => s.pxPerSec ?? s.fitPxPerSec;

const fitOf = (axis: Axis, width: number) => Math.max(0.01, (Math.max(40, width - FIT_MARGIN_PX) * 1000) / Math.max(1, axis.durMs));

/** 捲動的範圍：看全長時不捲；放大時最後一段後面留一點空。 */
function clampStart(s: View, ms: number): number {
  const visible = (s.viewWidth / pxPerSecOf(s)) * 1000;
  return Math.max(0, Math.min(ms, s.axis.durMs - visible * (s.pxPerSec === null ? 1 : 0.9)));
}

const withStart = (s: View, patch: Partial<View>, ms: number): Partial<View> => ({ ...patch, viewStartMs: clampStart({ ...s, ...patch }, ms) });

/** 目前選到的範圍：時間選取，或連在一起的片段。跳著選的片段不是一個範圍，回 null。 */
export function activeRange(s: Pick<TimelineStore, "selection" | "clips" | "axis"> = useTimeline.getState()): TimeSelection | null {
  return s.selection ?? solidRange(s.axis, pickClips(s.axis, s.clips));
}

function readBool(key: string, fallback: boolean): boolean {
  try {
    const v = localStorage.getItem(key);
    return v == null ? fallback : v === "1";
  } catch {
    return fallback;
  }
}

function readViewMode(): TimelineViewMode {
  try {
    const v = localStorage.getItem("aicut:viewMode");
    return v === "spectrum" || v === "both" ? v : "wave";
  } catch {
    return "wave";
  }
}

function writeBool(key: string, v: boolean) {
  try {
    localStorage.setItem(key, v ? "1" : "0");
  } catch {
    /* ignore */
  }
}

/**
 * 目前縮放下的吸附設定。容差用像素換算：畫面上永遠是同樣的幾個像素寬。
 *
 * 播放線刻意不放進 snapTargets：它每秒變動 60 次，塞進去等於每一幀都要重算整份目標
 * （長檔可以有兩萬個字界）。改成算 context 時才附上去，成本是一個陣列 concat。
 */
function snapContextOf(s: Pick<TimelineStore, "snap" | "snapTargets" | "beatGrid" | "pxPerSec" | "fitPxPerSec">) {
  const playhead = usePlayback.getState().currentMs;
  return {
    enabled: s.snap.enabled,
    targets: Number.isFinite(playhead) && playhead > 0 ? [...s.snapTargets, { ms: playhead, kind: "playhead" as const }] : s.snapTargets,
    grid: s.snap.beats ? s.beatGrid : null,
    tolMs: toleranceMs(s.pxPerSec ?? s.fitPxPerSec),
  };
}

export const useTimeline = create<TimelineStore>((set, get) => ({
  pxPerSec: null,
  fitPxPerSec: 1,
  viewWidth: 800,
  axis: EMPTY_AXIS,
  clips: [],
  showLoudness: readBool("aicut:showLoudness", false),
  viewMode: readViewMode(),
  selection: null,
  // 循環播放已經從介面拿掉：以前開著的人不能被留在關不掉的狀態
  loopSelection: false,
  viewStartMs: 0,
  beatGrid: null,
  rawGrid: null,
  gridOverride: NO_OVERRIDE,
  taps: [],
  showBeats: readBool("aicut:showBeats", true),
  // 預設關著：滑鼠經過波形就出聲，沒預期到的人會被嚇到，要自己打開才算同意
  skim: readBool("aicut:skim", false),
  snap: {
    enabled: readBool("aicut:snapEnabled", true),
    beats: readBool("aicut:snapBeats", true),
    seams: readBool("aicut:snapSeams", true),
    sentences: readBool("aicut:snapSentences", true),
    words: readBool("aicut:snapWords", false),
  },
  snapSources: {},
  snapTargets: [{ ms: 0, kind: "bound" }],
  lastSnapHit: null,
  focusSeamMs: null,
  pendingIn: null,
  pendingOut: null,
  setBeatGrid: (g) => set({ rawGrid: g, gridOverride: NO_OVERRIDE, taps: [], beatGrid: g }),
  scaleGrid: (factor) =>
    set((s) => {
      const ov = { ...s.gridOverride, bpmScale: Math.max(0.25, Math.min(4, s.gridOverride.bpmScale * factor)) };
      return { gridOverride: ov, beatGrid: applyOverride(s.rawGrid, ov) };
    }),
  setDownbeatAt: (ms) =>
    set((s) => {
      const g = s.beatGrid;
      if (!g?.periodMs) return {};
      const barMs = g.periodMs * g.beatsPerBar;
      // 讓 ms 落在小節線上：位移量取 [−半小節, +半小節)
      let delta = (ms - g.offsetMs) % barMs;
      if (delta > barMs / 2) delta -= barMs;
      const ov = { ...s.gridOverride, offsetDeltaMs: s.gridOverride.offsetDeltaMs + delta };
      return { gridOverride: ov, beatGrid: applyOverride(s.rawGrid, ov) };
    }),
  tap: (nowMs) => {
    const taps = [...get().taps.filter((t) => nowMs - t < 4000), nowMs];
    const bpm = tapTempo(taps);
    if (bpm && get().rawGrid) {
      const raw = get().rawGrid!;
      const ov = { ...get().gridOverride, bpmScale: raw.periodMs / (60000 / bpm) };
      set({ taps, gridOverride: ov, beatGrid: applyOverride(raw, ov) });
    } else set({ taps });
    return bpm;
  },
  resetGrid: () => set((s) => ({ gridOverride: NO_OVERRIDE, taps: [], beatGrid: s.rawGrid })),
  toggleBeats: () =>
    set((s) => {
      writeBool("aicut:showBeats", !s.showBeats);
      return { showBeats: !s.showBeats };
    }),
  toggleSnap: () =>
    set((s) => {
      writeBool("aicut:snapEnabled", !s.snap.enabled);
      return { snap: { ...s.snap, enabled: !s.snap.enabled }, lastSnapHit: null };
    }),
  toggleSkim: () =>
    set((s) => {
      writeBool("aicut:skim", !s.skim);
      return { skim: !s.skim };
    }),
  setSnapKind: (kind, on) =>
    set((s) => {
      writeBool(`aicut:snap${kind[0].toUpperCase()}${kind.slice(1)}`, on);
      const snap = { ...s.snap, [kind]: on };
      return { snap, snapTargets: collectTargets(s.snapSources, snap), lastSnapHit: null };
    }),
  setSnapSources: (src) => set((s) => ({ snapSources: src, snapTargets: collectTargets(src, s.snap) })),
  snapMs: (ms) => {
    const s = get();
    const r = snapValue(ms, snapContextOf(s));
    set({ lastSnapHit: r.kind ? { ms: r.ms, kind: r.kind } : null });
    return r.ms;
  },
  clearSnapHit: () => set({ lastSnapHit: null }),
  setFocusSeam: (ms) => set({ focusSeamMs: ms }),
  markIn: (ms) => {
    const s = get();
    // 出點的來源：現有選取的右端 > 先前單獨標的出點
    const end = s.selection && s.selection.endMs > ms + MIN_RANGE_MS ? s.selection.endMs : s.pendingOut;
    if (end != null && end > ms + MIN_RANGE_MS) {
      set({ pendingIn: null, pendingOut: null });
      s.setSelection({ startMs: ms, endMs: end });
      return true;
    }
    set({ pendingIn: ms, pendingOut: null, selection: null, clips: [] });
    return false;
  },
  markOut: (ms) => {
    const s = get();
    const start = s.selection && s.selection.startMs < ms - MIN_RANGE_MS ? s.selection.startMs : s.pendingIn;
    if (start != null && start < ms - MIN_RANGE_MS) {
      set({ pendingIn: null, pendingOut: null });
      s.setSelection({ startMs: start, endMs: ms });
      return true;
    }
    set({ pendingOut: ms, pendingIn: null, selection: null, clips: [] });
    return false;
  },
  clearMark: (side) =>
    set((s) => ({
      selection: null,
      pendingIn: side === "in" ? null : (s.selection?.startMs ?? s.pendingIn),
      pendingOut: side === "out" ? null : (s.selection?.endMs ?? s.pendingOut),
    })),
  setViewWidth: (w) => set((s) => withStart(s, { viewWidth: w, fitPxPerSec: fitOf(s.axis, w) }, s.viewStartMs)),
  setAxis: (axis, refit) =>
    set((s) => {
      const fit = fitOf(axis, s.viewWidth);
      // 剪短了就維持原本的比例，右邊空出來；變長到放不下才縮小
      return { axis, ...withStart(s, { axis, fitPxPerSec: refit ? fit : Math.min(s.fitPxPerSec, fit) }, s.viewStartMs) };
    }),
  setPxPerSec: (px) => {
    const s = get();
    s.zoomBy((px ?? s.fitPxPerSec) / pxPerSecOf(s));
  },
  zoomBy: (factor, anchorX) =>
    set((s) => {
      const from = pxPerSecOf(s) / 1000;
      const pxPerSec = nextZoom(s.pxPerSec, s.fitPxPerSec, factor);
      const to = (pxPerSec ?? s.fitPxPerSec) / 1000;
      let x = anchorX;
      let at = s.viewStartMs + (x ?? 0) / from;
      if (x === undefined) {
        at = toOut(s.axis, usePlayback.getState().currentMs);
        x = (at - s.viewStartMs) * from;
        if (x < 0 || x > s.viewWidth) x = s.viewWidth / 2;
      }
      return withStart(s, { pxPerSec }, at - x / to);
    }),
  fit: () => set((s) => ({ pxPerSec: null, fitPxPerSec: fitOf(s.axis, s.viewWidth), viewStartMs: 0 })),
  zoomToSelection: () =>
    set((s) => {
      const r = activeRange(s);
      if (!r) return {};
      const from = toOut(s.axis, r.startMs);
      const len = Math.max(50, toOut(s.axis, r.endMs, "prev") - from);
      const pxPerSec = clampZoom((s.viewWidth * 800) / len, s.fitPxPerSec);
      return withStart(s, { pxPerSec }, from - len * 0.12);
    }),
  setViewStart: (ms) =>
    set((s) => {
      const viewStartMs = clampStart(s, ms);
      return Math.abs(s.viewStartMs - viewStartMs) < 0.01 ? s : { viewStartMs };
    }),
  toggleLoudness: () =>
    set((s) => {
      writeBool("aicut:showLoudness", !s.showLoudness);
      return { showLoudness: !s.showLoudness };
    }),
  setViewMode: (m) => {
    try {
      localStorage.setItem("aicut:viewMode", m);
    } catch {
      /* ignore */
    }
    set({ viewMode: m });
  },
  cycleViewMode: () => {
    const cur = get().viewMode;
    get().setViewMode(cur === "wave" ? "spectrum" : cur === "spectrum" ? "both" : "wave");
  },
  setClips: (clips) => set((s) => ({ clips, selection: clips.length ? null : s.selection })),
  setSelection: (sel) => {
    if (!sel) {
      set({ selection: null, pendingIn: null, pendingOut: null });
      return;
    }
    const st = get();
    // 選的是字：邊界就是字的頭尾。縮到看整集時吸附範圍有好幾個字寬，吸過去會選到別的字
    if (sel.words) {
      set({ clips: [], selection: { startMs: Math.round(sel.startMs), endMs: Math.round(sel.endMs), words: true } });
      return;
    }
    const ctx = snapContextOf(st);
    const startMs = Math.max(0, snapValue(Math.min(sel.startMs, sel.endMs), ctx).ms);
    const endMs = snapValue(Math.max(sel.startMs, sel.endMs), ctx).ms;
    set({ clips: [], selection: endMs - startMs < MIN_RANGE_MS ? null : { startMs: Math.round(startMs), endMs: Math.round(endMs) } });
  },
  toggleLoop: () =>
    set((s) => {
      writeBool("aicut:loopSelection", !s.loopSelection);
      return { loopSelection: !s.loopSelection };
    }),
}));
