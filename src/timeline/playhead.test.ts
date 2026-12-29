// 最後更新：2026-12-26 03:20（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：拿掉舊波形元件用的程式
import { describe, expect, it } from "vitest";
import { isVisibleX, pageScroll } from "./playhead";

describe("isVisibleX", () => {
  it("含邊界（pad）", () => {
    expect(isVisibleX(-2, 800)).toBe(true);
    expect(isVisibleX(-3, 800)).toBe(false);
    expect(isVisibleX(802, 800)).toBe(true);
    expect(isVisibleX(803, 800)).toBe(false);
  });
});

describe("pageScroll", () => {
  const W = 800;

  it("線還沒到右緣就不捲（不會每幀寫 setScroll）", () => {
    expect(pageScroll(400, W, 0, 5000)).toBeNull();
    expect(pageScroll(W * 0.88, W, 0, 5000)).toBeNull();
  });

  it("越過 88% 就往前翻 80% 一頁", () => {
    expect(pageScroll(W * 0.9, W, 0, 5000)).toBeCloseTo(640, 6);
  });

  it("翻頁不會超過內容尾端", () => {
    expect(pageScroll(W * 0.95, W, 4900, 5000)).toBe(5000);
    // 已經在底了 → 不再回報捲動
    expect(pageScroll(W * 0.95, W, 5000, 5000)).toBeNull();
  });

  it("往回 seek 出左邊界 → 把線帶回左側 1/8 處", () => {
    const next = pageScroll(-300, W, 1000, 5000);
    expect(next).toBeCloseTo(1000 - 300 - 100, 6);
    expect(next).toBeGreaterThanOrEqual(0);
  });

  it("捲不到負數", () => {
    expect(pageScroll(-300, W, 50, 5000)).toBe(0);
  });

  it("寬度為 0（面板收起 / 尚未量到）時不動作", () => {
    expect(pageScroll(10, 0, 0, 5000)).toBeNull();
  });
});
