// 最後更新：2026-12-26 03:20（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：時間軸改成片段：新增座標換算、波形、繪製與片段動作
// 時間軸的畫面：時間尺、字幕、片段與波形、接點、選取。只負責畫，不碰 store。
import type { CutRange } from "../analysis/cuts";
import { effectLabel, type AudioEffect } from "../analysis/effects";
import type { Transcript } from "../analysis/types";
import { cssRgb } from "../theme";
import { formatMs } from "../time";
import { clipsBetween, toOut, type Axis, type Edge } from "./axis";
import { levelFor, peakIn, type Wave } from "./wave";

const STEPS_S = [0.1, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];
const MIN_LABEL_PX = 76;
const MONO = "10px 'JetBrains Mono Variable', ui-monospace, monospace";
const SANS = "11px 'Inter Variable', system-ui, sans-serif";

/** 標籤間隔（秒）：取第一個不會讓相鄰標籤疊在一起的。 */
export function rulerStep(pxPerSec: number): number {
  return STEPS_S.find((s) => s * pxPerSec >= MIN_LABEL_PX) ?? STEPS_S[STEPS_S.length - 1];
}

/** 第一個結尾在 ms 之後的位置（依時間排序的清單）。 */
export function firstEndingAfter(list: readonly { endMs: number }[], ms: number): number {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid].endMs > ms) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

/** ms 落在哪一句（沒有就 null）。句子依時間排序。 */
export function sentenceAt<T extends { startMs: number; endMs: number }>(sentences: T[], ms: number): T | null {
  const s = sentences[firstEndingAfter(sentences, ms)];
  return s && s.startMs <= ms ? s : null;
}

export interface Scene {
  w: number;
  rulerH: number;
  captionH: number;
  waveH: number;
  axis: Axis;
  /** 一毫秒幾個像素；左邊捲掉幾個像素（整數，波形捲動時才不會閃）。 */
  pxPerMs: number;
  scroll: number;
  wave: Wave;
  transcript: Transcript | null;
  effects: readonly AudioEffect[];
  /** 第 i 個片段後面的接點，交叉淡化借了多長（單邊）。 */
  fades: readonly number[];
  picked: ReadonlySet<number>;
  /** 滑鼠停在哪個邊緣，或正在拉哪個。 */
  edge: Edge | null;
  selection: CutRange | null;
  inMs: number | null;
  outMs: number | null;
  /** 正在播的範圍。 */
  preview: CutRange | null;
  /** 框選中的範圍（px，相對畫布）。 */
  marquee: { x0: number; y0: number; x1: number; y1: number } | null;
  /** 修剪時跟在邊緣旁邊的字。 */
  tip: string;
}

export function drawTimeline(g: CanvasRenderingContext2D, s: Scene): void {
  const { w, rulerH, captionH, waveH, axis, pxPerMs, scroll } = s;
  const x = (outMs: number) => outMs * pxPerMs - scroll;
  const fromMs = scroll / pxPerMs;
  const toMs = (scroll + w) / pxPerMs;
  const [first, end] = clipsBetween(axis, fromMs, toMs);
  const top = rulerH + captionH;
  const c = {
    clip: cssRgb("--c-clip"),
    wave: cssRgb("--c-clip-wave", 0.92),
    accent: cssRgb("--c-accent"),
    accentSoft: cssRgb("--c-accent", 0.16),
    fg: cssRgb("--c-fg", 0.9),
    well: cssRgb("--c-well"),
    caption: cssRgb("--c-caption"),
  };

  ruler(g, s, fromMs, toMs);
  if (captionH) {
    g.fillStyle = c.well;
    g.fillRect(0, rulerH, w, captionH);
    captions(g, s, first, end, c.caption);
  }

  const out: [number, number] = [0, 0];
  const level = levelFor(s.wave, 1 / pxPerMs);
  const amp = ((waveH - 8) / 2 / 127) * s.wave.gain;
  const mid = top + waveH / 2;
  for (let i = first; i < end; i++) {
    const k = axis.keeps[i];
    const x0 = x(k.outStartMs);
    const x1 = x(k.outEndMs);
    const wide = x1 - x0 > 4;
    // 片段之間留一條縫，一眼看得出是兩塊
    const l = x0 + (wide ? 1 : 0);
    const r = Math.max(l + 0.6, x1 - (wide ? 1 : 0));
    const on = s.picked.has(i);
    g.beginPath();
    g.roundRect(l, top + 1, r - l, waveH - 2, wide ? Math.min(5, (r - l) / 4) : 0);
    g.fillStyle = c.clip;
    g.fill();
    if (on) {
      g.fillStyle = cssRgb("--c-fg", 0.14);
      g.fill();
    }
    g.fillStyle = c.wave;
    for (let px = Math.max(0, Math.ceil(l)); px < Math.min(w, Math.floor(r)); px++) {
      const at = k.srcStartMs + (px - x0) / pxPerMs;
      peakIn(level, at, at + 1 / pxPerMs, out);
      const hi = Math.min(waveH / 2 - 3, out[1] * amp);
      const lo = Math.max(3 - waveH / 2, out[0] * amp);
      g.fillRect(px, mid - hi, 1, Math.max(1, hi - lo));
    }
    if (on) {
      g.beginPath();
      g.roundRect(l + 1, top + 2, Math.max(0.6, r - l - 2), waveH - 4, wide ? Math.min(4, (r - l) / 4) : 0);
      g.strokeStyle = c.accent;
      g.lineWidth = 2;
      g.stroke();
    }
  }

  effects(g, s, first, end, x, top);
  joins(g, s, first, end, x, top);

  if (s.preview) span(g, x(toOut(axis, s.preview.startMs)), x(toOut(axis, s.preview.endMs, "prev")), rulerH, top + waveH, cssRgb("--c-accent", 0.08), cssRgb("--c-accent", 0.45));
  if (s.selection) span(g, x(toOut(axis, s.selection.startMs)), x(toOut(axis, s.selection.endMs, "prev")), rulerH, top + waveH, c.accentSoft, c.accent);
  if (s.inMs !== null) flag(g, x(toOut(axis, s.inMs)), 1, top + waveH, c.fg);
  if (s.outMs !== null) flag(g, x(toOut(axis, s.outMs, "prev")), -1, top + waveH, c.fg);

  if (s.edge && axis.keeps[s.edge.clip]) {
    const k = axis.keeps[s.edge.clip];
    const head = s.edge.side === "head";
    const ex = head ? x(k.outStartMs) + 1 : x(k.outEndMs) - 4;
    g.fillStyle = c.accent;
    g.beginPath();
    g.roundRect(ex, top + 1, 3, waveH - 2, 1.5);
    g.fill();
    if (s.tip) bubble(g, s.tip, ex + (head ? 10 : -7), top + 8, head ? "left" : "right", w);
  }

  if (s.marquee) {
    const m = s.marquee;
    const r: [number, number, number, number] = [Math.min(m.x0, m.x1) + 0.5, Math.min(m.y0, m.y1) + 0.5, Math.abs(m.x1 - m.x0), Math.abs(m.y1 - m.y0)];
    g.fillStyle = c.accentSoft;
    g.fillRect(...r);
    g.strokeStyle = c.accent;
    g.lineWidth = 1;
    g.strokeRect(...r);
  }
}

function ruler(g: CanvasRenderingContext2D, { rulerH, pxPerMs, scroll }: Scene, fromMs: number, toMs: number) {
  const step = rulerStep(pxPerMs * 1000) * 1000;
  const minor = step / 5;
  g.font = MONO;
  g.textBaseline = "top";
  g.textAlign = "left";
  g.fillStyle = cssRgb("--c-fg", 0.6);
  for (let i = Math.floor(fromMs / minor); i * minor <= toMs; i++) {
    const major = i % 5 === 0;
    const px = Math.round(i * minor * pxPerMs - scroll);
    g.fillRect(px, major ? 2 : rulerH - 5, 1, major ? rulerH - 2 : 5);
    if (major) g.fillText(formatMs(i * minor, { millis: step < 1000 }), px + 4, 3);
  }
}

/** 字幕照片段切開：剪掉的字不寫，句子被切成兩半就各寫各的。 */
function captions(g: CanvasRenderingContext2D, s: Scene, first: number, end: number, color: string) {
  const { transcript: tr, axis, pxPerMs, scroll, rulerH, captionH, w } = s;
  if (!tr) return;
  g.font = SANS;
  g.textBaseline = "middle";
  const y = rulerH + 2;
  const h = captionH - 4;
  const fromMs = scroll / pxPerMs;
  const toMs = (scroll + w) / pxPerMs;
  for (let i = first; i < end; i++) {
    const k = axis.keeps[i];
    const srcFrom = Math.max(k.srcStartMs, k.srcStartMs + fromMs - k.outStartMs);
    const srcTo = Math.min(k.srcEndMs, k.srcStartMs + toMs - k.outStartMs);
    for (let j = firstEndingAfter(tr.sentences, srcFrom); j < tr.sentences.length; j++) {
      const q = tr.sentences[j];
      if (q.startMs >= srcTo) break;
      const a = Math.max(q.startMs, k.srcStartMs);
      const b = Math.min(q.endMs, k.srcEndMs);
      const px = (k.outStartMs + a - k.srcStartMs) * pxPerMs - scroll;
      // 句子之間留 1px 縫，縮到整集時才看得出一句一句
      const wpx = Math.max(0.6, (b - a) * pxPerMs - 1);
      g.fillStyle = color;
      g.fillRect(px, y, wpx, h);
      if (wpx < 26) continue;
      let text = "";
      for (const id of q.wordIds) {
        const word = tr.words[id];
        if (word && word.startMs + word.endMs >= a * 2 && word.startMs + word.endMs <= b * 2) text += word.text;
      }
      g.save();
      g.beginPath();
      g.rect(px + 3, y, wpx - 6, h);
      g.clip();
      g.fillStyle = "#1c1a15";
      g.fillText(text, Math.max(px, 0) + 4, y + h / 2 + 0.5);
      g.restore();
    }
  }
}

/** 剪掉一大塊的接點：畫出交叉淡化蓋住的範圍。 */
function joins(g: CanvasRenderingContext2D, s: Scene, first: number, end: number, x: (ms: number) => number, top: number) {
  for (let i = Math.max(0, first - 1); i < end; i++) {
    const half = s.fades[i];
    const k = s.axis.keeps[i];
    if (!half || i + 1 >= s.axis.keeps.length) continue;
    const l = x(k.outEndMs - half);
    const r = x(k.outEndMs + half);
    if (r - l < 6 || r < 0 || l > s.w) continue;
    const y = top + s.waveH - 24;
    g.beginPath();
    g.roundRect(l, y, r - l, 20, 3);
    g.fillStyle = cssRgb("--c-well", 0.55);
    g.fill();
    g.strokeStyle = cssRgb("--c-fg", 0.85);
    g.lineWidth = 1;
    g.stroke();
    g.beginPath();
    g.moveTo(l, y);
    g.lineTo(r, y + 20);
    g.moveTo(l, y + 20);
    g.lineTo(r, y);
    g.stroke();
  }
}

function effects(g: CanvasRenderingContext2D, s: Scene, first: number, end: number, x: (ms: number) => number, top: number) {
  for (const e of s.effects) {
    let named = false;
    for (let i = first; i < end; i++) {
      const k = s.axis.keeps[i];
      const a = Math.max(e.startMs, k.srcStartMs);
      const b = Math.min(e.endMs, k.srcEndMs);
      if (b <= a) continue;
      const l = Math.max(-2, x(k.outStartMs + a - k.srcStartMs));
      const r = Math.min(s.w + 2, x(k.outStartMs + b - k.srcStartMs));
      if (r <= l) continue;
      const h = s.waveH - 2;
      if (e.kind === "fade_in" || e.kind === "fade_out") {
        // 被音量線蓋住的上半部變暗
        const [ya, yb] = e.kind === "fade_in" ? [h, 0] : [0, h];
        g.beginPath();
        g.moveTo(l, top + 1);
        g.lineTo(l, top + 1 + ya);
        g.lineTo(r, top + 1 + yb);
        g.lineTo(r, top + 1);
        g.closePath();
        g.fillStyle = cssRgb("--c-well", 0.6);
        g.fill();
      } else {
        g.fillStyle = e.kind === "mute" ? cssRgb("--c-well", 0.7) : cssRgb(e.kind === "gain" ? "--c-warning" : "--c-info", 0.18);
        g.fillRect(l, top + 1, r - l, h);
      }
      if (!named && r - l > 34) {
        named = true;
        bubble(g, effectLabel(e), Math.max(l, 0) + 4, top + s.waveH - 22, "left", s.w, r - Math.max(l, 0) - 8);
      }
    }
  }
}

function span(g: CanvasRenderingContext2D, a: number, b: number, y0: number, y1: number, fill: string, line: string) {
  const l = Math.min(a, b);
  const r = Math.max(l + 1, Math.max(a, b));
  g.fillStyle = fill;
  g.fillRect(l, y0, r - l, y1 - y0);
  g.fillStyle = line;
  g.fillRect(l, y0, 1, y1 - y0);
  g.fillRect(r - 1, y0, 1, y1 - y0);
}

/** 入點 / 出點：只標了一端也要看得到，否則按了 I 畫面上什麼都沒有。 */
function flag(g: CanvasRenderingContext2D, at: number, dir: 1 | -1, h: number, color: string) {
  const x = Math.round(at) + 0.5;
  g.strokeStyle = color;
  g.fillStyle = color;
  g.lineWidth = 1.5;
  g.beginPath();
  g.moveTo(x, 0);
  g.lineTo(x, h);
  g.stroke();
  g.beginPath();
  g.moveTo(x, 2);
  g.lineTo(x + dir * 9, 8);
  g.lineTo(x, 14);
  g.closePath();
  g.fill();
}

function bubble(g: CanvasRenderingContext2D, text: string, x: number, y: number, align: "left" | "right", w: number, maxW = Infinity) {
  g.font = SANS;
  g.textAlign = "left";
  g.textBaseline = "middle";
  const tw = Math.min(maxW, g.measureText(text).width + 12);
  const l = Math.max(2, Math.min(w - tw - 2, align === "left" ? x : x - tw));
  g.save();
  g.beginPath();
  g.roundRect(l, y, tw, 18, 4);
  g.fillStyle = cssRgb("--c-elevated", 0.95);
  g.fill();
  g.clip();
  g.fillStyle = cssRgb("--c-fg", 0.95);
  g.fillText(text, l + 6, y + 9.5);
  g.restore();
}
