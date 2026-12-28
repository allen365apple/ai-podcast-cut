// 最後更新：2026-12-29 06:28（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：中段的判定、只捲一點也會接回的測試
import { describe, expect, it } from "vitest";
import { BAND_BOTTOM, BAND_TOP, catchUp, followMove, FREE, grab, seenOf, SETTLE_MS } from "./follow";

describe("這一句在視窗的哪一帶", () => {
  const box = { top: 100, bottom: 600 };
  const row = (top: number, h = 40) => ({ top, bottom: top + h });
  it("中段：離上緣一成、離下緣三成之間", () => {
    expect(seenOf(row(100 + 500 * BAND_TOP), box)).toBe("mid");
    expect(seenOf(row(600 - 500 * BAND_BOTTOM - 40), box)).toBe("mid");
  });
  it("整句看得到但貼著天地：算邊緣", () => {
    expect(seenOf(row(104), box)).toBe("edge");
    expect(seenOf(row(600 - 500 * BAND_BOTTOM - 39), box)).toBe("edge");
    expect(seenOf(row(560), box)).toBe("edge");
  });
  it("露一半、看不到", () => {
    expect(seenOf(row(80), box)).toBe("part");
    expect(seenOf(row(590), box)).toBe("part");
    expect(seenOf(row(40), box)).toBe("out");
    expect(seenOf(row(600), box)).toBe("out");
  });
  it("視窗太矮或這一句太長、放不進中段：整句看得到就算在中段", () => {
    expect(seenOf(row(110, 320), box)).toBe("mid");
    expect(seenOf({ top: 5, bottom: 45 }, { top: 0, bottom: 60 })).toBe("mid");
  });
  it("翻頁之後落在五分之一的地方，那裡要算中段（不然每一句都會再翻）", () => {
    for (const h of [20, 60, 120, 240]) expect(seenOf(row(100 + (500 - h) / 5, h), box)).toBe("mid");
  });
});

describe("followMove", () => {
  it("翻頁：還在中段就不動，快到天地、讀出畫面就翻", () => {
    expect(followMove("page", "mid", false)).toBe("none");
    expect(followMove("page", "edge", false)).toBe("page");
    expect(followMove("page", "part", false)).toBe("page");
    expect(followMove("page", "out", false)).toBe("page");
  });
  it.each(["page", "center"] as const)("%s：點了看得到的那一列不動，跳到看不到的地方才帶過去", (mode) => {
    expect(followMove(mode, "mid", true)).toBe("none");
    expect(followMove(mode, "edge", true)).toBe("none");
    expect(followMove(mode, "part", true)).toBe("none");
    expect(followMove(mode, "out", true)).toBe("center");
  });
  it("置中照舊每一句都置中；關掉就不動", () => {
    expect(followMove("center", "mid", false)).toBe("center");
    expect(followMove("off", "out", true)).toBe("none");
  });
});

describe("放手與接回", () => {
  // 以前是「沒離開過畫面就永遠不接回」：稍微捲一下，播放一路往下走，逐字稿就再也不跟了
  it("只捲一點、正在播的那句還看得到：手還在動不拉回去，停夠久了就接著跟", () => {
    const h = grab(FREE, "scroll", 0);
    expect(catchUp(h, "edge", SETTLE_MS - 1).on).toBe(true);
    expect(catchUp(h, "edge", SETTLE_MS)).toEqual(FREE);
    expect(catchUp(h, "part", SETTLE_MS)).toEqual(FREE);
  });
  it("捲到看不到的地方：留在那裡，等多久都不拉回去", () => {
    const h = grab(FREE, "scroll", 0);
    expect(catchUp(h, "out", 600_000)).toBe(h);
  });
  it("往前捲、播放追上來：接著跟", () => {
    let h = grab(FREE, "scroll", 0);
    h = catchUp(h, "out", 1000);
    expect(h.on).toBe(true);
    expect(catchUp(h, "mid", SETTLE_MS)).toEqual(FREE);
  });
  it("還在捲的時候經過正在播的那句：不算追上", () => {
    let h = catchUp(grab(FREE, "scroll", 0), "out", 1000);
    h = grab(h, "scroll", 5000);
    expect(catchUp(h, "mid", 5000 + SETTLE_MS - 1).on).toBe(true);
  });
  it("選過字就不自動接回，之後再捲也一樣", () => {
    let h = catchUp(grab(grab(FREE, "pick", 0), "scroll", 10), "out", 1000);
    h = grab(h, "scroll", 1500);
    expect(catchUp(h, "mid", 60_000).on).toBe(true);
  });
  it("接回之後重新開始算", () => {
    expect(grab(FREE, "scroll", 9)).toEqual({ on: true, picked: false, atMs: 9 });
  });
});
