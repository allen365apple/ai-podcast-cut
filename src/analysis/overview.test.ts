// 最後更新：2026-12-26 03:20（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：時間改成剪完之後的時間
import { describe, expect, it } from "vitest";
import { makeAxis, type Axis } from "../timeline/axis";
import { editedBars, editedLine, msFromX, scrollTargetMs, viewportOf, xFromMs } from "./overview";

/** 原始 10 秒，剪掉 2–8 秒：剩 0–2 與 8–10。 */
const CUT: Axis = {
  keeps: [
    { id: 0, srcStartMs: 0, srcEndMs: 2000, outStartMs: 0, outEndMs: 2000, gainDb: 0 },
    { id: 1, srcStartMs: 8000, srcEndMs: 10_000, outStartMs: 2000, outEndMs: 4000, gainDb: 0 },
  ],
  durMs: 4000,
  srcMs: 10_000,
  rearranged: false,
};

describe("editedBars", () => {
  it("每根取區間最大值，不是平均", () => {
    const src = new Uint8Array(100);
    src[50] = 255;
    const bars = editedBars(src, makeAxis(null, 10_000), 10);
    expect(bars[5]).toBe(255);
    expect(bars.filter((b) => b > 0)).toHaveLength(1);
  });

  it("剪掉的聲音不算，後面的往前靠", () => {
    const src = new Uint8Array(100);
    src[50] = 255; // 5 秒，剪掉了
    src[85] = 200; // 8.5 秒 → 剪完是 2.5 秒
    expect([...editedBars(src, CUT, 8)]).toEqual([0, 0, 0, 0, 0, 200, 0, 0]);
  });

  it("資料比畫面粗時每根都有值，不會有空洞", () => {
    expect([...editedBars([10, 20, 30], makeAxis(null, 9000), 9)]).toEqual([10, 10, 10, 20, 20, 20, 30, 30, 30]);
  });

  it("沒有資料或沒有長度回全零", () => {
    expect([...editedBars(new Uint8Array(0), CUT, 4)]).toEqual([0, 0, 0, 0]);
    expect([...editedBars([1, 2], makeAxis(null, 0), 2)]).toEqual([0, 0]);
  });
});

describe("editedLine", () => {
  it("每個像素拿它對到的那一刻", () => {
    const line = Float32Array.from({ length: 10 }, (_, i) => -i);
    expect([...editedLine(line, CUT, 4)]).toEqual([-0, -1, -8, -9]);
  });
});

describe("座標換算", () => {
  it("x 與 ms 互為反函數", () => {
    for (const ms of [0, 1234, 500_000, 3_420_000]) {
      expect(msFromX(xFromMs(ms, 800, 3_420_000), 800, 3_420_000)).toBeCloseTo(ms, -1);
    }
  });

  it("超出範圍會被夾住", () => {
    expect(msFromX(-50, 800, 100_000)).toBe(0);
    expect(msFromX(9999, 800, 100_000)).toBe(100_000);
    expect(xFromMs(-1, 800, 100_000)).toBe(0);
    expect(xFromMs(999_999, 800, 100_000)).toBe(800);
  });

  it("時長 0 不會除以零", () => {
    expect(xFromMs(1000, 800, 0)).toBe(0);
    expect(msFromX(400, 0, 100_000)).toBe(0);
  });
});

describe("viewportOf", () => {
  const base = { durationMs: 3_420_000, stripWidth: 800, viewWidthPx: 1000 };

  it("整段適配時標成 full", () => {
    // 1000px 顯示 3420 秒 → 每秒 0.292px
    const v = viewportOf({ ...base, viewStartMs: 0, pxPerSec: 1000 / 3420 });
    expect(v.full).toBe(true);
    expect(v.w).toBeCloseTo(800, 0);
  });

  it("放大後視窗只佔一小塊", () => {
    const v = viewportOf({ ...base, viewStartMs: 600_000, pxPerSec: 50 });
    expect(v.full).toBe(false);
    expect(v.endMs - v.startMs).toBeCloseTo(20_000, -2); // 1000px / 50px每秒 = 20 秒
    expect(v.x).toBeCloseTo((600_000 / 3_420_000) * 800, 1);
  });

  it("視窗再小也畫得出來（至少 2px）", () => {
    const v = viewportOf({ ...base, viewStartMs: 0, pxPerSec: 5000 });
    expect(v.w).toBeGreaterThanOrEqual(2);
  });

  it("起點超過可捲範圍會被夾回去", () => {
    const v = viewportOf({ ...base, viewStartMs: 99_999_999, pxPerSec: 50 });
    expect(v.endMs).toBeCloseTo(3_420_000, -2);
    expect(v.startMs).toBeCloseTo(3_400_000, -2);
  });

  it("負的起點夾成 0", () => {
    expect(viewportOf({ ...base, viewStartMs: -5000, pxPerSec: 50 }).startMs).toBe(0);
  });
});

describe("scrollTargetMs", () => {
  const base = { stripWidth: 800, durationMs: 3_420_000, viewWidthPx: 1000, pxPerSec: 50 };

  it("點到的位置會落在視窗正中間", () => {
    const target = scrollTargetMs({ ...base, x: 400 }); // 正中間 = 1710 秒
    expect(target).toBeCloseTo(1_710_000 - 10_000, -2);
  });

  it("點最前面不會捲成負的", () => {
    expect(scrollTargetMs({ ...base, x: 0 })).toBe(0);
  });

  it("點最後面不會捲出結尾", () => {
    const target = scrollTargetMs({ ...base, x: 800 });
    expect(target).toBeCloseTo(3_420_000 - 20_000, -2);
  });
});
