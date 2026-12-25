// 最後更新：2026-12-26 03:20（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：時間軸改成片段：切開就是兩塊，可以點選、多選、拉邊緣
import { useEffect, useRef } from "react";
import { getCoverPlayer, getPlayer } from "../preview/playerRef";
import { subscribeTick, TICK_PRIORITY } from "../preview/ticker";
import { usePlayback } from "../store/playback";
import { pxPerSecOf, useTimeline } from "../store/timeline";
import { cssRgb } from "../theme";
import { isCutAt, toOut, type Axis } from "./axis";
import { isVisibleX, pageScroll } from "./playhead";

/** 畫播放線的寬度：線、把手與暈圈都在裡面。 */
const W = 16;

/**
 * 現在聽到剪完之後的第幾毫秒。
 *
 * 過接點的時候聲音是副機先接手，主機晚一點才跳過去；只看主機的話，線會在接點停一下再往前跳。
 */
export function heardAt(axis: Axis): number {
  const main = getPlayer();
  const at = toOut(axis, main ? main.currentTime * 1000 : usePlayback.getState().currentMs);
  const cover = getCoverPlayer();
  if (!main || main.paused || !cover || cover.paused) return at;
  const ms = cover.currentTime * 1000;
  if (isCutAt(axis, ms)) return at;
  const next = toOut(axis, ms);
  return next > at && next - at < 1000 ? next : at;
}

/**
 * 播放線自己一層，播放時每幀只移動它，底下的片段不用重畫。順便負責畫面跟著播放線走。
 */
export default function PlayheadOverlay({ axisNow, height, dragging }: { axisNow: () => Axis; height: number; dragging: () => boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawRef = useRef<() => void>(() => {});
  const lastMs = useRef(-1);
  const playing = usePlayback((s) => s.playing);
  // 播放中由 ticker 每幀畫，這裡只管停著的時候
  const pausedAt = usePlayback((s) => (s.playing ? -1 : s.currentMs));
  const followMode = usePlayback((s) => s.followMode);

  // 線本身只在大小改變時畫一次，之後都是搬位置
  useEffect(() => {
    const cv = ref.current;
    const g = cv?.getContext("2d");
    if (!cv || !g) return;
    const dpr = window.devicePixelRatio || 1;
    cv.width = W * dpr;
    cv.height = Math.round(height * dpr);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const x = W / 2;
    g.fillStyle = cssRgb("--c-app", 0.8);
    g.fillRect(x - 2, 0, 4, height);
    g.fillStyle = cssRgb("--c-playhead");
    g.fillRect(x - 1, 0, 2, height);
    g.beginPath();
    g.moveTo(x - 6, 0);
    g.lineTo(x + 6, 0);
    g.lineTo(x + 6, 7);
    g.lineTo(x, 13);
    g.lineTo(x - 6, 7);
    g.closePath();
    g.fill();
  }, [height]);

  drawRef.current = () => {
    const cv = ref.current;
    if (!cv) return;
    const s = useTimeline.getState();
    const ms = heardAt(axisNow());
    const ppm = pxPerSecOf(s) / 1000;
    let start = s.viewStartMs;
    let x = (ms - start) * ppm;
    // 位置沒動（重畫是因為使用者自己捲動、縮放）就不插手，不然會把捲走的畫面拉回來
    const moved = Math.abs(ms - lastMs.current) > 0.5;
    lastMs.current = ms;
    if (followMode !== "off" && s.pxPerSec !== null && moved && !dragging()) {
      let to: number | null = null;
      if (followMode === "center" && playing) to = ms - s.viewWidth / 2 / ppm;
      else if (!isVisibleX(x, s.viewWidth, 0)) to = ms - (s.viewWidth * 0.25) / ppm;
      else if (playing) {
        const page = pageScroll(x, s.viewWidth, start * ppm, Infinity);
        if (page !== null) to = page / ppm;
      }
      if (to !== null) {
        s.setViewStart(to);
        start = useTimeline.getState().viewStartMs;
        x = (ms - start) * ppm;
      }
    }
    cv.style.visibility = isVisibleX(x, s.viewWidth) ? "" : "hidden";
    cv.style.transform = `translateX(${Math.round(x) - W / 2}px)`;
  };

  // 播放中排在共用 ticker 的最後：跳過剪掉的地方之後才輪到畫
  useEffect(() => (playing ? subscribeTick(() => drawRef.current(), TICK_PRIORITY.draw) : undefined), [playing]);
  useEffect(() => drawRef.current(), [pausedAt, height]);
  useEffect(
    () =>
      useTimeline.subscribe((s, p) => {
        if (s.viewStartMs !== p.viewStartMs || s.pxPerSec !== p.pxPerSec || s.fitPxPerSec !== p.fitPxPerSec || s.viewWidth !== p.viewWidth || s.axis !== p.axis) drawRef.current();
      }),
    [],
  );

  return <canvas ref={ref} className="absolute left-0 top-0 pointer-events-none z-[6]" style={{ width: W, height }} aria-hidden />;
}
