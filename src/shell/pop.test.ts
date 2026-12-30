// 最後更新：2026-12-31 01:36（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：AI 助手打開的彈簧：輕輕彈一下、時間到了要停好
import { describe, expect, it } from "vitest";
import { MORPH, springAt } from "./pop";

describe("打開的彈簧", () => {
  const all = Array.from({ length: MORPH.in.ms + 1 }, (_, ms) => springAt(ms));
  it("從 0 開始，只超過一點點，時間到了幾乎停在 1", () => {
    expect(all[0]).toBe(0);
    expect(Math.max(...all)).toBeGreaterThan(1.005);
    expect(Math.max(...all)).toBeLessThan(1.04);
    expect(Math.abs(all[MORPH.in.ms] - 1)).toBeLessThan(0.01);
  });
  it("內容開始淡入時，外框已經快到位", () => {
    expect(springAt(MORPH.show[0])).toBeGreaterThan(0.8);
  });
});
