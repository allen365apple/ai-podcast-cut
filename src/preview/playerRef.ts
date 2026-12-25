// 最後更新：2026-12-26 04:21（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：使用者跳到別處時記一次，逐字稿才知道要跟過去
// 單一 <audio> 元素的全域參考：讓快捷鍵 / 工具 / 時間軸不必透過 React 樹就能控制播放。
import { usePlayback } from "../store/playback";
import { useTimeline } from "../store/timeline";
import { releaseGainSource, setGainSource } from "./previewGain";
import { rangeTick, tailGain, TAIL_RAMP_MS } from "./range";
import { moveEdited, type Range } from "./skip";
import { subscribeTick, TICK_PRIORITY } from "./ticker";

let el: HTMLAudioElement | null = null;
let coverEl: HTMLAudioElement | null = null;
/** 目前跳過的剪除區（useSkipPlayback 放進來；不跳的時候是空的）。 */
let skipped: Range[] = [];
let rangeStop: (() => void) | null = null;

/** 最近一次範圍播放怎麼結束的（只給 devBridge 的自動化驗收看，正式版不讀）。 */
export interface RangeStopInfo {
  reason: "natural" | "pause-event" | "play-rejected" | "manual" | "left-range";
  atMs: number;
  startMs: number;
  endMs: number;
}
let lastStop: RangeStopInfo | null = null;
export function lastRangeStop(): RangeStopInfo | null {
  return lastStop;
}

export function setPlayer(e: HTMLAudioElement | null) {
  el = e;
}

export function getPlayer(): HTMLAudioElement | null {
  return el;
}

export function setCoverPlayer(e: HTMLAudioElement | null) {
  coverEl = e;
}

/** 接點交叉淡化用的副機。 */
export function getCoverPlayer(): HTMLAudioElement | null {
  return coverEl;
}

export function setSkippedCuts(cuts: Range[]) {
  skipped = cuts;
}

export function togglePlay() {
  const p = el;
  if (!p || !p.src) return;
  if (p.paused) void p.play().catch(() => {});
  else p.pause();
}

/** 往前 / 往後走一小段。剪掉的地方當作不存在，一格就是聽得到的一格。 */
export function seekBy(deltaMs: number) {
  const p = el;
  if (p) seekTo(moveEdited(skipped, p.currentTime * 1000, deltaMs));
}

export function seekTo(ms: number) {
  const p = el;
  if (!p) return;
  const dur = Number.isFinite(p.duration) ? p.duration * 1000 : Number.POSITIVE_INFINITY;
  const at = Math.max(0, Math.min(dur, ms));
  p.currentTime = at / 1000;
  // 不等下一格：點完馬上按 ⌘B，要切在剛點的地方
  usePlayback.getState().jumped(at);
}

/** 目前是否在播放某個範圍（預聽 / 選取播放）。 */
export function isRangePlaying(): boolean {
  return rangeStop !== null;
}

/** 停止範圍播放（沒有在播範圍則不動作）。 */
export function stopRange() {
  rangeStop?.();
}

/**
 * 「播放」這個動作的唯一定義（Space 與播放鈕共用）：**從播放線開始播**，再按一次停。
 *
 * 跟 DaVinci Resolve 一樣，標了入 / 出點也不會改變起播的位置 —— 點到哪裡就從哪裡播。
 * 要只聽入點到出點用「播放選取」（Alt+/）；開著循環時才會繞著選取播。
 */
export function togglePlayback() {
  const tl = useTimeline.getState();
  if (isRangePlaying()) stopRange();
  else if (el?.paused && tl.loopSelection && tl.selection) playRange(tl.selection.startMs, tl.selection.endMs, { skip: true, loop: true });
  else togglePlay();
}

/** 點時間軸：播放線就到那裡。正在播就從那裡接著播，包含原本只在播某一段的時候。 */
export function jumpTo(ms: number) {
  const ranged = isRangePlaying();
  if (ranged) stopRange();
  seekTo(ms);
  if (ranged) togglePlay();
}

/** 聽播放線前後各 2 秒的接法，播完回到原位（Resolve 的「/」）。各 2 秒是剪完之後聽到的長度。 */
export function playAround(aroundMs = 2000) {
  const at = usePlayback.getState().currentMs;
  playRange(moveEdited(skipped, at, -aroundMs), moveEdited(skipped, at, aroundMs), { skip: true, onEnd: () => seekTo(at) });
}

export interface PlayRangeOptions {
  /** false → 播原始（聽建議段落本身）；true → 沿用跳播（聽剪掉後的接法）。 */
  skip: boolean;
  loop?: boolean;
  /** 自然播到尾端才會呼叫（手動停止 / 使用者跳走不算）——審核佇列與巡接縫用來串下一筆。 */
  onEnd?: () => void;
}

/**
 * 播一段：從 startMs 播到 endMs 自動停（loop=true 則回頭重播）。
 * 期間 playback.preview 記錄狀態供 useSkipPlayback 與播放線疊層判斷。
 *
 * 收尾判斷走共用 ticker 每幀問一次 `rangeTick`，不是 `timeupdate` —— 那個事件只有 4 Hz，
 * 舊版拖選 3 秒按 Space 會多播最多 250 ms。尾端 30 ms 走音量斜坡（`previewGain` 的 "range"
 * 來源，與效果預聽相乘而不是互相覆蓋），避免在波形中間硬切出 click。
 *
 * 回傳停止函式，方便呼叫端串接（審核佇列 / 巡接縫）。
 */
export function playRange(startMs: number, endMs: number, opts: PlayRangeOptions): () => void {
  const p = el;
  if (!p || !p.src) return () => {};
  rangeStop?.();
  const loop = opts.loop === true;
  usePlayback.getState().setPreview({ startMs, endMs, skip: opts.skip });
  p.currentTime = Math.max(0, startMs) / 1000;
  usePlayback.getState().jumped(p.currentTime * 1000);

  let stopped = false;
  let started = false;
  let unTick: (() => void) | null = null;
  let endTimer: number | null = null;

  const stop = (natural: boolean, reason: RangeStopInfo["reason"] = natural ? "natural" : "manual") => {
    if (stopped) return;
    stopped = true;
    lastStop = { reason, atMs: p.currentTime * 1000, startMs, endMs };
    if (endTimer !== null) clearTimeout(endTimer);
    endTimer = null;
    unTick?.();
    p.removeEventListener("pause", onPause);
    p.removeEventListener("playing", onPlaying);
    rangeStop = null;
    usePlayback.getState().setPreview(null);
    if (!p.paused) p.pause();
    releaseGainSource("range");
    if (natural) opts.onEnd?.();
  };
  // 「還沒開始播就收到 pause」= 呼叫端在 playRange 之前剛 pause 過，那顆事件是非同步派發的、
  // 會晚一步打中我們剛掛上的監聽器，把這次播放當場殺掉（症狀：按下去完全沒聲音）。
  const onPause = () => {
    if (started) stop(false, "pause-event");
  };
  const onPlaying = () => {
    started = true;
  };

  const tick = () => {
    const cur = p.currentTime * 1000;
    switch (rangeTick(cur, startMs, endMs, loop)) {
      case "loop":
        p.currentTime = Math.max(0, startMs) / 1000;
        setGainSource("range", 1);
        return;
      case "stop":
        setGainSource("range", 0);
        stop(cur >= endMs, cur >= endMs ? "natural" : "left-range");
        return;
      default: {
        setGainSource("range", tailGain(cur, endMs, loop));
        // 只靠每幀輪詢，收尾會晚 30–50 ms（rAF 一幀 16.7 ms＋媒體時鐘本身量化到 ~20 ms）。
        // 進入尾端斜坡後改用 setTimeout 對準真正的結束時間，誤差降到個位數毫秒。
        if (!loop && endTimer === null) {
          const leftMs = (endMs - cur) / (p.playbackRate || 1);
          if (leftMs <= TAIL_RAMP_MS) {
            endTimer = setTimeout(() => {
              endTimer = null;
              const now = p.currentTime * 1000;
              // 使用者在這幾毫秒內往回跳了 → 交還給每幀輪詢
              if (now < endMs - TAIL_RAMP_MS) return;
              setGainSource("range", 0);
              stop(true, "natural");
            }, Math.max(0, leftMs));
          }
        }
      }
    }
  };

  unTick = subscribeTick(tick, TICK_PRIORITY.range);
  rangeStop = () => stop(false);
  p.addEventListener("pause", onPause);
  p.addEventListener("playing", onPlaying);
  void p
    .play()
    .then(() => {
      started = true;
    })
    .catch(() => stop(false, "play-rejected"));
  return () => stop(false);
}
