// 最後更新：2026-12-26 03:20（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：時間改成剪完之後的時間
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { editedBars, editedLine, scrollTargetMs, viewportOf, xFromMs } from "../analysis/overview";
import { addLines, gainLine, loudnessFraction, loudnessLine, loudnormOffset, quietShare, shiftLine } from "../analysis/loudnessLine";
import { integratedFromBlocks } from "../analysis/loudness/gating";
import { DEFAULT_GAIN_OPTIONS, measureUnits, planGains } from "../analysis/loudness/plan";
import { splitUnits } from "../analysis/loudness/units";
import { useT } from "../i18n";
import { edlFor } from "../pipeline/rules";
import { useDecisions } from "../store/decisions";
import { usePlayback } from "../store/playback";
import { useProject } from "../store/project";
import { pxPerSecOf, useTimeline } from "../store/timeline";
import { useTranscript } from "../store/transcript";
import { toOut } from "./axis";

/**
 * 時間軸放大時下面那條縮圖：剪完之後整集的樣子，框起來的是現在看到的範圍。
 * 點一下或拖曳就捲過去。看全長時跟時間軸是同一張圖，所以不顯示。
 */

// 主題是 CSS 變數，畫的當下才讀
function cssTriple(varName: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(varName).trim() || "248 248 242";
}
function cssRgb(varName: string, alpha = 1): string {
  return `rgb(${cssTriple(varName).split(/\s+/).join(" ")} / ${alpha})`;
}

const HEIGHT = 34;

export default function OverviewStrip({ mediaId }: { mediaId: string | null }) {
  const t = useT();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const roRef = useRef<ResizeObserver | null>(null);
  const [w, setW] = useState(0);
  const [dragging, setDragging] = useState(false);
  const playheadRef = useRef<HTMLSpanElement>(null);
  const axis = useTimeline((s) => s.axis);
  const durationMs = axis.durMs;
  const pxPerSec = useTimeline(pxPerSecOf);
  const viewWidth = useTimeline((s) => s.viewWidth);
  const viewStartMs = useTimeline((s) => s.viewStartMs);
  const setViewStart = useTimeline((s) => s.setViewStart);
  const showLoudness = useTimeline((s) => s.showLoudness);
  const targetLufs = useProject((s) => s.targetLufs);
  const leveling = useProject((s) => s.leveling);
  const local = useTranscript((s) => (mediaId ? s.local[mediaId] : undefined));
  const markers = useDecisions((s) => (mediaId ? s.markers[mediaId] : undefined));
  // callback ref 而不是 useEffect([])：這條在整段適配時整個不渲染，
  // 用 effect 的話第一次跑時 ref 還是 null，之後元素出現也不會再跑一次 ——
  // 寬度就永遠是 0，畫布不會被調整、點擊換算還會除到 0。
  const attach = useCallback((el: HTMLDivElement | null) => {
    roRef.current?.disconnect();
    roRef.current = null;
    wrapRef.current = el;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    roRef.current = ro;
    setW(el.clientWidth);
  }, []);

  useEffect(() => () => roRef.current?.disconnect(), []);

  const bars = useMemo(() => (local && w > 0 ? editedBars(local.rmsU8, axis, w) : null), [local, axis, w]);
  // 整集的響度形狀。資料本來就在 analysis.bin（每 100 ms 一個視窗），這裡只是壓到帶寬。
  const srcLoud = useMemo(() => (showLoudness && local && w > 0 ? loudnessLine(local.win, local.nWin, w) : null), [showLoudness, local, w]);
  const loud = useMemo(() => srcLoud && editedLine(srcLoud, axis, w), [srcLoud, axis, w]);
  const quiet = useMemo(() => (loud ? quietShare(loud, targetLufs) : 0), [loud, targetLufs]);
  // 「93% 偏小聲」講完，下一個問題一定是「那我該怎麼辦」。逐段平衡就是答案，
  // 但它要輸出之後才聽得到 —— 所以把它的結果畫在同一張圖上。
  // 用的是輸出時真的會套的那一組增益（planGains），不是另外估一次。
  const after = useMemo(() => {
    if (!srcLoud || !leveling || !local || !mediaId || w <= 0) return null;
    const edl = edlFor(mediaId);
    if (!edl?.keeps.length) return null;
    const tr = useTranscript.getState().byMedia[mediaId];
    const units = splitUnits(edl.keeps, tr?.vad ?? []);
    if (!units.length) return null;
    const gains = planGains(measureUnits(units, local), { ...DEFAULT_GAIN_OPTIONS, targetLufs });
    const leveled = addLines(srcLoud, gainLine(units, gains.map((g) => g.gainDb), axis.srcMs, w));

    // 還沒完：輸出還會經過 loudnorm 兩趟，把**整段**的 integrated 推到目標。
    // 不算進去的話圖只講半個真相 —— 實測平衡後中位 −17.1，成品卻是 −16.0，
    // 圖說「還有 13% 偏小聲」而成品其實沒有那個問題。假警報會讓人不再相信這張圖。
    //
    // 這裡照 loudnorm 的定義算：只取**保留段**內、逐段增益套完的 momentary，
    // 走同一支閘門（`integratedFromBlocks`）。
    const blocks: number[] = [];
    for (const u of units) {
      const g = gains.find((x) => x.unitId === u.id)?.gainDb ?? 0;
      const from = Math.max(0, Math.floor(u.startMs / local.hopMs));
      const to = Math.min(local.nWin - 1, Math.floor((u.endMs - 1) / local.hopMs));
      for (let i = from; i <= to; i++) {
        const m = local.win[i * 3];
        if (Number.isFinite(m)) blocks.push(m + g);
      }
    }
    return editedLine(shiftLine(leveled, loudnormOffset(integratedFromBlocks(blocks), targetLufs)), axis, w);
  }, [srcLoud, leveling, local, mediaId, w, axis, targetLufs]);

  const vp = useMemo(
    () => viewportOf({ viewStartMs, viewWidthPx: viewWidth, pxPerSec, durationMs, stripWidth: w }),
    [viewStartMs, viewWidth, pxPerSec, durationMs, w],
  );

  // 播放線自己移，不必每一格重畫整條
  useEffect(() => {
    const move = () => {
      if (playheadRef.current) playheadRef.current.style.transform = `translateX(${xFromMs(toOut(axis, usePlayback.getState().currentMs), w, axis.durMs)}px)`;
    };
    move();
    return usePlayback.subscribe((s, p) => {
      if (s.currentMs !== p.currentMs) move();
    });
  }, [axis, w, vp.full]);

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv || w <= 0) return;
    const dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(HEIGHT * dpr);
    const g = cv.getContext("2d");
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, HEIGHT);

    // 波形
    if (bars) {
      g.fillStyle = cssRgb("--c-fg", 0.4);
      const mid = HEIGHT / 2;
      for (let i = 0; i < bars.length; i++) {
        const h = Math.max(1, (bars[i] / 255) * (HEIGHT - 6));
        g.fillRect(i, mid - h / 2, 1, h);
      }
    }

    // 片段之間的接點。密到連成一片就不畫了
    if (axis.keeps.length * 4 < w) {
      g.fillStyle = cssRgb("--c-inset", 1);
      for (const k of axis.keeps.slice(1)) g.fillRect(Math.round(xFromMs(k.outStartMs, w, durationMs)), 0, 1, HEIGHT);
    }

    // 響度形狀：目標線 + 逐像素的 short-term LUFS。
    // 即時響度表回答「這一刻多大聲」，這條回答「哪幾段要處理」—— 那是剪 podcast 真正在問的。
    if (loud) {
      const yOf = (v: number) => HEIGHT - loudnessFraction(v, targetLufs) * HEIGHT;
      // 目標線
      g.strokeStyle = cssRgb("--c-success", 0.55);
      g.setLineDash([3, 3]);
      g.lineWidth = 1;
      g.beginPath();
      const ty = Math.round(yOf(targetLufs)) + 0.5;
      g.moveTo(0, ty);
      g.lineTo(w, ty);
      g.stroke();
      g.setLineDash([]);
      // 平衡後的樣子（先畫，才不會蓋住現況那條）
      if (after) {
        g.fillStyle = cssRgb("--c-accent", 0.5);
        for (let x = 0; x < after.length; x++) {
          const v = after[x];
          if (Number.isFinite(v)) g.fillRect(x, Math.max(0, yOf(v) - 0.5), 1, 1);
        }
      }
      // 現況。低於目標 3 LU 以上的那幾格換色 —— 那正是「這一段偏小聲」。
      for (let x = 0; x < loud.length; x++) {
        const v = loud[x];
        if (!Number.isFinite(v)) continue;
        g.fillStyle = v < targetLufs - 3 ? cssRgb("--c-warning", 0.85) : cssRgb("--c-success", 0.8);
        g.fillRect(x, Math.max(0, yOf(v) - 1), 1, 2);
      }
    }

    // 標記（章節畫高一點，其他矮一格）
    for (const m of markers ?? []) {
      g.fillStyle = m.kind === "chapter" ? cssRgb("--c-accent", 0.9) : cssRgb("--c-warning", 0.8);
      g.fillRect(xFromMs(toOut(axis, m.ms), w, durationMs), m.kind === "chapter" ? 0 : HEIGHT - 6, 1.5, m.kind === "chapter" ? HEIGHT : 6);
    }
  }, [bars, axis, markers, w, durationMs, loud, after, targetLufs, vp.full]);

  // 整段適配時這條跟上面的波形是同一張圖，留著只是佔高度
  if (!mediaId || !durationMs || vp.full) return null;

  const jump = (clientX: number) => {
    const el = wrapRef.current;
    if (!el) return;
    const x = clientX - el.getBoundingClientRect().left;
    setViewStart(scrollTargetMs({ x, stripWidth: w, durationMs, viewWidthPx: viewWidth, pxPerSec }));
  };

  return (
    <div
      ref={attach}
      className="relative w-full cursor-pointer select-none border-t border-fg/8 bg-inset/40"
      style={{ height: HEIGHT }}
      title={[
        t("總覽"),
        loud && quiet > 0.05
          ? after
            ? t("{p}% 偏小聲 → 平衡後 {q}%", { p: Math.round(quiet * 100), q: Math.round(quietShare(after, targetLufs) * 100) })
            : t("{p}% 偏小聲", { p: Math.round(quiet * 100) })
          : "",
      ]
        .filter(Boolean)
        .join("\n")}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        setDragging(true);
        jump(e.clientX);
      }}
      onPointerMove={(e) => {
        if (dragging) jump(e.clientX);
      }}
      onPointerUp={(e) => {
        e.currentTarget.releasePointerCapture(e.pointerId);
        setDragging(false);
      }}
    >
      <canvas ref={canvasRef} className="block h-full w-full" />
      <span ref={playheadRef} className="pointer-events-none absolute inset-y-0 left-0 w-px bg-accent" aria-hidden />
      <span className="pointer-events-none absolute inset-y-0 border border-fg/75 bg-fg/10" style={{ left: vp.x, width: vp.w }} aria-hidden />
    </div>
  );
}
