// 最後更新：2026-12-25 22:26（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增時間尺與字幕軌（波形上方，比照 DaVinci Resolve）
import { useEffect, useRef } from "react";
import type WaveSurfer from "wavesurfer.js";
import type { Transcript } from "../analysis/types";
import { useTimeline } from "../store/timeline";
import { cssRgb } from "../theme";
import { formatMs } from "../time";

const STEPS_S = [0.1, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];
const MIN_LABEL_PX = 76;

/** 標籤間隔（秒）：取第一個不會讓相鄰標籤疊在一起的。 */
export function rulerStep(pxPerSec: number): number {
  return STEPS_S.find((s) => s * pxPerSec >= MIN_LABEL_PX) ?? STEPS_S[STEPS_S.length - 1];
}

/** ms 落在哪一句（沒有就 null）。句子依時間排序。 */
export function sentenceAt<T extends { startMs: number; endMs: number }>(sentences: T[], ms: number): T | null {
  let lo = 0;
  let hi = sentences.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const s = sentences[mid];
    if (ms < s.startMs) hi = mid - 1;
    else if (ms >= s.endMs) lo = mid + 1;
    else return s;
  }
  return null;
}

/**
 * 波形上方的時間尺與字幕軌。只畫可視範圍；按下 / 拖曳是移動播放線，雙擊字幕選取那一句。
 */
export default function TimelineHead({
  ws,
  rulerH,
  captionH,
  transcript,
  onSeekStart,
  msAt,
}: {
  ws: WaveSurfer | null;
  rulerH: number;
  /** 0 = 不畫字幕軌（簡易模式）。 */
  captionH: number;
  transcript: Transcript | null;
  onSeekStart: (clientX: number) => void;
  msAt: (clientX: number) => number | null;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const pxPerSec = useTimeline((s) => s.pxPerSec);
  const fit = useTimeline((s) => s.fitPxPerSec);
  const height = rulerH + captionH;

  useEffect(() => {
    const cv = ref.current;
    if (!cv || !ws) return;
    let raf = 0;
    const draw = () => {
      raf = 0;
      const w = cv.parentElement?.clientWidth ?? 0;
      const dpr = window.devicePixelRatio || 1;
      if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(height * dpr)) {
        cv.width = Math.round(w * dpr);
        cv.height = Math.round(height * dpr);
      }
      const ctx = cv.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, height);

      const px = pxPerSec ?? fit;
      const scroll = ws.getScroll();
      const from = scroll / px;
      const to = Math.min(ws.getDuration(), (scroll + w) / px);

      // 時間尺
      const step = rulerStep(px);
      const minor = step / 5;
      ctx.font = "10px 'JetBrains Mono Variable', ui-monospace, monospace";
      ctx.textBaseline = "top";
      ctx.fillStyle = cssRgb("--c-fg", 0.6);
      for (let i = Math.floor(from / minor); i * minor <= to; i++) {
        const major = i % 5 === 0;
        const x = Math.round(i * minor * px - scroll);
        ctx.fillRect(x, major ? 2 : rulerH - 5, 1, major ? rulerH - 2 : 5);
        if (major) ctx.fillText(formatMs(i * minor * 1000, { millis: step < 1 }), x + 4, 3);
      }

      if (!captionH) return;
      ctx.fillStyle = cssRgb("--c-well", 1);
      ctx.fillRect(0, rulerH, w, captionH);
      if (!transcript) return;
      ctx.font = "11px 'Inter Variable', system-ui, sans-serif";
      ctx.textBaseline = "middle";
      const y = rulerH + 2;
      const h = captionH - 4;
      for (const s of transcript.sentences) {
        if (s.endMs / 1000 <= from) continue;
        if (s.startMs / 1000 >= to) break;
        const x = (s.startMs / 1000) * px - scroll;
        // 句子之間留 1px 縫，縮到整集時才看得出一句一句
        const wpx = Math.max(0.6, ((s.endMs - s.startMs) / 1000) * px - 1);
        ctx.fillStyle = cssRgb("--c-caption", 1);
        ctx.fillRect(x, y, wpx, h);
        if (wpx < 26) continue;
        ctx.save();
        ctx.beginPath();
        ctx.rect(x + 3, y, wpx - 6, h);
        ctx.clip();
        ctx.fillStyle = "#1c1a15";
        ctx.fillText(s.wordIds.map((id) => transcript.words[id]?.text ?? "").join(""), Math.max(x, 0) + 4, y + h / 2 + 0.5);
        ctx.restore();
      }
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(draw);
    };
    schedule();
    const offs = [ws.on("scroll", schedule), ws.on("zoom", schedule), ws.on("redraw", schedule), ws.on("redrawcomplete", schedule)];
    const ro = new ResizeObserver(schedule);
    if (cv.parentElement) ro.observe(cv.parentElement);
    return () => {
      cancelAnimationFrame(raf);
      offs.forEach((f) => f());
      ro.disconnect();
    };
  }, [ws, transcript, pxPerSec, fit, height, rulerH, captionH]);

  return (
    <canvas
      ref={ref}
      className="absolute inset-x-0 top-0 w-full"
      style={{ height }}
      data-testid="timeline-head"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        onSeekStart(e.clientX);
      }}
      onDoubleClick={(e) => {
        if (e.clientY - e.currentTarget.getBoundingClientRect().top < rulerH) return;
        const ms = msAt(e.clientX);
        const s = ms === null || !transcript ? null : sentenceAt(transcript.sentences, ms);
        if (s) useTimeline.getState().setSelection({ startMs: s.startMs, endMs: s.endMs });
      }}
    />
  );
}
