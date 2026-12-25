// 最後更新：2026-12-26 03:20（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：時間軸改成片段：切開就是兩塊，可以點選、多選、拉邊緣
import { useEffect, useLayoutEffect, useMemo, useRef, type PointerEvent as ReactPointerEvent, type MouseEvent as ReactMouseEvent } from "react";
import type { CutRange } from "../analysis/cuts";
import type { AudioEffect } from "../analysis/effects";
import type { Edl } from "../analysis/edl/build";
import type { Overlay } from "../analysis/overlays";
import type { LocalAnalysis } from "../analysis/peaks";
import { SNAP_KIND_LABEL } from "../analysis/snap";
import type { Marker, Transcript } from "../analysis/types";
import { useT } from "../i18n";
import { jumpTo } from "../preview/playerRef";
import { setSkimSource, skimTo, stopSkim } from "../preview/skimPlayer";
import { usePlayback } from "../store/playback";
import { useProject } from "../store/project";
import { pxPerSecOf, useTimeline } from "../store/timeline";
import { useTheme } from "../theme";
import { clampEdge, clipAt, clipRanges, clipsBetween, edgeAt, gapBeside, pickClips, snapToClip, toOut, toSrc, withEdgeAt, type Axis, type Edge } from "./axis";
import { selectClipAt, trimEdge } from "./clipActions";
import { drawTimeline, sentenceAt, type Scene } from "./draw";
import MarkerOverlay from "./MarkerOverlay";
import OverlayLanes, { LANE_H } from "./OverlayLanes";
import PlayheadOverlay from "./PlayheadOverlay";
import TimelinePlaceholder from "./TimelinePlaceholder";
import TrackHeaders from "./TrackHeaders";
import { waveOf } from "./wave";

const RULER_H = 20;
const CAPTION_H = 26;
/** 按住移動超過這麼多才算拖曳，不然是點一下。 */
const DRAG_PX = 4;
/** 找位置時離片段邊緣這麼近就貼上去。 */
const SNAP_PX = 6;

/** 右鍵選單需要的位置資訊（選單內容由 Workspace 決定）。 */
export interface WaveMenuInfo {
  x: number;
  y: number;
  /** 游標所在的來源時間。 */
  ms: number;
  /** 第幾個片段；空的地方是 -1。 */
  clip: number;
  /** 貼著片段的哪一邊（接點的選單）。 */
  edge: Edge | null;
  effectId: string | null;
}

export interface TimelineProps {
  mediaId: string | null;
  analysis: LocalAnalysis | null;
  height: number;
  /** 專業模式：畫出字幕軌、配樂 / 音效軌與左邊的軌道名稱。 */
  tracks: boolean;
  transcript: Transcript | null;
  edl: Edl | null;
  axis: Axis;
  effects: AudioEffect[];
  onContextMenu: (info: WaveMenuInfo) => void;
  onRetry: () => void;
  onOpenSettings: (focus?: "asr" | "ffmpeg") => void;
  markers: Marker[];
  onMarkerMove: (id: string, ms: number) => void;
  onMarkerMenu: (marker: Marker, x: number, y: number) => void;
  overlays: Overlay[];
  mediaNameOf: (mediaId: string) => string;
  onOverlayChange: (id: string, patch: Partial<Overlay>, label: string) => void;
  onOverlayMenu: (o: Overlay, x: number, y: number) => void;
}

const seconds = (ms: number) => `${ms > 0 ? "+" : "−"}${(Math.abs(ms) / 1000).toFixed(2)}s`;

/**
 * 時間軸：每個保留段是一塊片段，剪掉的地方直接接起來。
 *
 * 點片段 = 選起來並把播放線移過去；⌘ 加選、⇧ 連選、按住拖曳框選；片段邊緣左右拉 = 修剪；
 * 時間尺按住拖曳 = 找位置。滾輪左右捲，⌘ 或 ⌥ 加滾輪、觸控板兩指開合以游標為中心縮放。
 */
export default function Timeline(props: TimelineProps) {
  const { analysis, height } = props;
  const t = useT();
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const themeId = useTheme((s) => s.themeId);
  const skim = useTimeline((s) => s.skim);
  const playing = usePlayback((s) => s.playing);
  const captionH = props.tracks ? CAPTION_H : 0;
  const lanesH = props.tracks ? LANE_H * 2 : 0;
  const waveH = Math.max(40, height - 16 - RULER_H - captionH - lanesH);
  const stageH = RULER_H + captionH + waveH + lanesH;

  const fades = useMemo(() => {
    const half = new Map((props.edl?.joins ?? []).map((j) => [j.afterKeepId, j.handleMs ?? 0]));
    return (props.edl?.keeps ?? []).map((k) => half.get(k.id) ?? 0);
  }, [props.edl]);

  /** 滑鼠正在做的事。每一格都在變，不經過 React。 */
  const live = useRef<{ edge: Edge | null; draft: Axis | null; tip: string; marquee: Scene["marquee"]; dragging: boolean }>({ edge: null, draft: null, tip: "", marquee: null, dragging: false });
  /** ⇧ 連選從哪一段開始算（來源時間）。 */
  const anchor = useRef<number | null>(null);

  const latest = useRef({ props, captionH, waveH, stageH, fades, t });
  latest.current = { props, captionH, waveH, stageH, fades, t };
  const axisNow = useRef(() => live.current.draft ?? latest.current.props.axis).current;

  const raf = useRef(0);
  const redraw = useRef(() => {
    raf.current ||= requestAnimationFrame(() => {
      raf.current = 0;
      const cv = canvasRef.current;
      const g = cv?.getContext("2d");
      const { props: p, ...size } = latest.current;
      if (!cv || !g || !p.analysis) return;
      const s = useTimeline.getState();
      const dpr = window.devicePixelRatio || 1;
      const [cw, ch] = [Math.round(s.viewWidth * dpr), Math.round(size.stageH * dpr)];
      if (cv.width !== cw || cv.height !== ch) {
        cv.width = cw;
        cv.height = ch;
      }
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, s.viewWidth, size.stageH);
      const axis = axisNow();
      const pxPerMs = pxPerSecOf(s) / 1000;
      drawTimeline(g, {
        w: s.viewWidth,
        rulerH: RULER_H,
        captionH: size.captionH,
        waveH: size.waveH,
        axis,
        pxPerMs,
        scroll: Math.round(s.viewStartMs * pxPerMs),
        wave: waveOf(p.analysis),
        transcript: p.transcript,
        effects: p.effects,
        fades: size.fades,
        picked: new Set(pickClips(axis, s.clips)),
        edge: live.current.edge,
        selection: s.selection,
        inMs: s.selection?.startMs ?? s.pendingIn,
        outMs: s.selection?.endMs ?? s.pendingOut,
        preview: usePlayback.getState().preview,
        marquee: live.current.marquee,
        tip: live.current.tip,
      });
    });
  }).current;

  // 量寬度要趕在第一次畫之前，不然會先閃一下錯的比例
  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => useTimeline.getState().setViewWidth(el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [analysis]);

  useEffect(redraw, [redraw, analysis, props.transcript, props.axis, props.effects, fades, captionH, waveH, themeId]);
  useEffect(() => {
    const offs = [
      useTimeline.subscribe(redraw),
      usePlayback.subscribe((s, p) => {
        if (s.preview !== p.preview) redraw();
      }),
    ];
    void document.fonts?.ready.then(redraw);
    return () => {
      offs.forEach((f) => f());
      cancelAnimationFrame(raf.current);
      raf.current = 0;
    };
  }, [redraw]);

  // 滾輪要能擋掉瀏覽器自己的縮放與上一頁，所以不能用 React 的（passive）
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const s = useTimeline.getState();
      if (e.ctrlKey || e.metaKey || e.altKey) {
        // 觸控板兩指開合也是 ctrlKey，一次只動一點點
        const step = Math.exp(-e.deltaY * (e.ctrlKey ? 0.012 : 0.003));
        s.zoomBy(Math.min(1.6, Math.max(0.625, step)), e.clientX - el.getBoundingClientRect().left);
      } else s.setViewStart(s.viewStartMs + ((Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) / pxPerSecOf(s)) * 1000);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [analysis]);

  useEffect(() => {
    const m = useProject.getState().media.find((x) => x.id === props.mediaId);
    setSkimSource(skim && !playing && m ? m.path : null);
    return stopSkim;
  }, [skim, playing, props.mediaId]);

  /** 滑鼠位置 → 畫布座標與剪完之後的時間。 */
  const at = (e: { clientX: number; clientY: number }) => {
    const box = canvasRef.current!.getBoundingClientRect();
    const s = useTimeline.getState();
    const pxPerMs = pxPerSecOf(s) / 1000;
    const x = e.clientX - box.left;
    return { x, y: e.clientY - box.top, pxPerMs, out: s.viewStartMs + x / pxPerMs };
  };
  const inWave = (y: number) => y >= RULER_H + captionH && y < RULER_H + captionH + waveH;

  /** 按住之後一路跟到放開；Esc 或系統中斷就當作沒拖過。 */
  const track = (e: ReactPointerEvent, onMove: (e: PointerEvent) => void, onEnd: (ok: boolean) => void) => {
    const id = e.pointerId;
    live.current.dragging = true;
    const move = (ev: PointerEvent) => {
      if (ev.pointerId === id) onMove(ev);
    };
    const finish = (ok: boolean) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", esc, true);
      live.current.dragging = false;
      onEnd(ok);
      redraw();
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId === id) finish(true);
    };
    const cancel = () => finish(false);
    const esc = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      ev.preventDefault();
      ev.stopPropagation();
      finish(false);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", esc, true);
  };

  const scrub = (e: ReactPointerEvent) => {
    const go = (ev: { clientX: number; clientY: number }) => {
      const p = at(ev);
      const s = useTimeline.getState();
      const out = Math.min(s.axis.durMs, Math.max(0, p.out));
      jumpTo(toSrc(s.axis, s.snap.enabled ? snapToClip(s.axis, out, SNAP_PX / p.pxPerMs) : out));
    };
    go(e);
    track(e, go, () => {});
  };

  const trim = (e: ReactPointerEvent, edge: Edge) => {
    const axis = props.axis;
    const from = axis.keeps[edge.clip][edge.side === "head" ? "srcStartMs" : "srcEndMs"];
    const picked = pickClips(axis, useTimeline.getState().clips).includes(edge.clip);
    const { x: x0, pxPerMs } = at(e);
    let to = from;
    live.current.edge = edge;
    track(
      e,
      (ev) => {
        const dx = at(ev).x - x0;
        // 還沒真的拖動之前不動，點一下邊緣不會剪到東西
        if (to === from && Math.abs(dx) < 2) return;
        const tl = useTimeline.getState();
        to = clampEdge(axis, edge, tl.snapMs(from + dx / pxPerMs));
        const hit = useTimeline.getState().lastSnapHit;
        const draft = withEdgeAt(axis, edge, to);
        const k = draft.keeps[edge.clip];
        live.current.draft = draft;
        live.current.tip = `${seconds(draft.durMs - axis.durMs)}　${((k.outEndMs - k.outStartMs) / 1000).toFixed(2)}s${hit && Math.abs(hit.ms - to) < 1 ? `　${latest.current.t(SNAP_KIND_LABEL[hit.kind])}` : ""}`;
        redraw();
      },
      (ok) => {
        live.current.draft = null;
        live.current.tip = "";
        live.current.edge = null;
        useTimeline.getState().clearSnapHit();
        if (!ok || !trimEdge(axis, edge, to) || !picked) return;
        // 選著的片段被拉長：選取也跟著變成新的範圍
        const k = axis.keeps[edge.clip];
        const s = useTimeline.getState();
        s.setClips([...s.clips, edge.side === "head" ? { startMs: Math.min(to, k.srcStartMs), endMs: k.srcEndMs } : { startMs: k.srcStartMs, endMs: Math.max(to, k.srcEndMs) }]);
      },
    );
  };

  /** 點片段 = 選取，按住拖曳 = 框選。 */
  const pick = (e: ReactPointerEvent) => {
    const s = useTimeline.getState();
    const axis = s.axis;
    const p0 = at(e);
    const add = e.metaKey || e.ctrlKey;
    const before = pickClips(axis, s.clips);
    const hit = inWave(p0.y) ? clipAt(axis, p0.out) : -1;
    const select = (idx: number[]) => s.setClips(clipRanges(axis, idx));

    if (e.shiftKey && hit >= 0) {
      const from = anchor.current === null ? -1 : clipAt(axis, toOut(axis, anchor.current));
      const [a, b] = from < 0 ? [hit, hit] : [Math.min(from, hit), Math.max(from, hit)];
      select(Array.from({ length: b - a + 1 }, (_, i) => a + i));
    } else if (hit >= 0) {
      const next = add ? (before.includes(hit) ? before.filter((i) => i !== hit) : [...before, hit]) : [hit];
      select(next);
      anchor.current = axis.keeps[hit].srcStartMs + 1;
    } else if (!add && !e.shiftKey) {
      s.setClips([]);
      if (s.selection) s.setSelection(null);
    }

    let boxed: CutRange[] | null = null;
    track(
      e,
      (ev) => {
        const p = at(ev);
        if (!live.current.marquee && Math.hypot(p.x - p0.x, p.y - p0.y) < DRAG_PX) return;
        const top = RULER_H + captionH;
        const clampY = (y: number) => Math.min(top + waveH + lanesH - 1, Math.max(top, y));
        live.current.marquee = { x0: p0.x, y0: clampY(p0.y), x1: p.x, y1: clampY(p.y) };
        const touches = Math.min(p0.y, p.y) < top + waveH;
        const [a, b] = touches ? clipsBetween(axis, Math.min(p0.out, p.out), Math.max(p0.out, p.out)) : [0, 0];
        const inside = Array.from({ length: b - a }, (_, i) => a + i);
        boxed = clipRanges(axis, add ? [...before, ...inside] : inside);
        useTimeline.getState().setClips(boxed);
        redraw();
      },
      () => {
        live.current.marquee = null;
        // 點一下：播放線也過去。加選、連選時不動，不然選到一半畫面會跑掉
        if (!boxed && !add && !e.shiftKey) jumpTo(toSrc(axis, Math.min(axis.durMs, p0.out)));
      },
    );
  };

  const onPointerDown = (e: ReactPointerEvent) => {
    if (e.button !== 0 || !props.axis.keeps.length) return;
    // 不搶走焦點，但輸入框要放掉（不然快捷鍵會打進框裡）
    e.preventDefault();
    (document.activeElement as HTMLElement | null)?.blur?.();
    const p = at(e);
    if (p.y < RULER_H + captionH) return scrub(e);
    const edge = inWave(p.y) && !e.shiftKey && !e.metaKey && !e.ctrlKey ? edgeAt(props.axis, p.out, p.pxPerMs) : null;
    if (edge) trim(e, edge);
    else pick(e);
  };

  const onPointerMove = (e: ReactPointerEvent) => {
    if (live.current.dragging) return;
    const p = at(e);
    const edge = inWave(p.y) ? edgeAt(props.axis, p.out, p.pxPerMs) : null;
    if (edge?.clip !== live.current.edge?.clip || edge?.side !== live.current.edge?.side) {
      live.current.edge = edge;
      canvasRef.current!.style.cursor = edge ? "ew-resize" : "";
      redraw();
    }
    // 滑過就聽得到。正在播的時候不做 —— 那會變成兩個聲音疊在一起
    if (skim && e.buttons === 0 && p.out <= props.axis.durMs) skimTo(toSrc(props.axis, p.out), props.axis.srcMs);
  };

  const onPointerLeave = () => {
    stopSkim();
    if (live.current.dragging || !live.current.edge) return;
    live.current.edge = null;
    redraw();
  };

  const onContextMenu = (e: ReactMouseEvent) => {
    e.preventDefault();
    const { axis } = props;
    const p = at(e);
    const clip = p.y >= RULER_H + captionH + waveH ? -1 : clipAt(axis, p.out);
    const ms = toSrc(axis, Math.min(axis.durMs, p.out));
    const near = inWave(p.y) ? edgeAt(axis, p.out, p.pxPerMs) : null;
    // 整條時間軸的頭尾沒剪過東西就不算接點，當作按在片段上
    const beyond = near && gapBeside(axis, near);
    const edge = near && beyond && (beyond.endMs > beyond.startMs || (near.side === "head" ? near.clip > 0 : near.clip < axis.keeps.length - 1)) ? near : null;
    const s = useTimeline.getState();
    if (clip >= 0 && !edge && !s.selection && !pickClips(axis, s.clips).includes(clip)) selectClipAt(ms);
    props.onContextMenu({ x: e.clientX, y: e.clientY, ms, clip, edge, effectId: clip < 0 ? null : (props.effects.find((f) => f.startMs <= ms && ms <= f.endMs)?.id ?? null) });
  };

  const onDoubleClick = (e: ReactMouseEvent) => {
    const p = at(e);
    if (p.y < RULER_H || p.y >= RULER_H + captionH || !props.transcript) return;
    const q = sentenceAt(props.transcript.sentences, toSrc(props.axis, p.out));
    if (q) useTimeline.getState().setSelection({ startMs: q.startMs, endMs: q.endMs, words: true });
  };

  if (!analysis) return <TimelinePlaceholder mediaId={props.mediaId} height={height} onRetry={props.onRetry} onOpenSettings={props.onOpenSettings} />;
  return (
    <div className="relative h-full overflow-hidden px-2 py-2" style={{ height }}>
      <div className="flex h-full w-full">
        {props.tracks && <TrackHeaders rulerH={RULER_H} captionH={captionH} waveH={waveH} />}
        <div ref={stageRef} className="relative h-full min-w-0 flex-1 touch-none select-none overflow-hidden">
          <canvas
            ref={canvasRef}
            className="absolute inset-x-0 top-0 w-full"
            style={{ height: stageH }}
            data-testid="timeline-canvas"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerLeave={onPointerLeave}
            onContextMenu={onContextMenu}
            onDoubleClick={onDoubleClick}
          />
          <MarkerOverlay markers={props.markers} onMove={props.onMarkerMove} onMenu={props.onMarkerMenu} />
          {props.tracks && (
            <OverlayLanes edl={props.edl} overlays={props.overlays} nameOf={props.mediaNameOf} onChange={props.onOverlayChange} onMenu={props.onOverlayMenu} hideLabels />
          )}
          <PlayheadOverlay axisNow={axisNow} height={stageH} dragging={() => live.current.dragging} />
        </div>
      </div>
    </div>
  );
}
