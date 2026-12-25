// 最後更新：2026-12-26 03:20（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：時間改成剪完之後的時間
// 總覽導航條：整份錄音壓成一條，上面畫出「你現在在看哪一段」。
//
// 為什麼需要：一集 57 分鐘的節目放大到聽得出接縫的程度時，畫面上只剩幾秒鐘 ——
// 捲了幾下就完全不知道自己在整集的哪裡。Audition / Audacity / Reaper 都有這條，
// 而且它同時是**導航**（點一下就跳過去）與**地圖**（哪裡剪過、標記在哪一眼看完）。
//
// 這裡只放純函式：畫布怎麼畫是 UI 的事，但「一個像素代表哪一段時間」「視窗矩形在哪」
// 這種算術錯了會很難查（差一個像素看不出來，差一個 bucket 就跳錯位置），所以獨立出來測。

import { toSrc, type Axis } from "../timeline/axis";

/** 總覽條上的 x 座標 → 時間。 */
export function msFromX(x: number, stripWidth: number, durationMs: number): number {
  if (stripWidth <= 0) return 0;
  const r = Math.min(1, Math.max(0, x / stripWidth));
  return Math.round(r * durationMs);
}

/** 時間 → 總覽條上的 x 座標。 */
export function xFromMs(ms: number, stripWidth: number, durationMs: number): number {
  if (durationMs <= 0) return 0;
  const r = Math.min(1, Math.max(0, ms / durationMs));
  return r * stripWidth;
}

export interface Viewport {
  /** 總覽條上的左緣（px）。 */
  x: number;
  /** 寬度（px），至少 2 —— 放到最大時視窗只佔千分之一，畫不出來就等於沒有。 */
  w: number;
  /** 目前看得到的時間範圍。 */
  startMs: number;
  endMs: number;
  /** 整段都看得到（沒有捲動空間）—— UI 用它決定要不要顯示這條。 */
  full: boolean;
}

/**
 * 目前的可視範圍在總覽條上的位置。
 *
 * `pxPerSec` 是時間軸的縮放；`viewWidthPx` 是時間軸容器寬度。
 * 兩者相除就是看得到幾秒。
 */
export function viewportOf(opts: {
  viewStartMs: number;
  viewWidthPx: number;
  pxPerSec: number;
  durationMs: number;
  stripWidth: number;
}): Viewport {
  const { viewWidthPx, pxPerSec, durationMs, stripWidth } = opts;
  const visibleMs = pxPerSec > 0 ? (viewWidthPx / pxPerSec) * 1000 : durationMs;
  const full = visibleMs >= durationMs - 1;
  const maxStart = Math.max(0, durationMs - visibleMs);
  const startMs = Math.min(Math.max(0, opts.viewStartMs), maxStart);
  const endMs = Math.min(durationMs, startMs + visibleMs);
  const x = xFromMs(startMs, stripWidth, durationMs);
  const w = Math.max(2, xFromMs(endMs, stripWidth, durationMs) - x);
  return { x, w, startMs, endMs, full };
}

/**
 * 在總覽條上點 x → 應該捲到哪個「視窗起點」（把點到的位置放在正中間）。
 * 點在最前面 / 最後面時會被夾住，不會捲出去。
 */
export function scrollTargetMs(opts: {
  x: number;
  stripWidth: number;
  durationMs: number;
  viewWidthPx: number;
  pxPerSec: number;
}): number {
  const { x, stripWidth, durationMs, viewWidthPx, pxPerSec } = opts;
  const visibleMs = pxPerSec > 0 ? (viewWidthPx / pxPerSec) * 1000 : durationMs;
  const center = msFromX(x, stripWidth, durationMs);
  const maxStart = Math.max(0, durationMs - visibleMs);
  return Math.round(Math.min(maxStart, Math.max(0, center - visibleMs / 2)));
}

/**
 * 剪完之後的音量起伏：只算留下來的片段，照片段的順序排。
 * 每根取最大值：平均會把短促的聲音抹平，整條看起來就沒有起伏了。
 */
export function editedBars(rms: Uint8Array | number[], axis: Axis, width: number): Uint8Array {
  const w = Math.max(1, Math.floor(width));
  const out = new Uint8Array(w);
  if (!rms.length || axis.durMs <= 0 || axis.srcMs <= 0) return out;
  const hop = axis.srcMs / rms.length;
  const step = axis.durMs / w;
  for (const k of axis.keeps) {
    for (let i = Math.max(0, Math.floor(k.srcStartMs / hop)); i < rms.length && i * hop < k.srcEndMs; i++) {
      // 一格資料可能比一根柱子寬，要填滿它蓋到的每一根
      const from = k.outStartMs + Math.max(0, i * hop - k.srcStartMs);
      const to = k.outStartMs + Math.min(k.srcEndMs, (i + 1) * hop) - k.srcStartMs;
      for (let x = Math.floor(from / step); x < w && x * step < to; x++) if (rms[i] > out[x]) out[x] = rms[i];
    }
  }
  return out;
}

/** 照原始錄音排的一條線 → 剪完之後的樣子（每個像素去找它對到的那一刻）。 */
export function editedLine(line: Float32Array, axis: Axis, width: number): Float32Array {
  const w = Math.max(1, Math.floor(width));
  const out = new Float32Array(w).fill(NaN);
  if (axis.durMs <= 0 || axis.srcMs <= 0) return out;
  for (let x = 0; x < w; x++) out[x] = line[Math.min(line.length - 1, Math.floor((toSrc(axis, ((x + 0.5) / w) * axis.durMs) / axis.srcMs) * line.length))];
  return out;
}
