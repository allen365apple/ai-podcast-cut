// 最後更新：2026-12-26 04:39（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：跟隨播放的規則測試
import { describe, expect, it } from "vitest";
import { catchUp, followMove, FREE, grab, SETTLE_MS } from "./follow";

describe("followMove", () => {
  it("翻頁：整列看得到就不動，讀出畫面才翻", () => {
    expect(followMove("page", "full", false)).toBe("none");
    expect(followMove("page", "part", false)).toBe("page");
    expect(followMove("page", "out", false)).toBe("page");
  });
  it.each(["page", "center"] as const)("%s：點了看得到的那一列不動，跳到看不到的地方才帶過去", (mode) => {
    expect(followMove(mode, "full", true)).toBe("none");
    expect(followMove(mode, "part", true)).toBe("none");
    expect(followMove(mode, "out", true)).toBe("center");
  });
  it("置中照舊每一句都置中；關掉就不動", () => {
    expect(followMove("center", "full", false)).toBe("center");
    expect(followMove("off", "out", true)).toBe("none");
  });
});

describe("放手與接回", () => {
  it("只捲一點、正在播的那句還看得到：不會馬上被拉回去", () => {
    const h = grab(FREE, "scroll", 0);
    expect(catchUp(h, "full", 60_000).on).toBe(true);
  });
  it("往前捲、播放追上來：接著跟", () => {
    let h = grab(FREE, "scroll", 0);
    h = catchUp(h, "out", 1000);
    expect(h.on).toBe(true);
    expect(catchUp(h, "full", SETTLE_MS)).toEqual(FREE);
  });
  it("還在捲的時候經過正在播的那句：不算追上", () => {
    let h = catchUp(grab(FREE, "scroll", 0), "out", 1000);
    h = grab(h, "scroll", 5000);
    expect(catchUp(h, "full", 5000 + SETTLE_MS - 1).on).toBe(true);
  });
  it("選過字就不自動接回，之後再捲也一樣", () => {
    let h = catchUp(grab(grab(FREE, "pick", 0), "scroll", 10), "out", 1000);
    h = grab(h, "scroll", 1500);
    expect(catchUp(h, "full", 60_000).on).toBe(true);
  });
  it("接回之後重新開始算", () => {
    expect(grab(FREE, "scroll", 9)).toEqual({ on: true, picked: false, left: false, atMs: 9 });
  });
});
