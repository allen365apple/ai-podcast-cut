// 最後更新：2027-01-02 05:18（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：複製過的片段同一格只換算一次，不會把小聲的那句當成安靜
// 「小聲拉大」拉到後半段用的：逐段平衡一段最長 15 秒，同一段裡有人大聲有人小聲時整段一起動，
// 小聲的那句反而被帶得更小；壓縮器轉到底又會把換氣聲和底噪一起推上來。
// 這裡改成 50 毫秒看一次，只在有人說話、而且比較小聲的那一刻往上補。
//
// 換氣和小聲說話差不多大聲，光看音量分不出來。分得出來的是分析檔裡「第一個零交越多久才出現」：
// 說話有音高，要等久一點；氣音很快就出現。拿真的錄音對過（用自相關找音高當標準答案），
// 挑對的機會（AUC）是 0.96 到 0.98，只看音量是 0.87 到 0.89。
import type { GainPoint } from "../../engine/duck";
import type { Keep } from "../../tracks/derive";
import type { LocalAnalysis } from "../peaks";
import type { Unit } from "./units";

/** 幾毫秒一格。 */
const CELL_MS = 50;
/** 最多補幾 dB，拉到底。再多量起來沒有差別。 */
export const RIDE_FULL_DB = 20;
/** 起步就補這麼多：比這少會被壓縮器吃掉，聽不出來。 */
export const RIDE_FROM_DB = 6;

/** 每一格（素材時間）往上補幾 dB。 */
export interface Ride {
  cellMs: number;
  db: Float32Array;
}

const POWER = Float64Array.from({ length: 256 }, (_, v) => 10 ** ((-60 + (v / 255) * 60) / 10));
const toDb = (p: number) => 10 * Math.log10(Math.max(p, 1e-9));
const at = (sorted: Float64Array, p: number) => sorted[Math.round((sorted.length - 1) * p)];
/** 從 lo 到 hi 由 0 漸漸變 1。 */
const fade = (v: number, lo: number, hi: number) => Math.max(0, Math.min(1, (v - lo) / (hi - lo)));

/** 前後各 r 格一起平均。 */
function blur(x: Float64Array, r: number): Float64Array {
  const sum = new Float64Array(x.length + 1);
  for (let i = 0; i < x.length; i++) sum[i + 1] = sum[i] + x[i];
  return x.map((_, i) => {
    const [a, b] = [Math.max(0, i - r), Math.min(x.length, i + r + 1)];
    return (sum[b] - sum[a]) / (b - a);
  });
}

/** 補到說話比較大聲的那一成為止。 */
const LOUD_END = 0.9;
/** 比說話的中間值小這麼多，再小就不當成說話。 */
const FAR_BELOW_DB = 32;
/** 氣音和說話的分界（毫秒）：第一個上升零交越平均多久才出現。 */
const [BREATH_MS, VOICE_MS] = [0.52, 0.94];

/**
 * 每一格要往上補多少。gains 是每一小段逐段平衡補的量；mostDb 是最多補幾 dB。
 * 沒有人說話、分不出來的時候回 null。
 */
export function rideOf(units: readonly Unit[], gains: readonly number[], a: LocalAnalysis, mostDb: number): Ride | null {
  const per = Math.max(1, Math.round((a.pps * CELL_MS) / 1000));
  const n = Math.ceil(a.nBuckets / per);
  if (mostDb <= 0 || !n) return null;
  const [power, cross] = [new Float64Array(n), new Float64Array(n)];
  const longest = 1000 / a.pps;
  for (let c = 0; c < n; c++) {
    const [from, to] = [c * per, Math.min(a.nBuckets, (c + 1) * per)];
    for (let i = from; i < to; i++) {
      power[c] += POWER[a.rmsU8[i]] / (to - from);
      // 舊的分析檔沒有零交越：當成說話，只看音量
      cross[c] += (a.zx ? (a.zx[i] === 255 ? longest : (a.zx[i] * 1000) / a.sampleRate) : VOICE_MS) / (to - from);
    }
  }
  const plain = blur(power, 2).map(toDb);
  const level = new Float64Array(n);
  const wait = blur(cross, 2);
  const used = new Uint8Array(n);
  units.forEach((u, k) => {
    for (let c = Math.max(0, Math.floor(u.startMs / CELL_MS)); c < Math.min(n, Math.ceil(u.endMs / CELL_MS)); c++) {
      // 同一格會來兩次：這段素材複製過，或剛好在兩小段的交界。照比較大聲的那份算，不會補過頭
      level[c] = used[c] ? Math.max(level[c], plain[c] + gains[k]) : plain[c] + gains[k];
      used[c] = 1;
    }
  });
  const all = level.filter((_, c) => used[c] === 1).sort();
  if (!all.length) return null;
  // 說話的樣子：先把底噪那一頭拿掉，再拿掉離中間太遠的
  const floor = at(all, 0.02);
  const loud = all.filter((v) => v > floor + 15);
  if (!loud.length) return null;
  const mid = at(loud, 0.5);
  const top = at(loud.filter((v) => v > mid - 15), LOUD_END);
  const quiet = Math.max(floor, mid - FAR_BELOW_DB);
  const want = level.map((v, c) => (used[c] ? Math.min(mostDb, Math.max(0, top - v)) * fade(v, quiet + 5, quiet + 10) * fade(wait[c], BREATH_MS, VOICE_MS) : 0));
  return { cellMs: CELL_MS, db: Float32Array.from(blur(want, 1)) };
}

/** 素材的第 ms 毫秒補多少。 */
export const rideAt = (r: Ride, ms: number): number => r.db[Math.max(0, Math.min(r.db.length - 1, Math.floor(ms / r.cellMs)))] ?? 0;

/** 素材這一段平均補多少。 */
export function rideMean(r: Ride, fromMs: number, toMs: number): number {
  const lo = Math.max(0, Math.min(r.db.length - 1, Math.floor(fromMs / r.cellMs)));
  const hi = Math.max(lo + 1, Math.min(r.db.length, Math.ceil(toMs / r.cellMs)));
  let s = 0;
  for (let c = lo; c < hi; c++) s += r.db[c];
  return s / (hi - lo);
}

/** 拉直線接起來跟原本差這麼多以內，中間的點就不用留。 */
const THIN_DB = 0.4;

/** 拿掉落在直線上的點：整集幾萬個點，多半是平的。 */
function thin(line: readonly GainPoint[]): GainPoint[] {
  if (line.length < 3) return [...line];
  const out = [line[0]];
  let [lo, hi] = [-Infinity, Infinity];
  for (let i = 1; i < line.length; i++) {
    const a = out[out.length - 1];
    const ms = line[i].ms - a.ms;
    const slope = ms > 0 ? (line[i].db - a.db) / ms : Infinity;
    if (slope < lo || slope > hi) {
      const b = line[i - 1];
      out.push(b);
      const w = line[i].ms - b.ms;
      [lo, hi] = w > 0 ? [(line[i].db - THIN_DB - b.db) / w, (line[i].db + THIN_DB - b.db) / w] : [-Infinity, Infinity];
    } else if (ms > 0) [lo, hi] = [Math.max(lo, (line[i].db - THIN_DB - a.db) / ms), Math.min(hi, (line[i].db + THIN_DB - a.db) / ms)];
  }
  out.push(line[line.length - 1]);
  return out;
}

/** 照時間往後問一條折線在每一刻的值；頭尾維持最前與最後的值。 */
function reader(line: readonly GainPoint[]): (ms: number) => number {
  let i = 0;
  return (ms) => {
    while (i < line.length && line[i].ms <= ms) i++;
    const [a, b] = [line[i - 1], line[i]];
    if (!a || !b) return (a ?? b)?.db ?? 0;
    return a.db + ((b.db - a.db) * (ms - a.ms)) / (b.ms - a.ms);
  };
}

/** 逐段音量的曲線（成品時間）再加上往上補的量。 */
export function addRide(base: readonly GainPoint[], ride: Ride, keeps: readonly Keep[]): GainPoint[] {
  const line = keeps
    .flatMap((k): GainPoint[] => {
      const out: GainPoint[] = [];
      for (let c = Math.ceil(k.srcStartMs / ride.cellMs - 0.5); (c + 0.5) * ride.cellMs < k.srcEndMs; c++) out.push({ ms: k.outStartMs + (c + 0.5) * ride.cellMs - k.srcStartMs, db: ride.db[Math.min(ride.db.length - 1, c)] });
      return out;
    })
    .sort((x, y) => x.ms - y.ms);
  const up = thin(line);
  const [b, u] = [reader(base), reader(up)];
  const times = [...base.map((p) => p.ms), ...up.map((p) => p.ms)].sort((x, y) => x - y).filter((v, i, all) => !i || v !== all[i - 1]);
  return times.map((ms) => ({ ms, db: Math.round((b(ms) + u(ms)) * 100) / 100 }));
}
