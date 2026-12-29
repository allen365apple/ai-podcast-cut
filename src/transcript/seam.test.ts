// 最後更新：2026-12-28 11:51（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：加上哪一刀可以微調的測試
import { describe, expect, it } from "vitest";
import { derive } from "../tracks/derive";
import type { Clip } from "../tracks/model";
import { hearRange, seamOf } from "./seam";

/** 主錄音 60 秒，依序放這幾段（來源時間）。 */
function make(...parts: [number, number][]) {
  let at = 0;
  const clips = parts.map(([inMs, outMs], i): Clip => {
    const c = { id: `c${i}`, mediaId: "m", inMs, outMs, startMs: at };
    at += outMs - inMs;
    return c;
  });
  return derive({ autoJoin: true, tracks: [{ id: "main", kind: "main", clips }] }, "m", 60_000);
}
const run = (startMs: number, endMs: number) => ({ startMs, endMs });

describe("聽接起來的樣子", () => {
  it("接點前後各 2 秒；字的前後多剪的停頓也算在裡面", () => {
    expect(hearRange(make([0, 9960], [12_060, 60_000]), run(10_000, 12_000))).toEqual({ atMs: 9960, startMs: 7960, endMs: 11_960 });
  });
  it("從頭剪、剪到尾：只播有聲音的那一邊", () => {
    expect(hearRange(make([5000, 60_000]), run(0, 5000))).toEqual({ atMs: 0, startMs: 0, endMs: 2000 });
    expect(hearRange(make([0, 50_000]), run(50_000, 60_000))).toEqual({ atMs: 50_000, startMs: 48_000, endMs: 50_000 });
  });
  it("中間留了一小段沒字的聲音：連著播完", () => {
    expect(hearRange(make([0, 10_000], [12_000, 13_000], [15_000, 60_000]), run(10_000, 15_000))).toEqual({ atMs: 10_000, startMs: 8000, endMs: 13_000 });
  });
  it("後面那段被搬走了：只播剪的那一點前後", () => {
    expect(hearRange(make([20_000, 60_000], [0, 10_000]), run(10_000, 20_000))).toEqual({ atMs: 50_000, startMs: 48_000, endMs: 50_000 });
    expect(hearRange(make([0, 10_000], [30_000, 60_000], [20_000, 30_000]), run(10_000, 20_000))).toEqual({ atMs: 10_000, startMs: 8000, endMs: 12_000 });
  });
});

describe("哪一刀可以微調", () => {
  it("只有一塊、前後真的接在一起才能調", () => {
    expect(seamOf(make([0, 9960], [12_060, 60_000]), run(10_000, 12_000))).toMatchObject({ cut: { startMs: 9960, endMs: 12_060 }, left: "c0", right: "c1" });
    // 從頭剪、中間留了一段、後面那段搬走了
    expect(seamOf(make([5000, 60_000]), run(0, 5000))).toBeNull();
    expect(seamOf(make([0, 10_000], [12_000, 13_000], [15_000, 60_000]), run(10_000, 15_000))).toBeNull();
    expect(seamOf(make([20_000, 60_000], [0, 10_000]), run(10_000, 20_000))).toBeNull();
  });
});
