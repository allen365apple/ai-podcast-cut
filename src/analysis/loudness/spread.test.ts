// 最後更新：2026-12-31 04:23（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：補逐段平衡不會越調越不平均的測試
import { describe, expect, it } from "vitest";
import type { Keep } from "../../tracks/derive";
import type { LocalAnalysis } from "../peaks";
import { levelPlan, planGains, DEFAULT_GAIN_OPTIONS } from "./plan";
import { aimSqueeze, comfyRange, spreadDb, squeezeDb, squeezed, voiced } from "./spread";

const PPS = 200;
const HOP = 100;

/** 編一段錄音：每一秒多大聲（LUFS）。峰值比響度高 8 dB，一格的音量比峰值低 3 dB。 */
function fake(lufsPerSec: number[]): LocalAnalysis {
  const nBuckets = lufsPerSec.length * PPS;
  const nWin = lufsPerSec.length * (1000 / HOP);
  const [mins, maxs, rmsU8, win] = [new Int8Array(nBuckets), new Int8Array(nBuckets), new Uint8Array(nBuckets), new Float32Array(nWin * 3)];
  lufsPerSec.forEach((lufs, s) => {
    const peak = Math.round(127 * 10 ** ((lufs + 8) / 20));
    const rms = Math.max(0, Math.min(255, Math.round(((lufs + 5 + 60) / 60) * 255)));
    for (let i = s * PPS; i < (s + 1) * PPS; i++) [mins[i], maxs[i], rmsU8[i]] = [-peak, peak, rms];
    // 一點看的是它前面 3 秒：這裡直接當成前一秒的響度
    for (let i = s * 10; i < (s + 1) * 10; i++) [win[i * 3], win[i * 3 + 1], win[i * 3 + 2]] = [lufs, lufsPerSec[Math.max(0, s - 1)], lufs];
  });
  return { version: 3, pps: PPS, hopMs: HOP, sampleRate: 48000, nBuckets, nWin, totalSamples: lufsPerSec.length * 48000, durationMs: lufsPerSec.length * 1000, mins, maxs, rmsU8, win, zx: null };
}

const keepAll = (secs: number): Keep[] => [{ id: 0, clipId: "c0", srcStartMs: 0, srcEndMs: secs * 1000, outStartMs: 0, outEndMs: secs * 1000 }];
const blocks = (levels: number[], secsEach = 15) => levels.flatMap((v) => Array<number>(secsEach).fill(v));
const whole = (secs: number) => [{ id: 0, keepId: 0, startMs: 0, endMs: secs * 1000 }];
const LIMITS = { threshold: [-50, 0, 0.5], ratio: [1, 10, 0.5] } as const;
const TIMES = { attackMs: 10, releaseMs: 300 };

describe("自動調整挑的大小聲差距", () => {
  it("已經夠平就不指定", () => {
    expect(comfyRange(5.8, () => 10)).toBe(0);
    expect(comfyRange(6.5, () => 10)).toBe(0);
  });

  it("不夠平就指定 6：用不到壓縮器、或壓得不兇都算到得了", () => {
    expect(comfyRange(12, () => null)).toBe(6);
    expect(comfyRange(12, () => 3)).toBe(6);
    expect(comfyRange(12, () => 4)).toBe(6);
  });

  it("要壓很兇才到得了的放寬，最多到 8", () => {
    expect(comfyRange(20, (want) => (want >= 7 ? 3.5 : 6))).toBe(7);
    expect(comfyRange(20, () => 9)).toBe(8);
  });
});

describe("量大小聲差距的尺", () => {
  it("每一秒一點；沒人說話的、比中間值小 20 dB 以上的不算", () => {
    const a = fake([...blocks([-20, -14], 10), ...Array<number>(5).fill(-60), ...Array<number>(5).fill(-42)]);
    const pts = voiced(whole(30), a);
    expect(new Set(pts.map((p) => p.lufs))).toEqual(new Set([-20, -14]));
    expect(pts.every((p) => p.unit === 0)).toBe(true);
    expect(spreadDb(pts.map((p) => p.lufs))).toBe(6);
  });
  it("一點算在它中間那一刻所在的小段", () => {
    const a = fake(blocks([-20, -14], 10));
    const units = [
      { id: 0, keepId: 0, startMs: 0, endMs: 10_000 },
      { id: 1, keepId: 0, startMs: 10_000, endMs: 20_000 },
    ];
    const pts = voiced(units, a);
    expect(pts.filter((p) => p.unit === 0).map((p) => p.sec)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(pts.find((p) => p.sec === 12)?.unit).toBe(1);
  });
  it("沒有分析資料不會壞", () => {
    expect(voiced(whole(10), fake([]))).toEqual([]);
  });
});

describe("壓縮器的曲線", () => {
  it("跟運算核心同一條：膝蓋以下不壓，膝蓋裡面慢慢彎，上面照比例", () => {
    expect(squeezeDb(-30, -20, 2)).toBe(0);
    expect(squeezeDb(-23, -20, 2)).toBe(0);
    expect(squeezeDb(-20, -20, 2)).toBeCloseTo(-0.375, 6);
    expect(squeezeDb(-17, -20, 2)).toBeCloseTo(-1.5, 6);
    expect(squeezeDb(-10, -20, 2)).toBeCloseTo(-5, 6);
    expect(squeezeDb(-10, -20, 4)).toBeCloseTo(-7.5, 6);
    expect(squeezeDb(-10, -20, 1)).toBeCloseTo(0, 6);
  });
});

describe("估壓縮器會壓掉多少", () => {
  const secs = 30;
  const a = fake(blocks([-30, -14]));
  const units = whole(secs);
  const pts = voiced(units, a);
  // 壓縮器看到的：峰值（響度 + 8）再低 5
  const seen = (lufs: number) => lufs + 8 - 5;
  it("比臨界值小聲的不動，大聲的壓到曲線算的量", () => {
    const cut = squeezed(units, [0], a, { threshold: -20, ratio: 4, ...TIMES }, pts);
    const at = (sec: number) => cut[pts.findIndex((p) => p.sec === sec)];
    expect(at(10)).toBe(0);
    expect(at(28)).toBeCloseTo(squeezeDb(seen(-14), -20, 4), 1);
  });
  it("逐段平衡補的量算在壓縮器前面", () => {
    const cut = squeezed(units, [6], a, { threshold: -20, ratio: 4, ...TIMES }, pts);
    expect(cut[pts.findIndex((p) => p.sec === 28)]).toBeCloseTo(squeezeDb(seen(-14) + 6, -20, 4), 1);
  });
});

describe("壓縮器該多用力", () => {
  const a = fake(blocks([-30, -14, -30, -14, -22, -22]));
  const units = whole(90);
  const pts = voiced(units, a);
  const after = (c: { threshold: number; ratio: number }) => {
    const cut = squeezed(units, [0], a, { ...c, ...TIMES }, pts);
    return spreadDb(pts.map((p, i) => p.lufs + cut[i]));
  };
  it("已經在想要的差距裡：不用壓縮器", () => {
    expect(spreadDb(pts.map((p) => p.lufs))).toBe(16);
    expect(aimSqueeze(units, [0], a, 16, TIMES, LIMITS)).toBeNull();
    expect(aimSqueeze(units, [0], a, 20, TIMES, LIMITS)).toBeNull();
  });
  it("找剛好夠的壓縮比：到得了想要的差距，少一格就到不了", () => {
    const c = aimSqueeze(units, [0], a, 8, TIMES, LIMITS)!;
    expect(c.ratio).toBeGreaterThan(1);
    expect(after(c)).toBeLessThanOrEqual(8.25);
    expect(after({ ...c, ratio: c.ratio - 0.5 })).toBeGreaterThan(8.25);
    // 臨界值在小聲那一頭附近：小聲的幾乎不壓
    expect(Number.isInteger(c.threshold * 2)).toBe(true);
    expect(c.threshold).toBeLessThan(-14 + 3);
  });
  it("要得越小，壓得越用力；轉到底還不夠就給最接近的", () => {
    const [mild, hard] = [aimSqueeze(units, [0], a, 12, TIMES, LIMITS)!, aimSqueeze(units, [0], a, 6, TIMES, LIMITS)!];
    expect(after(hard)).toBeLessThan(after(mild));
    const most = aimSqueeze(units, [0], a, 0.5, TIMES, LIMITS)!;
    expect(most.ratio).toBe(10);
    expect(after(most)).toBeLessThanOrEqual(after(hard));
  });
});

describe("逐段平衡不會越調越不平均", () => {
  it("一段裡面有大聲也有小聲：整段一起動會更不平均的時候，少補一點", () => {
    // [多大聲, 幾秒]、在第幾秒切開。照原本的補法，這三種都會越補差越多（20 → 24）
    const cases: [number[][], number][] = [
      [[[-32, 6], [-12, 9], [-23, 10]], 10],
      [[[-27, 13], [-16, 9], [-32, 5], [-20, 12], [-24, 9]], 25],
      [[[-25, 10], [-30, 7], [-16, 14], [-29, 14], [-14, 13]], 25],
    ];
    for (const [parts, cut] of cases) {
      const secs = parts.flatMap(([v, n]) => blocks([v], n));
      const keeps: Keep[] = [[0, cut], [cut, secs.length]].map(([from, to], i) => ({ id: i, clipId: `c${i}`, srcStartMs: from * 1000, srcEndMs: to * 1000, outStartMs: from * 1000, outEndMs: to * 1000 }));
      for (const want of [0, 6, 12]) {
        const p = levelPlan(keeps, [], fake(secs), want);
        expect(p.after).toBeLessThanOrEqual(p.before + 0.01);
      }
    }
  });
});

describe("逐段平衡照想要的差距", () => {
  const levels = [-30, -14, -28, -16, -22, -24, -20, -18];
  const a = fake(blocks(levels));
  const keeps = keepAll(levels.length * 15);
  it("不指定：每一段盡量拉齊（原本的做法），並量出前後差多少", () => {
    const p = levelPlan(keeps, [], a, 0);
    expect(p.gains).toEqual(planGains(p.units, { ...DEFAULT_GAIN_OPTIONS, targetLufs: -20, peakCeilingDb: 0, rangeDb: 0 }));
    expect(p.before).toBeGreaterThan(p.after);
  });
  it("想要的比它的極限小：做到極限", () => {
    const [free, tight] = [levelPlan(keeps, [], a, 0), levelPlan(keeps, [], a, 1)];
    expect(tight.gains).toEqual(free.gains);
  });
  it("想要的比極限大：放鬆到量起來最接近的", () => {
    const [free, loose] = [levelPlan(keeps, [], a, 0), levelPlan(keeps, [], a, 15)];
    expect(loose.after).toBeGreaterThan(free.after);
    expect(Math.abs(loose.after - 15)).toBeLessThan(Math.abs(free.after - 15));
    expect(loose.before).toBe(free.before);
  });
});
