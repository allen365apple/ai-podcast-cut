// 最後更新：2026-12-26 05:45（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：逐段音量改成片段的音量曲線
// 逐段音量平衡：量每一小段多大聲、算該補多少，輸出時整體再由 ffmpeg 調到目標響度。
import type { GainPoint } from "../../engine/duck";
import type { Keep } from "../../tracks/derive";
import type { Clip } from "../../tracks/model";
import type { LocalAnalysis } from "../peaks";
import type { VadRegion } from "../types";
import { integratedLufs } from "./gating";
import { splitUnits, type Unit } from "./units";

export interface MeasuredUnit extends Unit {
  lufs: number | null;
  /** 樣本峰值（dBFS；由 5 ms 桶 min/max 近似）。 */
  peakDb: number;
}

export interface GainPlanOptions {
  targetLufs: number;
  maxGainDb: number;
  /** 峰值上限（dBFS）：增益後不得超過。 */
  peakCeilingDb: number;
  /** 相鄰單元最大階差。 */
  maxStepDb: number;
  /** 低於此視為靜音 / room tone，不動。 */
  silenceLufs: number;
}

export const DEFAULT_GAIN_OPTIONS: GainPlanOptions = { targetLufs: -16, maxGainDb: 12, peakCeilingDb: -2, maxStepDb: 3, silenceLufs: -45 };

export function measureUnits(units: Unit[], a: LocalAnalysis): MeasuredUnit[] {
  const windows = Array.from({ length: a.nWin }, (_, i) => ({ tMs: i * a.hopMs, momentary: a.win[i * 3], shortTerm: a.win[i * 3 + 1], rmsDb: a.win[i * 3 + 2] }));
  return units.map((u) => {
    const lo = Math.max(0, Math.floor((u.startMs / 1000) * a.pps));
    const hi = Math.min(a.nBuckets - 1, Math.floor((u.endMs / 1000) * a.pps));
    let peak = 0;
    for (let i = lo; i <= hi; i++) peak = Math.max(peak, Math.abs(a.maxs[i]), Math.abs(a.mins[i]));
    const peakDb = peak > 0 ? 20 * Math.log10(peak / 127) : -120;
    return { ...u, lufs: integratedLufs(windows, a.hopMs, u.startMs, u.endMs), peakDb };
  });
}

export interface UnitGain extends Unit {
  gainDb: number;
}

/** 目標 − 量測 → 不超過上下限與峰值 → 同一段裡跟前後平滑 → 限制一次變多少。 */
export function planGains(units: MeasuredUnit[], opts: GainPlanOptions = DEFAULT_GAIN_OPTIONS): UnitGain[] {
  const raw = units.map((u) => {
    if (u.lufs == null || u.lufs < opts.silenceLufs) return 0;
    const g = Math.max(-opts.maxGainDb, Math.min(opts.maxGainDb, opts.targetLufs - u.lufs));
    return Math.min(g, opts.peakCeilingDb - u.peakDb);
  });
  const same = (i: number, j: number) => units[i]?.keepId === units[j]?.keepId;
  const smoothed = raw.map((g, i) => 0.25 * (same(i - 1, i) ? raw[i - 1] : g) + 0.5 * g + 0.25 * (same(i + 1, i) ? raw[i + 1] : g));
  let last = 0;
  return units.map(({ id, keepId, startMs, endMs, peakDb }, i) => {
    let g = smoothed[i];
    if (i > 0 && same(i - 1, i)) g = last + Math.max(-opts.maxStepDb, Math.min(opts.maxStepDb, g - last));
    last = g = Math.min(g, opts.peakCeilingDb - peakDb);
    return { id, keepId, startMs, endMs, gainDb: Math.round(g * 100) / 100 };
  });
}

export interface Level extends UnitGain {
  clipId: string;
}

/** 每一段該補多少。 */
export function planLevels(keeps: readonly Keep[], vad: readonly VadRegion[], a: LocalAnalysis, targetLufs: number): Level[] {
  return planGains(measureUnits(splitUnits(keeps, vad), a), { ...DEFAULT_GAIN_OPTIONS, targetLufs }).map((g) => ({ ...g, clipId: keeps[g.keepId].clipId }));
}

/** 兩段之間花這麼久換過去，音量才不會跳。 */
const RAMP_MS = 20;

/** 補的量 → 每個片段的音量曲線（時間從片段開頭算）。 */
export function levelPoints(levels: readonly Level[]): (clip: Clip) => GainPoint[] {
  const by = new Map<string, Level[]>();
  for (const l of levels) by.set(l.clipId, [...(by.get(l.clipId) ?? []), l]);
  return (c) =>
    (by.get(c.id) ?? []).flatMap((u, i, all): GainPoint[] => {
      const at = u.startMs - c.inMs;
      return i ? [{ ms: at - RAMP_MS / 2, db: all[i - 1].gainDb }, { ms: at + RAMP_MS / 2, db: u.gainDb }] : [{ ms: at, db: u.gainDb }];
    });
}
