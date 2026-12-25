// 最後更新：2026-12-26 03:20（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：時間軸改成片段：新增座標換算、波形、繪製與片段動作
import { describe, expect, it } from "vitest";
import type { LocalAnalysis } from "../analysis/peaks";
import { levelFor, peakIn, waveOf } from "./wave";

const N = 40_000;
const a = { pps: 200, mins: new Int8Array(N).fill(-20), maxs: new Int8Array(N).fill(20) } as unknown as LocalAnalysis;
a.maxs[12_345] = 100;
a.mins[30_001] = -90;

describe("波形摘要", () => {
  it("每一層都留得住最大聲的那一格", () => {
    const w = waveOf(a);
    expect(w.levels.length).toBeGreaterThan(3);
    const out: [number, number] = [0, 0];
    for (const l of w.levels) {
      peakIn(l, 0, N * 5, out);
      expect(out).toEqual([-90, 100]);
      peakIn(l, 12_345 * 5, 12_345 * 5 + 5, out);
      expect(out[1]).toBe(100);
    }
  });

  it("照縮放挑層：一個像素最多看五格", () => {
    const w = waveOf(a);
    expect(levelFor(w, 1).ms).toBe(5);
    expect(levelFor(w, 100).ms).toBe(80);
    expect(levelFor(w, 1e9)).toBe(w.levels[w.levels.length - 1]);
  });

  it("超出檔案範圍不會壞掉；小聲的檔案放大來畫", () => {
    const out: [number, number] = [0, 0];
    peakIn(waveOf(a).levels[0], -500, -400, out);
    expect(out).toEqual([-20, 20]);
    peakIn(waveOf(a).levels[0], 1e9, 2e9, out);
    expect(out).toEqual([-20, 20]);
    expect(waveOf(a).gain).toBe(4);
  });
});
