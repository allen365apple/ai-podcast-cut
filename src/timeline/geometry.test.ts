// 最後更新：2026-12-26 05:45（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增測試
import { describe, expect, it } from "vitest";
import type { Clip, Timeline } from "../tracks/model";
import { clipsIn, fadeDots, hitAt, layoutRows, MIN_ROW_H, rowAt, snapBy, snapPoints } from "./geometry";

const c = (id: string, inMs: number, outMs: number, startMs: number): Clip => ({ id, mediaId: "m", inMs, outMs, startMs });
/** 主軌 a 0–1000、b 1000–2000（相連）、d 3000–4000；第二軌 x 500–1500。0.1 px / ms → 每段 100 px。 */
const tl: Timeline = {
  autoJoin: false,
  tracks: [
    { id: "main", kind: "main", clips: [c("a", 0, 1000, 0), c("b", 5000, 6000, 1000), c("d", 7000, 8000, 3000)] },
    { id: "t", kind: "audio", clips: [c("x", 0, 1000, 500)] },
  ],
};
const PX = 0.1;
const { rows } = layoutRows(tl.tracks, 200, {});
const at = (ms: number, y = 10, solo: string | null = null, t = tl) => {
  const h = hitAt(t, rows, ms, y, PX, solo);
  return [h.clip?.id ?? null, h.grip];
};

describe("layoutRows", () => {
  it("主軌吃剩下的高度，下面留一點空", () => {
    expect(rows).toEqual([{ id: "main", top: 0, h: 124 }, { id: "t", top: 124, h: 58 }]);
  });
  it("放不下就往下長；太小的高度會被夾住", () => {
    const r = layoutRows(tl.tracks, 60, { t: 5 });
    expect(r.rows[1].h).toBe(MIN_ROW_H);
    expect(r.height).toBeGreaterThan(60);
  });
  it("rowAt：上面 -1、下面是軌數", () => {
    expect([-1, 0, 123, 124, 500].map((y) => rowAt(rows, y))).toEqual([-1, 0, 0, 1, 2]);
  });
});

describe("滑鼠指著什麼", () => {
  it("中間是片段，空白是空白", () => {
    expect(at(500)).toEqual(["a", null]);
    expect(hitAt(tl, rows, 2500, 10, PX, null).gap).toEqual({ startMs: 2000, endMs: 3000 });
    expect(at(500, 500)).toEqual([null, null]);
  });
  it("相連的地方：正中間拉接縫，旁邊拉各自的邊", () => {
    expect(at(1010)).toEqual(["a", "roll"]);
    expect(at(1060)).toEqual(["b", "head"]);
    expect(at(940)).toEqual(["a", "tail"]);
  });
  it("旁邊是空白：外面一點點也抓得到", () => {
    expect(at(2030)).toEqual(["b", "tail"]);
    expect(at(2970)).toEqual(["d", "head"]);
    expect(at(2100)).toEqual([null, null]);
  });
  it("淡化圓點只有單獨選著的那一段才有，而且在底部", () => {
    expect(at(1100, 115, "b")).toEqual(["b", "fadeIn"]);
    expect(at(1900, 115, "b")).toEqual(["b", "fadeOut"]);
    expect(at(1100, 40, "b")).toEqual(["b", "head"]);
    expect(fadeDots(c("z", 0, 300, 0), PX)).toBeNull();
  });
  it("鎖住的軌道抓不到邊", () => {
    const locked = { ...tl, tracks: [{ ...tl.tracks[0], locked: true }, tl.tracks[1]] };
    expect(at(1010, 10, null, locked)).toEqual(["b", null]);
  });
});

it("框選：碰到的都算，鎖住的不算", () => {
  expect(clipsIn(tl, rows, [1500, 900], [150, 5])).toEqual(["a", "b", "x"]);
  expect(clipsIn(tl, rows, [900, 1500], [130, 150])).toEqual(["x"]);
});

describe("磁吸", () => {
  const points = snapPoints(tl, (x) => x.id === "x", [1700]);
  it("片段的頭尾、開頭、播放線都能貼，正在動的不算", () => {
    expect(points).toEqual([0, 0, 1000, 1000, 1700, 2000, 3000, 4000]);
  });
  it("挑最近的；太遠就不貼", () => {
    expect(snapBy(points, [1690, 2950], 60)).toEqual({ by: 10, at: 1700 });
    expect(snapBy(points, [2500], 60)).toBeNull();
    expect(snapBy([], [5], 60)).toBeNull();
  });
});
