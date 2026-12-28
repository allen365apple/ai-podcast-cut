// 最後更新：2026-12-29 05:13（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：新增：逐段平衡「大小聲可以差多少」的測試
import { describe, expect, it } from "vitest";
import { DEFAULT_GAIN_OPTIONS, planGains, spreadDb, type MeasuredUnit } from "./plan";

/** 每一段各在不同的保留段：不平滑、不限制相鄰差多少，只看差距怎麼算。 */
const units = (lufs: (number | null)[]): MeasuredUnit[] => lufs.map((v, i) => ({ id: i, keepId: i, startMs: i * 1000, endMs: i * 1000 + 900, lufs: v, peakDb: -40 }));
const gains = (lufs: (number | null)[], rangeDb: number) => planGains(units(lufs), { ...DEFAULT_GAIN_OPTIONS, targetLufs: -20, rangeDb }).map((g) => g.gainDb);
const after = (lufs: number[], rangeDb: number) => gains(lufs, rangeDb).map((g, i) => lufs[i] + g);

describe("大小聲可以差多少", () => {
  const talk = [-30, -25, -20, -15, -10];
  it("0：每一段都拉到一樣大聲（原本的做法）", () => {
    expect(gains(talk, 0)).toEqual([10, 5, 0, -5, -10]);
  });
  it("設 10：以中間那段為準上下各 5，超出去的才拉回來，裡面的不動", () => {
    expect(gains(talk, 10)).toEqual([5, 0, 0, 0, -5]);
    expect(spreadDb(after(talk, 10))).toBe(10);
  });
  it("設得比原本的差距還大：完全不動", () => {
    expect(gains(talk, 20)).toEqual([0, 0, 0, 0, 0]);
  });
  it("中間那段不在目標上：整體一起搬過去，差距照設定", () => {
    expect(after([-34, -30, -28], 4)).toEqual([-22, -20, -18]);
  });
  it("一段最多還是只補 12 dB；沒人說話的段落不動，也不拿來算中間值", () => {
    expect(gains([-50, -20, -18], 0)).toEqual([0, 0, -2]);
    expect(gains([-44, -30, -28], 4)).toEqual([12, 10, 10]);
    expect(gains([null, -60, -30, -25, -20], 0)).toEqual([0, 0, 10, 5, 0]);
    expect(gains([null, -60, -30, -25, -20], 10)).toEqual([0, 0, 5, 5, 5]);
  });
  it("同一段保留裡相鄰的小段，一次最多差 3 dB", () => {
    const u = units([-30, -10]).map((x) => ({ ...x, keepId: 0 }));
    const [a, b] = planGains(u, { ...DEFAULT_GAIN_OPTIONS, targetLufs: -20, rangeDb: 0 }).map((g) => g.gainDb);
    expect(Math.abs(a - b)).toBeLessThanOrEqual(3);
  });
});

describe("量大小聲差多少", () => {
  it("最大減最小；頭尾各 5% 特別的不算", () => {
    expect(spreadDb([-30, -25, -20, -15, -10])).toBe(20);
    const many = Array.from({ length: 101 }, (_, i) => -30 + i * 0.1);
    expect(spreadDb([...many, -80, 0])).toBeCloseTo(9.2, 1);
    expect(spreadDb([-20])).toBe(0);
    expect(spreadDb([])).toBe(0);
  });
});
