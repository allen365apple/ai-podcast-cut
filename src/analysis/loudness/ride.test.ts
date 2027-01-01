// 最後更新：2027-01-02 05:18（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：複製過的片段、兩小段的交界，補的量跟沒複製時一樣
import { describe, expect, it } from "vitest";
import type { Keep } from "../../tracks/derive";
import type { LocalAnalysis } from "../peaks";
import { levelCurve } from "./plan";
import { rideMean, rideOf, type Ride } from "./ride";
import { easeOff, flattestDb, squeezed, voiced } from "./spread";
import { splitUnits, type Unit } from "./units";

const PPS = 200;
/** 說話的第一個零交越大約 1.5 毫秒，氣音大約 0.3 毫秒（48 kHz 的樣本數）。 */
const [VOICE, BREATH] = [72, 14];
type Part = [sec: number, db: number, cross: number];

/** 一段一段接起來的假錄音：幾秒、多大聲、像說話還是像氣音。 */
function sound(parts: readonly Part[]): LocalAnalysis {
  const cells = parts.flatMap(([sec, db, zx]) => Array.from({ length: Math.round(sec * PPS) }, () => ({ db, zx })));
  const n = cells.length;
  const peak = cells.map((c) => Math.min(127, Math.round(127 * 10 ** ((c.db + 6) / 20))));
  const nWin = Math.ceil(n / 20);
  const win = new Float32Array(nWin * 3);
  for (let w = 0; w < nWin; w++) {
    const mean = (from: number) => {
      const s = cells.slice(Math.max(0, from), (w + 1) * 20);
      return 10 * Math.log10(s.reduce((x, c) => x + 10 ** (c.db / 10), 0) / s.length);
    };
    win.set([mean(w * 20 - 60), mean(w * 20 - 580), mean(w * 20)], w * 3);
  }
  return {
    version: 3, pps: PPS, hopMs: 100, sampleRate: 48_000, nBuckets: n, nWin, totalSamples: (n * 48_000) / PPS, durationMs: (n * 1000) / PPS,
    mins: Int8Array.from(peak, (v) => -v), maxs: Int8Array.from(peak), rmsU8: Uint8Array.from(cells, (c) => Math.max(0, Math.round(((c.db + 60) / 60) * 255))), win, zx: Uint8Array.from(cells, (c) => c.zx),
  };
}

const keep = (id: number, src: number, out: number, len: number): Keep => ({ id, clipId: `c${id}`, srcStartMs: src, srcEndMs: src + len, outStartMs: out, outEndMs: out + len });
const HUSH: Part = [2, -58, BREATH];
/** 大聲 6 秒、安靜、小聲 3 秒、安靜、換氣 0.5 秒（跟小聲一樣大）、安靜、大聲 6 秒。 */
const TALK: Part[] = [[6, -20, VOICE], HUSH, [3, -36, VOICE], HUSH, [0.5, -36, BREATH], HUSH, [6, -20, VOICE]];
const a = sound(TALK);
const units: Unit[] = splitUnits([keep(0, 0, 0, a.durationMs)], [], 60_000);
const flat = units.map(() => 0);
const mid = (r: Ride | null, from: number, to: number) => rideMean(r!, from + 200, to - 200);

describe("說話小聲的地方往上補", () => {
  it("小聲的那句補到跟大聲的差不多；大聲的、安靜的地方不動", () => {
    const r = rideOf(units, flat, a, 20);
    expect(mid(r, 8000, 11_000)).toBeCloseTo(16, 0);
    expect(mid(r, 0, 6000)).toBeLessThan(0.5);
    expect(mid(r, 6000, 8000)).toBeLessThan(0.5);
  });

  it("一樣大聲的換氣不補", () => {
    const r = rideOf(units, flat, a, 20);
    expect(rideMean(r!, 13_000, 13_500)).toBeLessThan(1);
  });

  it("最多補到給的上限", () => {
    expect(mid(rideOf(units, flat, a, 6), 8000, 11_000)).toBeCloseTo(6, 1);
    expect(rideOf(units, flat, a, 0)).toBeNull();
  });

  it("小聲的那句複製到開頭當精華：兩份都照樣補", () => {
    const copied = splitUnits([keep(1, 8000, 0, 3000), keep(0, 0, 3000, a.durationMs)], [], 60_000);
    const r = rideOf(copied, copied.map(() => 0), a, 20);
    expect(mid(r, 8000, 11_000)).toBeCloseTo(16, 0);
    expect(mid(r, 0, 6000)).toBeLessThan(0.5);
  });

  it("兩小段的交界落在同一格：那一格不會漏掉", () => {
    const two: Unit[] = [{ id: 0, keepId: 0, startMs: 0, endMs: 9525 }, { id: 1, keepId: 0, startMs: 9525, endMs: a.durationMs }];
    expect(rideMean(rideOf(two, [0, 0], a, 20)!, 9400, 9650)).toBeCloseTo(16, 0);
  });

  it("逐段平衡已經補過的，只補還差的", () => {
    expect(mid(rideOf(units, units.map(() => 5), a, 20), 8000, 11_000)).toBeCloseTo(16, 0);
  });

  it("沒有零交越的舊分析檔：照音量補，不會壞掉", () => {
    expect(mid(rideOf(units, flat, { ...a, zx: null }, 20), 8000, 11_000)).toBeCloseTo(16, 0);
  });

  it("整段沒有人說話：不補", () => {
    const hush = sound([[10, -58, BREATH]]);
    expect(rideOf([{ id: 0, keepId: 0, startMs: 0, endMs: 10_000 }], [0], hush, 20)).toBeNull();
  });
});

describe("加進整集的音量曲線", () => {
  const ride = rideOf(units, flat, a, 20)!;
  const at = (line: { ms: number; db: number }[], ms: number) => {
    const i = line.findIndex((p) => p.ms > ms);
    const [p, q] = [line[Math.max(0, i - 1)], line[i < 0 ? line.length - 1 : i]];
    return p === q || q.ms === p.ms ? p.db : p.db + ((q.db - p.db) * (ms - p.ms)) / (q.ms - p.ms);
  };

  it("沒有要補：跟以前一模一樣", () => {
    const gains = units.map((u) => ({ ...u, gainDb: 3 }));
    expect(levelCurve({ gains, ride: null }, [keep(0, 0, 0, a.durationMs)])).toEqual([{ ms: 0, db: 3 }]);
  });

  it("跟逐段平衡的量加在一起；剪過之後落在成品的對應位置；平的地方不留多餘的點", () => {
    // 前 6 秒剪掉
    const ks = [keep(0, 6000, 0, a.durationMs - 6000)];
    const us = splitUnits(ks, [], 60_000);
    const line = levelCurve({ gains: us.map((u) => ({ ...u, gainDb: 3 })), ride }, ks);
    expect(at(line, 3500)).toBeCloseTo(19, 0);
    expect(at(line, 1000)).toBeCloseTo(3, 0);
    expect(line.length).toBeLessThan(60);
    expect(line.every((p, i) => !i || p.ms > line[i - 1].ms)).toBe(true);
  });
});

describe("壓縮器跟著放輕", () => {
  const LIM = { threshold: [-50, 0, 0.5], ratio: [1, 10, 0.5] } as const;
  const time = { attackMs: 10, releaseMs: 200 };

  it("補越多，臨界值越高、壓縮比越小，最後剩 3:1", () => {
    const got = [8.8, 11.6, 14.4, 17.2, 20].map((v) => easeOff({ threshold: -30.5, ratio: 10 }, v, LIM));
    for (let i = 1; i < got.length; i++) {
      expect(got[i].threshold).toBeGreaterThan(got[i - 1].threshold);
      expect(got[i].ratio).toBeLessThan(got[i - 1].ratio);
    }
    expect(got[4]).toEqual({ threshold: -20.5, ratio: 3 });
  });

  it("本來就壓得輕的不會變重", () => {
    expect(easeOff({ threshold: -20, ratio: 2 }, 20, LIM).ratio).toBe(2);
  });

  it("估差距時把補的量算進去：壓縮器關著也算", () => {
    const points = voiced(units, a);
    const up = squeezed(units, flat, a, null, points, rideOf(units, flat, a, 20));
    const quiet = points.findIndex((p) => p.sec === 11);
    expect(up[quiet]).toBeGreaterThan(12);
    expect(squeezed(units, flat, a, null, points)).toEqual(points.map(() => 0));
  });

  it("壓縮器轉到底還是比完全不壓平", () => {
    const points = voiced(units, a);
    const now = flattestDb(units, flat, a, points, time, LIM);
    expect(now).toBeGreaterThan(0);
    expect(now).toBeLessThan(16);
  });
});
