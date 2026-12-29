// 最後更新：2026-12-28 18:22（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：測試改成每次加 0.5 倍、5 倍後回 1 倍
import { describe, expect, it } from "vitest";
import { nextShuttle, shuttleLabel, SHUTTLE_STOPPED, type ShuttleState } from "./shuttle";

const press = (start: ShuttleState, keys: ("J" | "K" | "L")[], opts?: { slow?: boolean }) => keys.reduce((s, k) => nextShuttle(s, k, opts), start);

describe("nextShuttle", () => {
  const times = (k: "J" | "L", n: number) => Array.from({ length: n }, () => k);

  it("L 連按 → 順向 1x / 1.5x / 2x …，一次加 0.5，到 5x", () => {
    expect(press(SHUTTLE_STOPPED, ["L"])).toEqual({ dir: 1, rate: 1 });
    expect(press(SHUTTLE_STOPPED, ["L", "L"])).toEqual({ dir: 1, rate: 1.5 });
    expect(press(SHUTTLE_STOPPED, ["L", "L", "L"])).toEqual({ dir: 1, rate: 2 });
    expect(press(SHUTTLE_STOPPED, times("L", 4))).toEqual({ dir: 1, rate: 2.5 });
    expect(press(SHUTTLE_STOPPED, times("L", 9))).toEqual({ dir: 1, rate: 5 });
  });

  it("到 5x 再按 L 回到 1x，再按又從 1.5x 往上", () => {
    expect(press(SHUTTLE_STOPPED, times("L", 10))).toEqual({ dir: 1, rate: 1 });
    expect(press(SHUTTLE_STOPPED, times("L", 11))).toEqual({ dir: 1, rate: 1.5 });
  });

  it("J 連按 → 倒退也是一次加 0.5，到 5x 再按回到 1x", () => {
    expect(press(SHUTTLE_STOPPED, ["J"])).toEqual({ dir: -1, rate: 1 });
    expect(press(SHUTTLE_STOPPED, ["J", "J"])).toEqual({ dir: -1, rate: 1.5 });
    expect(press(SHUTTLE_STOPPED, times("J", 9))).toEqual({ dir: -1, rate: 5 });
    expect(press(SHUTTLE_STOPPED, times("J", 10))).toEqual({ dir: -1, rate: 1 });
  });

  it("J 與 L 互相抵銷 —— 衝過頭反手點一下是降速，不是立刻倒帶", () => {
    const fast = press(SHUTTLE_STOPPED, ["L", "L", "L"]); // 順向 2x
    expect(nextShuttle(fast, "J")).toEqual({ dir: 1, rate: 1.5 });
    expect(press(fast, ["J", "J"])).toEqual({ dir: 1, rate: 1 });
    expect(press(fast, ["J", "J", "J"])).toEqual(SHUTTLE_STOPPED);
    expect(press(fast, ["J", "J", "J", "J"])).toEqual({ dir: -1, rate: 1 });
  });

  it("正常播放用的是別的速度（例如 1.25x）→ 按 L 接到上面最近的一格", () => {
    expect(nextShuttle({ dir: 1, rate: 1.25 }, "L")).toEqual({ dir: 1, rate: 1.5 });
    expect(nextShuttle({ dir: 1, rate: 2 }, "L")).toEqual({ dir: 1, rate: 2.5 });
  });

  it("K 一律停", () => {
    expect(nextShuttle({ dir: 1, rate: 4 }, "K")).toEqual(SHUTTLE_STOPPED);
    expect(nextShuttle({ dir: -1, rate: 2 }, "K")).toEqual(SHUTTLE_STOPPED);
    expect(nextShuttle(SHUTTLE_STOPPED, "K")).toEqual(SHUTTLE_STOPPED);
  });

  it("按住 K 再點 J / L → 慢速 0.5x", () => {
    expect(nextShuttle(SHUTTLE_STOPPED, "L", { slow: true })).toEqual({ dir: 1, rate: 0.5 });
    expect(nextShuttle({ dir: 1, rate: 4 }, "J", { slow: true })).toEqual({ dir: -1, rate: 0.5 });
  });

  it("從慢速再按一次會回到整數格", () => {
    expect(nextShuttle({ dir: 1, rate: 0.5 }, "L")).toEqual({ dir: 1, rate: 1 });
    expect(nextShuttle({ dir: 1, rate: 0.5 }, "J")).toEqual(SHUTTLE_STOPPED);
    expect(nextShuttle({ dir: -1, rate: 0.5 }, "J")).toEqual({ dir: -1, rate: 1 });
  });
});

describe("shuttleLabel", () => {
  it("停的時候不顯示", () => {
    expect(shuttleLabel(SHUTTLE_STOPPED)).toBe("");
  });

  it("方向與速率都看得到", () => {
    expect(shuttleLabel({ dir: 1, rate: 2 })).toBe("▶▶ 2x");
    expect(shuttleLabel({ dir: 1, rate: 2.5 })).toBe("▶▶ 2.5x");
    expect(shuttleLabel({ dir: -1, rate: 4 })).toBe("◀◀ 4x");
  });

});
