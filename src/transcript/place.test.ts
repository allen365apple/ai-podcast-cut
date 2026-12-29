// 最後更新：2026-12-29 18:19（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：選字後的小工具列放哪裡
import { describe, expect, it } from "vitest";
import { placeBar, type Box } from "./place";

const view: Box = { left: 0, top: 0, right: 600, bottom: 400 };
/** 第 n 行，從 100 寫到 right。字高 18、行距 32。 */
const line = (n: number, right: number): Box => ({ left: 100, top: 100 + n * 32, right, bottom: 118 + n * 32 });
const word = (n: number, left: number): Box => ({ left, top: 100 + n * 32, right: left + 20, bottom: 118 + n * 32 });
const put = (first: Box, last: Box, taken: Box[], v = view) => {
  const at = placeBar({ first, last, taken, view: v, lineH: 32, w: 140, h: 28 });
  return { ...at, covers: taken.some((b) => b.left < at.left + 140 && b.right > at.left && b.top < at.top + 28 && b.bottom > at.top) };
};

describe("選字後的小工具列", () => {
  it("下面沒有字：對齊最後一個字，放在下面", () => {
    expect(put(word(0, 200), word(0, 400), [line(0, 580)])).toEqual({ left: 280, top: 124, covers: false });
  });
  it("選到一行的結尾、下一行是滿的：放在同一行右邊", () => {
    expect(put(word(0, 200), word(0, 380), [line(0, 400), line(1, 580)])).toEqual({ left: 406, top: 95, covers: false });
  });
  it("下一行比較短：往右挪到它寫完的地方", () => {
    expect(put(word(0, 200), word(0, 400), [line(-1, 580), line(0, 580), line(1, 320)])).toEqual({ left: 326, top: 124, covers: false });
  });
  it("第一行上面空著：放上面", () => {
    expect(put(word(0, 200), word(0, 400), [line(0, 580), line(1, 580), line(2, 580), line(3, 580)])).toEqual({ left: 200, top: 66, covers: false });
  });
  it("前後都是滿滿的字：還是放在最後一個字下面", () => {
    const all = [-2, -1, 0, 1, 2, 3, 4].map((n) => line(n, 590));
    expect(put(word(0, 200), word(0, 400), all)).toMatchObject({ left: 280, top: 124 });
  });
  it("最後一行貼著底、上面也滿：放到那一行上面", () => {
    const at = put(word(0, 200), word(0, 400), [-2, -1, 0].map((n) => line(n, 590)), { ...view, bottom: 130 });
    expect(at).toMatchObject({ left: 280, top: 66 });
  });
  it("不會跑出左右邊", () => {
    expect(put(word(0, 100), word(0, 100), [line(-1, 590), line(0, 590)], { ...view, left: 8 }).left).toBe(8);
  });
});
