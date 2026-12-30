// 最後更新：2026-12-31 03:33（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：補上第一輪測試修正的測試
import { describe, expect, it } from "vitest";
import type { Word } from "../analysis/types";
import { derive, outRuns, outSpan, outStart, srcRanges, toOut, toSrc } from "./derive";
import { newTimeline, type Clip, type Timeline } from "./model";
import { cutSource, setClip, setTrack } from "./ops";

const words = Array.from({ length: 10 }, (_, i) => ({ id: i, startMs: i * 1000, endMs: i * 1000 + 800, text: "字", prob: 1 }) as unknown as Word);
const cutAt = (...rs: [number, number][]) => cutSource(newTimeline("m", 10_000), "m", rs.map(([startMs, endMs]) => ({ startMs, endMs })));
const d = (tl: Timeline) => derive(tl, "m", 10_000, words);

describe("derive", () => {
  it("沒剪過：一段、沒有剪掉的", () => {
    const x = d(newTimeline("m", 10_000));
    expect(x.keeps).toHaveLength(1);
    expect(x).toMatchObject({ cuts: [], outMs: 10_000, keptMs: 10_000, srcMs: 10_000 });
  });

  it("剪掉兩段：留下三段，剪掉的字列得出來", () => {
    const x = d(cutAt([1000, 3000], [9000, 10_000]));
    expect(x.keeps.map((k) => [k.srcStartMs, k.srcEndMs, k.outStartMs])).toEqual([[0, 1000, 0], [3000, 9000, 1000]]);
    expect(x.cuts.map((c) => [c.startMs, c.endMs, c.wordIds])).toEqual([[1000, 3000, [1, 2]], [9000, 10_000, [9]]]);
    expect(x.outMs).toBe(7000);
  });

  it("靜音的片段聽不到，但沒有被剪掉", () => {
    const tl = cutAt([1000, 3000]);
    const x = d(setClip(tl, [tl.tracks[0].clips[0].id], { muted: true }));
    expect(x.keeps).toHaveLength(1);
    expect(x.cuts).toHaveLength(1);
  });

  it("主軌整條靜音只是不出聲：位置、長度都還在；別條軌疊著的一份靜音就不算", () => {
    const x = d(cutAt([1000, 3000]));
    const off = d(setTrack(cutAt([1000, 3000]), "main", { muted: true }));
    expect(off.keeps.map((k) => [k.srcStartMs, k.outStartMs])).toEqual(x.keeps.map((k) => [k.srcStartMs, k.outStartMs]));
    expect(toOut(off, 5000)).toBe(3000);
  });

  it("搬過的一段：分成幾塊、在哪裡開始、框起來不會包到別人", () => {
    const c = (id: string, inMs: number, outMs: number, startMs: number): Clip => ({ id, mediaId: "m", inMs, outMs, startMs });
    // 4–6 秒搬到最前面，帶著 6 秒之後的一點點尾巴
    const x = d({ autoJoin: true, tracks: [{ id: "main", kind: "main", clips: [c("b", 4000, 6200, 0), c("a", 0, 4000, 2200), c("z", 6200, 10_000, 6200)] }] });
    expect(outRuns(x, { startMs: 0, endMs: 10_000 })).toEqual([{ startMs: 0, endMs: 10_000 }]);
    expect(outRuns(x, { startMs: 6000, endMs: 10_000 })).toEqual([{ startMs: 2000, endMs: 2200 }, { startMs: 6200, endMs: 10_000 }]);
    expect(outStart(x, { startMs: 6000, endMs: 10_000 })).toBe(6200);
    expect(outSpan(x, { startMs: 6000, endMs: 10_000 })).toEqual({ startMs: 6200, endMs: 10_000 });
    expect(outSpan(x, { startMs: 3000, endMs: 5000 })).toEqual({ startMs: 0, endMs: 1000 });
    expect(outSpan(d(cutAt([1000, 3000])), { startMs: 1000, endMs: 3000 })).toBeNull();
  });

  it("搬到其他軌的也算還留著", () => {
    const main: Clip[] = [{ id: "a", mediaId: "m", inMs: 0, outMs: 5000, startMs: 0 }];
    const x = d({ autoJoin: true, tracks: [{ id: "main", kind: "main", clips: main }, { id: "t", kind: "audio", clips: [{ id: "b", mediaId: "m", inMs: 5000, outMs: 10_000, startMs: 2000 }] }] });
    expect(x.cuts).toEqual([]);
    expect(x.outMs).toBe(7000);
    expect(toOut(x, 6000)).toBe(3000);
    // 兩軌同時有聲音時，主軌優先
    expect(toSrc(x, 3000)).toBe(3000);
    expect(toSrc(x, 6000)).toBe(9000);
  });
});

describe("來源時間 ↔ 成品時間", () => {
  const x = d(cutAt([1000, 3000], [6000, 7000]));
  it("留著的一對一；剪掉的往後或往前靠", () => {
    expect([0, 999, 3000, 5999, 7000].map((ms) => toOut(x, ms))).toEqual([0, 999, 1000, 3999, 4000]);
    expect(toOut(x, 2000)).toBe(1000);
    expect(toOut(x, 6500, "prev")).toBe(4000);
    expect(toOut(x, 99_999)).toBe(7000);
  });
  it("每一毫秒來回都對得上", () => {
    for (let ms = 0; ms < x.outMs; ms += 37) expect(toOut(x, toSrc(x, ms))).toBe(ms);
  });
  it("成品的一段對應到來源的哪幾段；只是切開的併成一段", () => {
    expect(srcRanges(x, { startMs: 500, endMs: 1500 })).toEqual([{ startMs: 500, endMs: 1000 }, { startMs: 3000, endMs: 3500 }]);
  });
  it("同一段放了兩次：認主軌先出現的那一次", () => {
    const twice: Clip[] = [{ id: "a", mediaId: "m", inMs: 0, outMs: 1000, startMs: 0 }, { id: "b", mediaId: "m", inMs: 0, outMs: 1000, startMs: 1000 }];
    const y = d({ autoJoin: true, tracks: [{ id: "main", kind: "main", clips: twice }] });
    expect(toOut(y, 500)).toBe(500);
    expect(toSrc(y, 1500)).toBe(500);
  });
});
