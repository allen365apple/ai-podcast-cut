// 最後更新：2026-12-26 00:50（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：選取工具下雙擊剪掉的空格也能放回來
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import WaveSurfer from "wavesurfer.js";
import RegionsPlugin, { type Region } from "wavesurfer.js/dist/plugins/regions.esm.js";
import HoverPlugin from "wavesurfer.js/dist/plugins/hover.esm.js";
import { effectLabel, isGainEffect, type AudioEffect } from "../analysis/effects";
import type { Edl } from "../analysis/edl/build";
import type { Overlay } from "../analysis/overlays";
import { wavesurferPeaks, type LocalAnalysis } from "../analysis/peaks";
import { isActiveState, type Candidate, type CandidateKind, type DecisionMap, type Marker, type Transcript } from "../analysis/types";
import { getPlayer, jumpTo } from "../preview/playerRef";
import { setSkimSource, skimTo, stopSkim } from "../preview/skimPlayer";
import { usePlayback } from "../store/playback";
import { useProject } from "../store/project";
import { cutsOf } from "./selectionActions";
import { selectSegmentAt } from "./trimActions";
import { useTimeline } from "../store/timeline";
import { useT } from "../i18n";
import { useTheme } from "../theme";
import { formatMs } from "../time";
import type { Speaker, SpeakerTurn } from "../analysis/speakers";
import BeatGridOverlay from "./BeatGridOverlay";
import PlayheadOverlay from "./PlayheadOverlay";
import MarkerOverlay from "./MarkerOverlay";
import SpeakerRibbon from "./SpeakerRibbon";
import SnapIndicator from "./SnapIndicator";
import OverlayLanes, { LANE_H } from "./OverlayLanes";
import SpectrogramLayer from "./SpectrogramLayer";
import TimelineHead from "./TimelineHead";
import TrackHeaders from "./TrackHeaders";
import TrimHandles from "./TrimHandles";
import type { SeamInfo } from "./trimActions";
import TimelinePlaceholder from "./TimelinePlaceholder";

/** 時間尺與字幕軌的高度（TimelineHead，在波形上方）。 */
const RULER_H = 20;
const CAPTION_H = 26;
const SEL_ID = "__sel";
const DENSE_PX_PER_SEC = 12;

function cssTriple(varName: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(varName).trim() || "248 248 242";
}
function cssRgb(varName: string, alpha = 1): string {
  return `rgb(${cssTriple(varName).split(/\s+/).join(" ")} / ${alpha})`;
}

const KIND_VAR: Record<CandidateKind, string> = {
  filler: "--c-kind-filler",
  stutter: "--c-kind-stutter",
  restart: "--c-kind-stutter",
  long_pause: "--c-kind-pause",
  noise: "--c-kind-noise",
  unclear: "--c-kind-unclear",
  rambling: "--c-kind-unclear",
  off_topic: "--c-kind-unclear",
  redo: "--c-kind-unclear",
  manual: "--c-kind-manual",
};

function regionColor(c: Candidate, decisions: DecisionMap, selected: boolean): string {
  const st = decisions[c.id]?.state ?? "pending";
  // 已經剪掉的：綠色片段上看起來就是一個缺口
  if (isActiveState(st) && !selected) return cssRgb("--c-well", 0.82);
  const alpha = selected ? 0.34 : isActiveState(st) ? 0.36 : st === "pending" ? 0.14 : 0.04;
  return cssRgb(KIND_VAR[c.kind], alpha);
}

/** 狀態樣式直接寫在 region 元素上（regions 在 shadow DOM，CSS 進不去）：active 邊線、pending 虛框、rejected 淡出、選取內陰影。 */
function styleRegion(r: Region, c: Candidate, decisions: DecisionMap, selected: boolean, interactive: boolean, dense: boolean, minMs = 0) {
  const el = r.element;
  if (!el) return;
  const st = decisions[c.id]?.state ?? "pending";
  const kind = cssRgb(KIND_VAR[c.kind], 0.9);
  el.style.borderLeft = "";
  el.style.borderRight = "";
  el.style.outline = "";
  el.style.outlineOffset = "";
  el.style.opacity = "";
  el.style.boxShadow = "";
  // 比一個像素還窄的色塊仍會佔掉整個像素，上千個疊起來波形就全黑了
  el.style.display = !selected && c.endMs - c.startMs < minMs ? "none" : "";
  // 縮到看整集時一個贅字不到 1px，框線卻至少 1px —— 上千個框會把波形整片蓋掉
  if (dense) el.style.opacity = st === "rejected" ? "0" : "";
  else if (isActiveState(st)) {
    el.style.borderLeft = `1px solid ${kind}`;
    el.style.borderRight = `1px solid ${kind}`;
  } else if (st === "pending") {
    el.style.outline = `1px dashed ${kind}`;
    el.style.outlineOffset = "-1px";
  } else el.style.opacity = "0.3";
  if (selected) el.style.boxShadow = `inset 0 0 0 2px ${cssRgb("--c-accent", 0.9)}`;
  el.style.pointerEvents = interactive ? "all" : "none";
  el.title = `${c.reason}\n${formatMs(c.startMs)} – ${formatMs(c.endMs)}`;
}

function styleSelection(r: Region) {
  const el = r.element;
  if (!el) return;
  el.style.backgroundColor = cssRgb("--c-accent", 0.18);
  el.style.outline = `1px solid ${cssRgb("--c-accent", 0.85)}`;
  el.style.outlineOffset = "-1px";
  el.style.zIndex = "4";
}

/** 右鍵選單需要的位置資訊（由 MainArea 決定選單內容）。 */
export interface WaveMenuInfo {
  x: number;
  y: number;
  /** 游標所在的來源時間。 */
  ms: number;
  candidateId: string | null;
  effectId: string | null;
}

function styleEffect(r: Region, e: AudioEffect) {
  const el = r.element;
  if (!el) return;
  const accent = cssTriple("--c-accent").split(/\s+/).join(" ");
  el.style.backgroundImage = "";
  el.style.backgroundColor = "transparent";
  el.style.outline = "";
  const rangeFx = !isGainEffect(e);
  el.style.borderTop = rangeFx ? `2px dashed ${cssRgb("--c-info", 0.8)}` : `2px solid ${cssRgb(e.kind === "gain" ? "--c-warning" : e.kind === "mute" ? "--c-fg" : "--c-accent", 0.8)}`;
  el.style.zIndex = "3";
  switch (e.kind) {
    case "invert":
      el.style.backgroundImage = `repeating-linear-gradient(45deg, ${cssRgb("--c-accent", 0.14)} 0 3px, transparent 3px 8px)`;
      break;
    case "mute":
      el.style.backgroundImage = `repeating-linear-gradient(135deg, ${cssRgb("--c-fg", 0.16)} 0 4px, transparent 4px 9px)`;
      break;
    case "gain":
      el.style.backgroundColor = cssRgb("--c-warning", (e.db ?? 0) >= 0 ? 0.16 : 0.1);
      break;
    case "fade_in":
      el.style.backgroundImage = `linear-gradient(90deg, rgb(${accent} / 0), rgb(${accent} / 0.35))`;
      break;
    case "fade_out":
      el.style.backgroundImage = `linear-gradient(90deg, rgb(${accent} / 0.35), rgb(${accent} / 0))`;
      break;
    default:
      // 範圍濾波：輸出時才套，即時播放聽不到 —— 用另一種花紋提醒
      el.style.backgroundImage = `repeating-linear-gradient(-45deg, ${cssRgb("--c-info", 0.12)} 0 6px, transparent 6px 12px)`;
      break;
  }
  const c = r.content;
  if (c) {
    c.style.fontSize = "10px";
    c.style.lineHeight = "1";
    c.style.padding = "2px 4px";
    c.style.color = cssRgb("--c-fg", 0.85);
    c.style.background = cssRgb("--c-elevated", 0.85);
    c.style.borderRadius = "3px";
    c.style.margin = "3px";
    c.style.whiteSpace = "nowrap";
  }
  el.title = `${effectLabel(e)} · ${formatMs(e.startMs)} – ${formatMs(e.endMs)}${rangeFx ? "\n輸出時套用 —— 即時播放聽不到" : ""}\n拖曳移動、拖邊緣調整範圍、右鍵移除`;
}

export interface TimelineProps {
  mediaId: string | null;
  effects: AudioEffect[];
  onEffectChange: (id: string, startMs: number, endMs: number) => void;
  onContextMenu: (info: WaveMenuInfo) => void;
  analysis: LocalAnalysis | null;
  durationMs: number;
  height: number;
  candidates: Candidate[];
  decisions: DecisionMap;
  selectedIds: string[];
  onSelect: (id: string) => void;
  /** 雙擊候選：剪 ↔ 不剪。 */
  onToggle: (id: string) => void;
  /** 拉候選邊界後。 */
  onRangeChange: (id: string, startMs: number, endMs: number) => void;
  onRetry: () => void;
  onOpenSettings: (focus?: "asr" | "ffmpeg") => void;
  /** 目前 EDL 的接縫（修剪把手 / 切點記號）。 */
  seams: SeamInfo[];
  /** 右鍵接縫。 */
  onSeamMenu: (seam: SeamInfo, x: number, y: number) => void;
  markers: Marker[];
  /** 講者段落與名單（沒有講者標籤時給空的）。 */
  speakerTurns: SpeakerTurn[];
  /** 專業模式：畫出字幕軌、配樂 / 音效軌與左邊的軌道名稱。 */
  tracks: boolean;
  transcript: Transcript | null;
  speakers: Speaker[];
  onMarkerMove: (id: string, ms: number) => void;
  onMarkerMenu: (marker: Marker, x: number, y: number) => void;
  edl: Edl | null;
  overlays: Overlay[];
  mediaNameOf: (mediaId: string) => string;
  onOverlayChange: (id: string, patch: Partial<Overlay>, label: string) => void;
  onOverlayMenu: (o: Overlay, x: number, y: number) => void;
}

/**
 * 波形時間軸：wavesurfer 7 + 預算好的 peaks（不在 WebView 解碼）+ 共用 <audio>。
 * 首繪整段適配；時間尺 / 游標時間；Ctrl+滾輪以游標為錨縮放、放大後滾輪水平捲動；
 * 候選以 Regions 上色（類型色 × 狀態）可拉邊界；「選取」工具拖出時間選取（store.selection）供剪掉 / 只保留 / 播放。
 */
export default function Timeline(props: TimelineProps) {
  const { analysis, durationMs, height, candidates, decisions, selectedIds } = props;
  const boxRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const addingRef = useRef(false);
  const addRegion = (regions: RegionsPlugin, o: Parameters<RegionsPlugin["addRegion"]>[0]): Region => {
    addingRef.current = true;
    try {
      return regions.addRegion(o);
    } finally {
      addingRef.current = false;
    }
  };
  const wsRef = useRef<WaveSurfer | null>(null);
  const regionsRef = useRef<RegionsPlugin | null>(null);
  const regionMap = useRef(new Map<string, Region>());
  const selRegionRef = useRef<Region | null>(null);
  const effectMap = useRef(new Map<string, Region>());
  const disableDragRef = useRef<(() => void) | null>(null);
  // 交給拍線疊層用（state 而非 ref：實例換掉要重新訂閱事件）
  const [wsInstance, setWsInstance] = useState<WaveSurfer | null>(null);
  const cb = useRef(props);
  cb.current = props;
  const t = useT();
  const themeId = useTheme((s) => s.themeId);
  const followMode = usePlayback((s) => s.followMode);
  const tool = useTimeline((s) => s.tool);
  const skim = useTimeline((s) => s.skim);
  const dense = useTimeline((s) => (s.pxPerSec ?? s.fitPxPerSec) < DENSE_PX_PER_SEC);
  // 取整到 2 的次方：縮放時不用每一格都重畫上千個色塊
  const minMs = useTimeline((s) => {
    const px = s.pxPerSec ?? s.fitPxPerSec;
    return px < DENSE_PX_PER_SEC ? 750 / 2 ** Math.round(Math.log2(Math.max(0.01, px))) : 0;
  });
  const playing = usePlayback((s) => s.playing);
  const selection = useTimeline((s) => s.selection);
  const viewMode = useTimeline((s) => s.viewMode);
  const captionH = props.tracks ? CAPTION_H : 0;
  const lanesH = props.tracks ? LANE_H * 2 : 0;
  const headH = RULER_H + captionH;
  const waveH = Math.max(40, height - 16 - headH - lanesH);
  const waveHRef = useRef(waveH);
  waveHRef.current = waveH;

  // 建立 wavesurfer（analysis / 時長 / 主題變更時重建；重建時沿用縮放與播放位置）
  // useLayoutEffect：卸載時要在 React 移除 DOM 之前 destroy，否則 wavesurfer 的 removeChild 會丟例外
  useLayoutEffect(() => {
    const box = boxRef.current;
    const media = getPlayer();
    const stage = stageRef.current;
    if (!box || !stage || !analysis || !media) return;
    const durSec = Math.max(0.001, durationMs / 1000);
    const fitOf = () => Math.max(0.05, box.clientWidth / durSec);
    const tl = useTimeline.getState();
    tl.setFit(fitOf(), box.clientWidth);

    const regions = RegionsPlugin.create();
    const hover = HoverPlugin.create({
      lineColor: cssRgb("--c-accent", 0.7),
      lineWidth: 1,
      labelColor: cssRgb("--c-fg", 0.95),
      labelBackground: cssRgb("--c-elevated", 0.95),
      labelSize: 11,
      formatTimeCallback: (s) => formatMs(s * 1000),
    });
    const ws = WaveSurfer.create({
      container: box,
      media,
      peaks: wavesurferPeaks(analysis),
      duration: durSec,
      height: waveHRef.current,
      waveColor: cssRgb("--c-clip-wave", 0.95),
      progressColor: cssRgb("--c-clip-wave", 0.95),
      cursorColor: "transparent",
      // 內建 cursor 停用：它畫在 .wrapper 裡會被 region 色塊蓋住，而且位置取自 media.duration
      // （我們餵給 wavesurfer 的是 ffprobe 時長），兩者不一致時會出現兩條線。改由 PlayheadOverlay 畫。
      cursorWidth: 0,
      barWidth: 2,
      barGap: 1,
      barRadius: 1,
      minPxPerSec: tl.pxPerSec ?? fitOf(),
      fillParent: true,
      // page 模式的翻頁由 PlayheadOverlay 負責（wavesurfer 只有 autoCenter 一種跟隨）
      autoScroll: usePlayback.getState().followMode === "center",
      autoCenter: usePlayback.getState().followMode === "center",
      dragToSeek: tl.tool === "seek",
      hideScrollbar: false,
      normalize: false,
      plugins: [regions, hover],
    });
    wsRef.current = ws;
    setWsInstance(ws);
    regionsRef.current = regions;
    regionMap.current = new Map();
    effectMap.current = new Map();
    selRegionRef.current = null;

    regions.on("region-created", (r) => {
      // 自己加的（候選 / 效果 / 選取）不是使用者拖出來的：addRegion 會在回傳之前就同步發這個事件
      if (addingRef.current || regionMap.current.has(r.id) || r.id.startsWith("fx:") || r === selRegionRef.current) return;
      // 拖曳選取（enableDragSelection）或本元件 addRegion 產生的選取 region
      const prev = selRegionRef.current;
      if (prev && prev !== r) prev.remove();
      selRegionRef.current = r;
      styleSelection(r);
      useTimeline.getState().setSelection({ startMs: r.start * 1000, endMs: r.end * 1000 });
      const sel = useTimeline.getState().selection;
      if (!sel) {
        selRegionRef.current = null;
        r.remove();
      } else if (!usePlayback.getState().playing) {
        // 剛用滑鼠拖出一段：播放線跟到開頭，按空白鍵就從這一段開始聽
        jumpTo(sel.startMs);
      }
    });
    regions.on("region-updated", (r) => {
      if (r.id.startsWith("fx:")) {
        cb.current.onEffectChange(r.id.slice(3), r.start * 1000, r.end * 1000);
        return;
      }
      if (r === selRegionRef.current) {
        useTimeline.getState().setSelection({ startMs: r.start * 1000, endMs: r.end * 1000 });
        return;
      }
      if (regionMap.current.get(r.id) === r) cb.current.onRangeChange(r.id, r.start * 1000, r.end * 1000);
    });
    regions.on("region-clicked", (r, e) => {
      e.stopPropagation();
      if (regionMap.current.has(r.id)) cb.current.onSelect(r.id);
      // 點在色塊上也是「點哪裡到哪裡」，不跳回色塊開頭
      const box = ws.getWrapper().getBoundingClientRect();
      if (box.width > 0) jumpTo(((e.clientX - box.left) / box.width) * durSec * 1000);
    });
    ws.on("click", (relX) => jumpTo(relX * durSec * 1000));
    regions.on("region-double-clicked", (r, e) => {
      e.stopPropagation();
      if (regionMap.current.has(r.id)) cb.current.onToggle(r.id);
    });

    // 雙擊：剪掉的空格放回來，其他地方選取兩刀之間那一段。
    // 選取工具下色塊不接滑鼠（不然拖不出範圍），上面的 region 事件收不到，所以這裡自己找
    ws.on("dblclick", (relX) => {
      const ms = relX * durSec * 1000;
      const id = useProject.getState().activeMediaId;
      const cut = id ? cutsOf(id).find((c) => c.startMs <= ms && ms < c.endMs) : undefined;
      if (cut) cb.current.onToggle(cut.id);
      else selectSegmentAt(ms);
    });

    // store → wavesurfer：縮放（同步套用，wheel 錨定才算得準）與捲動請求
    const safeZoom = (px: number) => {
      if (ws.getDecodedData()) ws.zoom(px);
    };
    const unsub = useTimeline.subscribe((s, prev) => {
      if (s.pxPerSec !== prev.pxPerSec || s.fitPxPerSec !== prev.fitPxPerSec) safeZoom(s.pxPerSec ?? s.fitPxPerSec);
      if (s.scrollReq && s.scrollReq !== prev.scrollReq) ws.setScrollTime(s.scrollReq.ms / 1000);
    });
    // 捲動位置是 wavesurfer 自己管的；總覽條要畫「你在看哪一段」就得把它回填到 store
    ws.on("scroll", (visibleStartTime) => useTimeline.getState().setViewStart(visibleStartTime * 1000));
    ws.once("ready", () => {
      const s = useTimeline.getState();
      safeZoom(s.pxPerSec ?? s.fitPxPerSec);
      if (s.pxPerSec !== null) ws.setScrollTime(usePlayback.getState().currentMs / 1000);
    });

    const onWheel = (e: WheelEvent) => {
      const s = useTimeline.getState();
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const x = e.clientX - box.getBoundingClientRect().left;
        const cur = s.pxPerSec ?? s.fitPxPerSec;
        const tAt = (ws.getScroll() + x) / cur;
        s.zoomBy(e.deltaY < 0 ? 1.25 : 0.8);
        const n = useTimeline.getState();
        if (n.pxPerSec !== null) ws.setScroll(tAt * n.pxPerSec - x);
        return;
      }
      if (s.pxPerSec !== null) {
        e.preventDefault();
        ws.setScroll(ws.getScroll() + (e.deltaX || e.deltaY));
      }
    };
    stage.addEventListener("wheel", onWheel, { passive: false });
    const ro = new ResizeObserver(() => useTimeline.getState().setFit(fitOf(), box.clientWidth));
    ro.observe(box);

    return () => {
      ro.disconnect();
      unsub();
      stage.removeEventListener("wheel", onWheel);
      disableDragRef.current?.();
      disableDragRef.current = null;
      try {
        ws.destroy();
      } catch {
        /* 容器已被移除時 wavesurfer 會丟 removeChild 例外，忽略 */
      }
      wsRef.current = null;
      setWsInstance(null);
      regionsRef.current = null;
      regionMap.current = new Map();
      effectMap.current = new Map();
      selRegionRef.current = null;
    };
    // height / candidates / tool / selection 由下面的 effect 動態調整
     
  }, [analysis, durationMs, themeId]);

  useEffect(() => {
    wsRef.current?.setOptions({ height: waveH });
  }, [waveH]);

  useEffect(() => {
    const center = followMode === "center";
    wsRef.current?.setOptions({ autoScroll: center, autoCenter: center });
  }, [followMode]);

  // 工具：定位（拖曳 seek）↔ 選取（拖曳選一段；候選 region 暫時不吃滑鼠，才能從任何地方開始拖）
  useEffect(() => {
    const ws = wsRef.current;
    const regions = regionsRef.current;
    const box = boxRef.current;
    if (!ws || !regions || !box) return;
    ws.setOptions({ dragToSeek: tool === "seek" });
    disableDragRef.current?.();
    disableDragRef.current = null;
    if (tool === "select") {
      disableDragRef.current = regions.enableDragSelection({ color: cssRgb("--c-accent", 0.18), drag: true, resize: true }, 3);
    }
    box.style.cursor = tool === "select" ? "text" : "";
    for (const [id, r] of regionMap.current) {
      const c = candidates.find((x) => x.id === id);
      if (c) styleRegion(r, c, decisions, selectedIds.includes(id), tool === "seek", dense, minMs);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tool, analysis, themeId]);

  // 候選 → regions（依 id 差分：新增 / 更新顏色與樣式 / 移除）
  useEffect(() => {
    const regions = regionsRef.current;
    if (!regions || !analysis) return;
    const map = regionMap.current;
    const seen = new Set<string>();
    for (const c of candidates) {
      seen.add(c.id);
      const selected = selectedIds.includes(c.id);
      const color = regionColor(c, decisions, selected);
      let r = map.get(c.id);
      if (r) {
        r.setOptions({ color });
        if (Math.abs(r.start * 1000 - c.startMs) > 1 || Math.abs(r.end * 1000 - c.endMs) > 1) r.setOptions({ start: c.startMs / 1000, end: c.endMs / 1000 });
      } else {
        r = addRegion(regions, { id: c.id, start: c.startMs / 1000, end: c.endMs / 1000, color, drag: false, resize: true });
        map.set(c.id, r);
      }
      styleRegion(r, c, decisions, selected, useTimeline.getState().tool === "seek", dense, minMs);
    }
    for (const [id, r] of map) {
      if (!seen.has(id)) {
        r.remove();
        map.delete(id);
      }
    }
  }, [analysis, candidates, decisions, selectedIds, themeId, dense, minMs]);

  // 效果 → regions（可拖曳 / 拉邊界，帶標籤）
  useEffect(() => {
    const regions = regionsRef.current;
    if (!regions || !analysis) return;
    const map = effectMap.current;
    const seen = new Set<string>();
    for (const e of props.effects) {
      const rid = `fx:${e.id}`;
      seen.add(rid);
      let r = map.get(rid);
      if (r) {
        if (Math.abs(r.start * 1000 - e.startMs) > 1 || Math.abs(r.end * 1000 - e.endMs) > 1) r.setOptions({ start: e.startMs / 1000, end: e.endMs / 1000 });
        r.setOptions({ content: effectLabel(e) });
      } else {
        r = addRegion(regions, { id: rid, start: e.startMs / 1000, end: e.endMs / 1000, color: "transparent", drag: true, resize: true, content: effectLabel(e) });
        map.set(rid, r);
      }
      styleEffect(r, e);
    }
    for (const [id, r] of map) {
      if (!seen.has(id)) {
        r.remove();
        map.delete(id);
      }
    }
  }, [analysis, props.effects, themeId]);

  useEffect(() => {
    const m = useProject.getState().media.find((x) => x.id === props.mediaId);
    setSkimSource(skim && !playing && m ? m.path : null);
    return stopSkim;
  }, [skim, playing, props.mediaId]);

  // 游標的 x → 來源時間（skim 與右鍵選單共用同一條換算）
  const msAtClientX = (clientX: number): number | null => {
    const ws = wsRef.current;
    const box = boxRef.current;
    if (!ws || !box) return null;
    const s = useTimeline.getState();
    const px = s.pxPerSec ?? s.fitPxPerSec;
    const x = clientX - box.getBoundingClientRect().left;
    return Math.max(0, Math.min(durationMs, ((ws.getScroll() + x) / px) * 1000));
  };

  // 時間尺：按下就到那裡，按住拖就是找位置（任何工具下都一樣）
  const scrubFrom = (clientX: number) => {
    const go = (x: number) => {
      const ms = msAtClientX(x);
      if (ms !== null) jumpTo(ms);
    };
    const move = (e: PointerEvent) => go(e.clientX);
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    go(clientX);
  };

  // 滑過就聽得到。正在播的時候不做 —— 那會變成兩個聲音疊在一起
  const onPointerMove = (ev: React.PointerEvent<HTMLDivElement>) => {
    if (!skim || ev.buttons !== 0) return;
    const ms = msAtClientX(ev.clientX);
    if (ms !== null) skimTo(ms, durationMs);
  };

  const onContextMenu = (ev: React.MouseEvent<HTMLDivElement>) => {
    const ws = wsRef.current;
    const box = boxRef.current;
    if (!ws || !box) return;
    ev.preventDefault();
    const s = useTimeline.getState();
    const px = s.pxPerSec ?? s.fitPxPerSec;
    const x = ev.clientX - box.getBoundingClientRect().left;
    const ms = Math.max(0, Math.min(durationMs, ((ws.getScroll() + x) / px) * 1000));
    let candidateId: string | null = null;
    let best = Number.POSITIVE_INFINITY;
    for (const c of candidates) {
      if (c.startMs <= ms && ms <= c.endMs && c.endMs - c.startMs < best) {
        best = c.endMs - c.startMs;
        candidateId = c.id;
      }
    }
    const fx = props.effects.find((e) => e.startMs <= ms && ms <= e.endMs);
    cb.current.onContextMenu({ x: ev.clientX, y: ev.clientY, ms, candidateId, effectId: fx?.id ?? null });
  };

  // 時間選取（store）→ 選取 region
  useEffect(() => {
    const regions = regionsRef.current;
    if (!regions || !analysis) return;
    const cur = selRegionRef.current;
    if (!selection) {
      if (cur) {
        selRegionRef.current = null;
        cur.remove();
      }
      return;
    }
    const s = selection.startMs / 1000;
    const e = selection.endMs / 1000;
    if (cur) {
      if (Math.abs(cur.start - s) > 0.0005 || Math.abs(cur.end - e) > 0.0005) cur.setOptions({ start: s, end: e });
      return;
    }
    const r = addRegion(regions, { id: SEL_ID, start: s, end: e, color: cssRgb("--c-accent", 0.18), drag: true, resize: true });
    selRegionRef.current = r;
    styleSelection(r);
  }, [selection, analysis]);

  const hint = !props.tracks && tool === "select" && !selection && candidates.length === 0;

  if (!analysis) {
    return <TimelinePlaceholder mediaId={props.mediaId} height={height} onRetry={props.onRetry} onOpenSettings={props.onOpenSettings} />;
  }
  return (
    <div className="relative h-full px-2 py-2 overflow-hidden" style={{ height }}>
      <div className="flex w-full h-full">
      {props.tracks && <TrackHeaders rulerH={RULER_H} captionH={captionH} waveH={waveH} />}
      <div ref={stageRef} className="relative flex-1 min-w-0 h-full overflow-hidden">
        <TimelineHead ws={wsInstance} rulerH={RULER_H} captionH={captionH} transcript={props.transcript} onSeekStart={scrubFrom} msAt={msAtClientX} />
        <div className="absolute inset-x-0" style={{ top: headH, height: waveH, background: "rgb(var(--c-clip))" }} />
        {/* 頻譜圖在波形底下（DOM 排前面）；spectrum 模式時波形用 CSS ::part 壓淡 */}
        <SpectrogramLayer ws={wsInstance} mediaId={props.mediaId} top={headH} height={waveH} />
        <div ref={boxRef} className={`absolute inset-x-0 tl-view-${viewMode}`} style={{ top: headH, height: waveH }} onContextMenu={onContextMenu} onPointerMove={onPointerMove} onPointerLeave={stopSkim} />
        <BeatGridOverlay ws={wsInstance} height={waveH + headH} />
        <TrimHandles ws={wsInstance} height={waveH + headH} seams={props.seams} onOpenMenu={props.onSeamMenu} />
        <MarkerOverlay ws={wsInstance} markers={props.markers} onMove={props.onMarkerMove} onMenu={props.onMarkerMenu} />
        <SpeakerRibbon ws={wsInstance} turns={props.speakerTurns} speakers={props.speakers} top={headH + waveH - 4} />
        <SnapIndicator ws={wsInstance} height={waveH + headH} />
        <OverlayLanes
          ws={wsInstance}
          edl={props.edl}
          overlays={props.overlays}
          nameOf={props.mediaNameOf}
          onChange={props.onOverlayChange}
          onMenu={props.onOverlayMenu}
          hideLabels={props.tracks}
        />
        <PlayheadOverlay ws={wsInstance} height={waveH + headH + lanesH} />
      </div>
      </div>
      {hint && (
        <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center">
          <span className="text-[11px] text-fg/45 bg-well/85 px-2 py-1 rounded">{t("拖曳選一段")}</span>
        </div>
      )}
    </div>
  );
}

/** 建立當下的可用高度（外層 py-2 = 16px 已扣在 box 上）。 */
