// 最後更新：2026-12-26 03:20（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：時間軸改成片段：新增座標換算、波形、繪製與片段動作
import { describe, expect, it } from "vitest";
import type { Edl, KeepSegment } from "../analysis/edl/build";
import { clampEdge, clipAt, clipRanges, clipsBetween, edgeAt, EMPTY_AXIS, gapBeside, makeAxis, nextEdit, pickClips, snapToClip, solidRange, toOut, toSrc, withEdgeAt } from "./axis";

/** [來源起, 來源迄] 直接對接成一條。 */
function axisOf(srcMs: number, ...parts: [number, number][]) {
  let at = 0;
  const keeps: KeepSegment[] = parts.map(([s, e], id) => ({ id, srcStartMs: s, srcEndMs: e, outStartMs: at, outEndMs: (at += e - s), gainDb: 0 }));
  return makeAxis({ keeps, joins: [], removals: [], downgrades: [], rearranged: false, stats: { outMs: at } } as unknown as Edl, srcMs);
}

// 0–1000 留、1000–3000 剪、3000–4000 留、4000 切一刀、4000–6000 留、尾巴 6000–7000 剪
const a = axisOf(7000, [0, 1000], [3000, 4000], [4000, 6000]);

describe("時間軸座標", () => {
  it("來源與畫面時間互換", () => {
    expect(toOut(a, 500)).toBe(500);
    expect(toOut(a, 3500)).toBe(1500);
    expect(toOut(a, 5000)).toBe(3000);
    for (const out of [0, 500, 1500, 1999, 2500, 4000]) expect(toOut(a, toSrc(a, out))).toBe(out);
  });

  it("剪掉的地方收成一點，往前往後都可以靠", () => {
    expect(toOut(a, 2000)).toBe(1000);
    expect(toOut(a, 2000, "prev")).toBe(1000);
    expect(toOut(a, 6500)).toBe(4000);
    expect(toOut(axisOf(9000, [2000, 3000]), 100)).toBe(0);
  });

  it("正好在兩段之間算後一段的開頭", () => {
    expect(toSrc(a, 1000)).toBe(3000);
    expect(toSrc(a, 2000)).toBe(4000);
    expect(clipAt(a, 1000)).toBe(1);
  });

  it("留白裡沒有片段，播放位置算後一段開頭", () => {
    const g = { ...a, keeps: a.keeps.map((k, i) => (i ? { ...k, outStartMs: k.outStartMs + 500, outEndMs: k.outEndMs + 500 } : k)), durMs: 4500 };
    expect(clipAt(g, 1200)).toBe(-1);
    expect(toSrc(g, 1200)).toBe(3000);
  });

  it("沒有剪輯資料時整個檔案是一段；全部剪光時是空的", () => {
    expect(makeAxis(null, 5000).keeps).toHaveLength(1);
    expect(makeAxis(null, 0)).toEqual(EMPTY_AXIS);
    const none = axisOf(5000);
    expect([toOut(none, 100), toSrc(none, 100), clipAt(none, 0), nextEdit(none, 0, 1)]).toEqual([0, 0, -1, 0]);
    expect(clipsBetween(none, 0, 100)).toEqual([0, 0]);
  });

  it("只挑畫面上看得到的片段", () => {
    expect(clipsBetween(a, 0, 500)).toEqual([0, 1]);
    expect(clipsBetween(a, 1200, 1800)).toEqual([1, 2]);
    expect(clipsBetween(a, 0, 9999)).toEqual([0, 3]);
    expect(clipsBetween(a, 5000, 6000)).toEqual([3, 3]);
  });
});

describe("選取片段", () => {
  it("記來源範圍，剪過之後還認得同一段", () => {
    const sel = clipRanges(a, [2]);
    expect(sel).toEqual([{ startMs: 4000, endMs: 6000 }]);
    // 第一段被剪掉，編號往前移了一格
    expect(pickClips(axisOf(7000, [3000, 4000], [4000, 6000]), sel)).toEqual([1]);
    // 自己被修短
    expect(pickClips(axisOf(7000, [0, 1000], [3000, 4000], [4800, 6000]), sel)).toEqual([2]);
    // 被剪掉就不在了
    expect(pickClips(axisOf(7000, [0, 1000], [3000, 4000]), sel)).toEqual([]);
  });

  it("相鄰的併起來；跳著選的不是一整段", () => {
    expect(clipRanges(a, [2, 1])).toEqual([{ startMs: 3000, endMs: 6000 }]);
    expect(solidRange(a, [0, 1])).toEqual({ startMs: 0, endMs: 4000 });
    expect(solidRange(a, [0, 2])).toBeNull();
    expect(pickClips(a, clipRanges(a, [0, 2]))).toEqual([0, 2]);
  });
});

describe("修剪邊緣", () => {
  it("靠近邊緣才算，太窄的片段不給修", () => {
    expect(edgeAt(a, 1002, 1)).toEqual({ clip: 1, side: "head" });
    expect(edgeAt(a, 996, 1)).toEqual({ clip: 0, side: "tail" });
    expect(edgeAt(a, 500, 1)).toBeNull();
    expect(edgeAt(a, 4005, 1)).toEqual({ clip: 2, side: "tail" });
    expect(edgeAt(a, 1002, 0.02)).toBeNull();
  });

  it("往外最多把剪掉的放回來，切開的地方往外拉不動", () => {
    expect(gapBeside(a, { clip: 1, side: "head" })).toEqual({ startMs: 1000, endMs: 3000 });
    expect(clampEdge(a, { clip: 1, side: "head" }, 0)).toBe(1000);
    expect(clampEdge(a, { clip: 2, side: "head" }, 3500)).toBe(4000);
    expect(clampEdge(a, { clip: 2, side: "tail" }, 9999)).toBe(7000);
    expect(clampEdge(a, { clip: 0, side: "tail" }, -500)).toBe(100);
  });

  it("修開頭：這一段從原位變短，後面跟著往前", () => {
    const d = withEdgeAt(a, { clip: 1, side: "head" }, 3400);
    expect(d.keeps[1]).toMatchObject({ srcStartMs: 3400, outStartMs: 1000, outEndMs: 1600 });
    expect(d.keeps[2]).toMatchObject({ outStartMs: 1600, outEndMs: 3600 });
    expect(d.durMs).toBe(3600);
  });

  it("把結尾往外拉：放回來的變長", () => {
    const d = withEdgeAt(a, { clip: 0, side: "tail" }, 1500);
    expect(d.keeps[0]).toMatchObject({ srcEndMs: 1500, outEndMs: 1500 });
    expect(d.keeps[1].outStartMs).toBe(1500);
    expect(d.durMs).toBe(4500);
  });
});

describe("找位置", () => {
  it("貼到最近的片段邊緣", () => {
    expect(snapToClip(a, 1040, 50)).toBe(1000);
    expect(snapToClip(a, 1980, 50)).toBe(2000);
    expect(snapToClip(a, 1500, 50)).toBe(1500);
  });

  it("上一刀 / 下一刀", () => {
    expect(nextEdit(a, 0, 1)).toBe(1000);
    expect(nextEdit(a, 1000, 1)).toBe(2000);
    expect(nextEdit(a, 2500, 1)).toBe(4000);
    expect(nextEdit(a, 2000, -1)).toBe(1000);
    expect(nextEdit(a, 900, -1)).toBe(0);
  });
});
