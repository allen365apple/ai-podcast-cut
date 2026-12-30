// 最後更新：2026-12-31 02:38（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：扣回合成一軌那 3 dB 的數字給聲音面板一起用
// 成品每一刻聽起來多大聲：照混音清單把每個錄音的響度搬到成品時間，再算上降噪、逐段音量、壓縮器。
//
// 是估的，不讀音檔：只用開檔時就算好的分析（5 毫秒一格的峰值與能量、100 毫秒一格的響度）。
// EQ、齒音、另外加在某一段的效果沒算：對前後兩邊的影響差不多，不會讓音量忽大忽小。
import type { GainPoint } from "../../engine/duck";
import type { MixClip } from "../../engine/mix";
import type { LocalAnalysis } from "../peaks";
import { SEEN_BELOW_PEAK_DB, squeezeDb, type Squeeze } from "./spread";

/** 成品裡 100 毫秒一格。 */
export const HOP_MS = 100;
/** 一格裡看幾小格（5 毫秒一個，跟分析檔一樣密，壓縮器才跟得上）。 */
const SUB = 20;
const SUB_MS = HOP_MS / SUB;
/** 短期響度看最近 3 秒。 */
const SPAN = 3000 / HOP_MS;
const FRAMES_PER_MS = 48;
const SILENT = -100;

/** 一個音檔：分析，和它有幾個聲道。 */
export interface Sound {
  a: LocalAnalysis;
  channels: number;
}

/**
 * 分析檔把左右兩邊合成一軌時各乘 0.707：兩邊一樣的聲音（說話都是）合起來比原本的峰值大 3 dB。
 * 壓縮器和限制器看的是原本的峰值，要扣回來。
 */
export const FOLD_DB = 10 * Math.log10(2);

export interface HeardSettings {
  /** 成品幾聲道。 */
  channels: number;
  /** 逐段音量（成品時間）；空的 = 沒開。 */
  level: readonly GainPoint[];
  /** 壓縮器；null = 沒開。 */
  comp: Squeeze | null;
  /** 降噪減幾 dB；0 = 沒開。 */
  denoiseDb: number;
  /** 總音量。數字 = 就開這麼大；{ target } = 自動開到整集是這個響度（LUFS），gentle = 寧可小聲也不碰到上限。 */
  gain: number | { target: number; gentle?: boolean };
  /** 限制器的上限（dBTP）。 */
  ceilingDb: number;
}

export interface Heard {
  hopMs: number;
  /** 每一格：成品最近 3 秒多大聲（LUFS，連配樂音效）。 */
  after: Float32Array;
  /** 同一格，錄音什麼都沒調的樣子：判斷那裡本來有沒有人在說話。 */
  before: Float32Array;
}

const POWER = Float64Array.from({ length: 256 }, (_, v) => 10 ** ((-60 + (v / 255) * 60) / 10));
const dbToPower = (db: number) => 10 ** (db / 10);

/** 每 100 毫秒：分析檔記的是整個頻段的能量，乘上這個才是人耳聽到的（響度的算法會少算低頻）。 */
function weights(a: LocalAnalysis): Float32Array {
  const out = new Float32Array(a.nWin);
  const p = Float64Array.from({ length: a.nWin }, (_, w) => dbToPower(a.win[w * 3 + 2]));
  let last = 1;
  for (let w = 0; w < a.nWin; w++) {
    let [s, n] = [0, 0];
    for (let i = Math.max(0, w - 3); i <= w; i++, n++) s += p[i];
    const heard = a.win[w * 3];
    // 太小聲的地方量不準，沿用前一格
    if (heard > -90 && s > 0) last = Math.min(4, dbToPower(heard) / (s / n));
    out[w] = last;
  }
  return out;
}

/** 安靜時的底噪（能量）：最小聲的那一成。 */
function floorOf(a: LocalAnalysis): number {
  const count = new Uint32Array(256);
  for (let i = 0; i < a.nBuckets; i++) count[a.rmsU8[i]]++;
  let left = a.nBuckets * 0.1;
  for (let v = 0; v < 256; v++) if ((left -= count[v]) < 0) return POWER[v];
  return 0;
}

const cache = new WeakMap<LocalAnalysis, { weight: Float32Array; floor: number }>();
function known(a: LocalAnalysis) {
  let k = cache.get(a);
  if (!k) cache.set(a, (k = { weight: weights(a), floor: floorOf(a) }));
  return k;
}

/** 照順序問曲線上每一刻的 dB；頭尾以外維持不變。 */
function follow(points: readonly GainPoint[]): (ms: number) => number {
  let i = 0;
  return (ms) => {
    if (!points.length) return 0;
    while (i < points.length && points[i].ms <= ms) i++;
    if (i === 0) return points[0].db;
    const p = points[i - 1];
    const q = points[i];
    return q ? p.db + ((q.db - p.db) * (ms - p.ms)) / (q.ms - p.ms) : p.db;
  };
}

/**
 * 成品每一刻多大聲。clips 是混音清單（配樂音效不算：這裡問的是說話）；soundOf 用檔案位置找分析。
 * 有任何一個錄音還沒分析完就回 null —— 少算一個人，結果是錯的。
 */
export function heardOf(clips: readonly MixClip[], soundOf: (path: string) => Sound | undefined, outMs: number, s: HeardSettings): Heard | null {
  const hops = Math.ceil(outMs / HOP_MS);
  const n = hops * SUB;
  const [raw, power, peak, bed, bedPeak] = Array.from({ length: 5 }, () => new Float32Array(n));
  const cutTo = dbToPower(-s.denoiseDb);
  for (const c of clips) {
    if (!c.len) continue;
    const file = soundOf(c.path);
    if (!file) {
      if (c.bed) continue;
      return null;
    }
    const { a } = file;
    const { weight, floor } = known(a);
    // 響度是兩邊加起來算的：一樣的聲音，兩聲道的檔比單聲道大 3 dB
    const wide = file.channels > 1 ? dbToPower(-FOLD_DB) : 1;
    const loud = wide * (s.channels > 1 ? 2 : 1);
    const step = 1000 / a.pps;
    const [startMs, srcMs, lenMs] = [c.out / FRAMES_PER_MS, c.src / FRAMES_PER_MS, c.len / FRAMES_PER_MS];
    const gain = follow(c.points);
    const to = Math.min(n, Math.ceil((startMs + lenMs) / SUB_MS));
    for (let i = Math.max(0, Math.ceil(startMs / SUB_MS - 0.5)); i < to; i++) {
      const ms = (i + 0.5) * SUB_MS - startMs;
      if (ms >= lenMs) break;
      const b = Math.floor((srcMs + ms) / step);
      if (b < 0 || b >= a.nBuckets) continue;
      let g = dbToPower(c.gain_db + gain(ms));
      const edge = Math.min(c.fade_in ? (ms * FRAMES_PER_MS) / c.fade_in : 1, c.fade_out ? ((lenMs - ms) * FRAMES_PER_MS) / c.fade_out : 1);
      if (edge < 1) g *= Math.max(0, edge) ** 2;
      const p = POWER[a.rmsU8[b]];
      const heard = p * loud * weight[Math.min(a.nWin - 1, Math.floor((srcMs + ms) / a.hopMs))];
      const top = (Math.max(Math.abs(a.mins[b]), Math.abs(a.maxs[b])) / 127) ** 2 * wide;
      // 配樂音效不經過後面的處理，只有最後的限制器會碰到
      if (c.bed) {
        bed[i] += heard * g;
        bedPeak[i] = Math.max(bedPeak[i], top * g);
        continue;
      }
      // 降噪：底噪那一份減掉，最多減到設定的量
      const kept = s.denoiseDb > 0 ? Math.max(cutTo, 1 - ((1 - cutTo) * floor) / p) : 1;
      raw[i] += heard * g;
      power[i] += heard * kept * g;
      peak[i] = Math.max(peak[i], top * kept * g);
    }
  }

  const level = follow(s.level);
  const { comp } = s;
  const [attack, release] = comp ? [Math.exp(-SUB_MS / comp.attackMs), Math.exp(-SUB_MS / comp.releaseMs)] : [0, 0];
  let squeeze = 0;
  for (let i = 0; i < n; i++) {
    let db = level((i + 0.5) * SUB_MS);
    if (comp) {
      const want = peak[i] > 0 ? squeezeDb(10 * Math.log10(peak[i]) - SEEN_BELOW_PEAK_DB + db, comp.threshold, comp.ratio) : 0;
      squeeze = want + (squeeze - want) * (want < squeeze ? attack : release);
      db += squeeze;
    }
    if (db !== 0) {
      const g = dbToPower(db);
      power[i] *= g;
      peak[i] *= g;
    }
  }
  const top = dbToPower(s.ceilingDb);
  const gainDb = typeof s.gain === "number" ? s.gain : gainFor(power, peak, hops, s.gain.target, s.ceilingDb, !!s.gain.gentle);
  limit(power, peak, bed, bedPeak, dbToPower(gainDb), top, power);
  return { hopMs: HOP_MS, before: shortTerm(raw, hops), after: shortTerm(power, hops) };
}

/** 整集多大聲（LUFS）：0.4 秒看一次，太安靜的地方不算（比平均小 10 dB 以上），跟量響度一樣。 */
function integrated(power: Float32Array, hops: number): number {
  const hop = perHop(power, hops).map((_, h, all) => (h < 3 ? 0 : (all[h] + all[h - 1] + all[h - 2] + all[h - 3]) / 4));
  const mean = (above: number) => {
    let [s, n] = [0, 0];
    for (const p of hop) if (p > above) [s, n] = [s + p, n + 1];
    return n ? s / n : 0;
  };
  const p = mean(mean(dbToPower(-70)) / 10);
  return p > 0 ? 10 * Math.log10(p) : SILENT;
}

/** 錄音要開多大聲（dB）整集才會是 target。做法跟 src-tauri/src/sound.rs 的 solve 一樣：碰到上限就照斜率往上補，最多多開 12 dB。 */
function gainFor(power: Float32Array, peak: Float32Array, hops: number, target: number, ceilingDb: number, gentle: boolean): number {
  const raw = integrated(power, hops);
  if (raw <= SILENT) return 0;
  let most = 0;
  for (const p of peak) if (p > most) most = p;
  const want = target - raw;
  const room = ceilingDb - 10 * Math.log10(most);
  if (gentle || want <= room) return Math.min(want, room);
  const none = new Float32Array(power.length);
  const tried = new Float32Array(power.length);
  const loud = (db: number) => (limit(power, peak, none, none, dbToPower(db), dbToPower(ceilingDb), tried), integrated(tried, hops));
  let [g, was, wasLoud] = [want, room, raw + room];
  for (let i = 0; i < 4; i++) {
    const now = loud(g);
    const miss = target - now;
    if (Math.abs(miss) < 0.1) break;
    const slope = Math.max(0.2, Math.min(1, (now - wasLoud) / (g - was)));
    [was, wasLoud] = [g, now];
    g = Math.min(want + 12, g + miss / slope);
    if (Math.abs(g - was) < 0.01) break;
  }
  return g;
}

/** 限制器放開的時間（毫秒）。跟 src-tauri/sound-dsp/src/limiter.rs 一樣。 */
const RELEASE_MS = 80;

/** 錄音開到總音量、加上配樂，超過上限的地方壓下來，寫進 out。 */
function limit(power: Float32Array, peak: Float32Array, bed: Float32Array, bedPeak: Float32Array, gain: number, ceiling: number, out: Float32Array): void {
  const open = 1 - Math.exp(-SUB_MS / RELEASE_MS);
  let held = 1;
  for (let i = 0; i < power.length; i++) {
    const top = Math.max(peak[i] * gain, bedPeak[i]);
    const need = top > ceiling ? Math.sqrt(ceiling / top) : 1;
    held = need < held ? need : held + (need - held) * open;
    out[i] = (power[i] * gain + bed[i]) * held * held;
  }
}

function perHop(power: Float32Array, hops: number): Float64Array {
  const hop = new Float64Array(hops);
  for (let h = 0; h < hops; h++) {
    let s = 0;
    for (let i = h * SUB; i < (h + 1) * SUB; i++) s += power[i];
    hop[h] = s / SUB;
  }
  return hop;
}

/** 每一格往前 3 秒的平均能量 → LUFS。開頭不到 3 秒的地方，不足的算沒聲音，跟量響度的工具一樣。 */
function shortTerm(power: Float32Array, hops: number): Float32Array {
  const hop = perHop(power, hops);
  const out = new Float32Array(hops);
  for (let h = 0; h < hops; h++) {
    let s = 0;
    for (let i = Math.max(0, h - SPAN + 1); i <= h; i++) s += hop[i];
    out[h] = s > 0 ? 10 * Math.log10(s / SPAN) : SILENT;
  }
  return out;
}
