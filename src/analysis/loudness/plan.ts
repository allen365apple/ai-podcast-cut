// 最後更新：2026-12-31 14:22（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：可以再往上補說話小聲的地方（小聲拉大的後半段）
// 逐段音量平衡：量每一小段多大聲、算該補多少，輸出時整體再由 ffmpeg 調到目標響度。
import type { GainPoint } from "../../engine/duck";
import type { Keep } from "../../tracks/derive";
import type { LocalAnalysis } from "../peaks";
import type { VadRegion } from "../types";
import { integratedLufs } from "./gating";
import { addRide, rideOf, type Ride } from "./ride";
import { spreadDb, voiced, type Point } from "./spread";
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
  /** 每一段離中間那一段最多差這個數的一半（dB）。0 = 每一段都拉到一樣大聲。 */
  rangeDb: number;
}

export const DEFAULT_GAIN_OPTIONS: GainPlanOptions = { targetLufs: -16, maxGainDb: 12, peakCeilingDb: -2, maxStepDb: 3, silenceLufs: -45, rangeDb: 0 };

/** 大小聲差距可以設的範圍：[最小, 最大, 一格]。0 = 不指定。 */
export const LEVEL_RANGE = [0, 20, 1] as const;

export { spreadDb } from "./spread";

const pick = (sorted: readonly number[], p: number) => sorted[Math.round((sorted.length - 1) * p)];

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

/** 有人說話的那幾段各多大聲。 */
const spoken = (units: readonly MeasuredUnit[], silenceLufs: number): number[] => units.flatMap((u) => (u.lufs == null || u.lufs < silenceLufs ? [] : [u.lufs]));

/**
 * 目標 − 量測 → 不超過上下限與峰值 → 同一段裡跟前後平滑 → 限制一次變多少。
 *
 * rangeDb > 0 時不是每一段都拉到目標：以中間那一段（中位數）為準，上下各留 rangeDb / 2，
 * 在這個範圍裡的原樣搬到目標附近，超出去的才拉回邊界。所以差距設越大，動到的段落越少。
 */
export function planGains(units: MeasuredUnit[], opts: GainPlanOptions = DEFAULT_GAIN_OPTIONS): UnitGain[] {
  const half = Math.max(0, opts.rangeDb) / 2;
  const all = half ? spoken(units, opts.silenceLufs).sort((a, b) => a - b) : [];
  const mid = all.length ? pick(all, 0.5) : 0;
  const raw = units.map((u) => {
    if (u.lufs == null || u.lufs < opts.silenceLufs) return 0;
    const keep = half ? Math.max(-half, Math.min(half, u.lufs - mid)) : 0;
    const g = Math.max(-opts.maxGainDb, Math.min(opts.maxGainDb, opts.targetLufs + keep - u.lufs));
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

/** 逐段音量拉到這裡（LUFS）：壓縮器的臨界值才會落在 −12 到 −18。整體多大聲由總音量決定。 */
const LEVEL_LUFS = -20;

const levelOptions = (rangeDb: number): GainPlanOptions => ({ ...DEFAULT_GAIN_OPTIONS, targetLufs: LEVEL_LUFS, peakCeilingDb: 0, rangeDb });

export interface LevelPlan {
  units: MeasuredUnit[];
  gains: UnitGain[];
  /** 補完之後，說話小聲的地方再一個字一個字往上補多少；null = 不補。 */
  ride: Ride | null;
  /** 量大小聲差距的尺（見 spread.ts）。 */
  points: Point[];
  /** 原本說話最小聲和最大聲差多少（dB）。 */
  before: number;
  /** 照 gains 補完之後差多少。 */
  after: number;
}

/**
 * 每一小段該補多少，連同前後量到的差距。wantDb：想讓說話最小聲和最大聲差多少，0 = 不指定，每一段盡量拉齊。
 *
 * 逐段平衡一段最長 15 秒，一段裡面的忽大忽小它管不到，所以「全部拉齊」量起來也還有差距（那是它的極限）。
 * 想要的比這個極限大，就放鬆到量起來最接近的那一格；比極限小，它做到極限，剩下的交給壓縮器（aimSqueeze）。
 * rideDb > 0：補完之後，說話小聲的地方再一個字一個字往上補，最多 rideDb（見 ride.ts）。
 */
export function levelPlan(keeps: readonly Keep[], vad: readonly VadRegion[], a: LocalAnalysis, wantDb = 0, rideDb = 0): LevelPlan {
  const units = measureUnits(splitUnits(keeps, vad), a);
  const points = voiced(units, a);
  const spread = (gains: readonly UnitGain[]) => spreadDb(points.map((p) => p.lufs + gains[p.unit].gainDb));
  let gains = planGains(units, levelOptions(0));
  const before = spreadDb(points.map((p) => p.lufs));
  let after = spread(gains);
  // 一段裡面有大聲也有小聲的時候，整段一起動，小聲的會被帶得更小：變得比原本差就少補一點，最少只剩整體搬一樣多
  if (after > before) {
    const mid = pick(gains.map((g) => g.gainDb).sort((x, y) => x - y), 0.5);
    for (const k of [0.75, 0.5, 0.25, 0]) {
      const g = gains.map((x) => ({ ...x, gainDb: Math.round((mid + (x.gainDb - mid) * k) * 100) / 100 }));
      const s = spread(g);
      if (s < after) [gains, after] = [g, s];
      if (after <= before) break;
    }
  }
  if (wantDb > 0)
    for (let r = LEVEL_RANGE[0] + LEVEL_RANGE[2]; r <= LEVEL_RANGE[1]; r += LEVEL_RANGE[2]) {
      const g = planGains(units, levelOptions(r));
      const s = spread(g);
      if (s <= Math.max(before, after) && Math.abs(s - wantDb) < Math.abs(after - wantDb)) [gains, after] = [g, s];
    }
  const ride = rideDb > 0 ? rideOf(units, gains.map((g) => g.gainDb), a, rideDb) : null;
  return { units, gains, ride, points, before, after };
}

/** 兩段之間花這麼久換過去，音量才不會跳。 */
const RAMP_MS = 20;

/** 補的量 → 整集的音量曲線（成品時間）。播放與輸出都吃這一條。 */
export function levelCurve({ gains, ride }: Pick<LevelPlan, "gains" | "ride">, keeps: readonly Keep[]): GainPoint[] {
  const by = new Map(keeps.map((k) => [k.id, k]));
  const list = gains.map((g) => ({ ms: by.get(g.keepId)!.outStartMs + g.startMs - by.get(g.keepId)!.srcStartMs, db: g.gainDb })).sort((a, b) => a.ms - b.ms);
  const line = list.flatMap((p, i): GainPoint[] => {
    if (!i) return [p];
    const from = Math.max(p.ms - RAMP_MS / 2, i > 1 ? list[i - 1].ms + RAMP_MS / 2 : list[0].ms);
    return list[i - 1].db === p.db ? [] : [{ ms: from, db: list[i - 1].db }, { ms: Math.max(from, p.ms + RAMP_MS / 2), db: p.db }];
  });
  return ride ? addRide(line, ride, keeps) : line;
}
