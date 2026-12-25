// 最後更新：2026-12-26 05:45（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增測試
import { describe, expect, it } from "vitest";
import { BLOCK, Feeder } from "./feed";
import type { MixClip } from "./mix";
import type { ReadPcm } from "./render";
import type { Block } from "./worklet";

const LEN = 48_000;
const clip: MixClip = { path: "a", src: 0, out: 0, len: LEN, gain_db: 0, fade_in: 0, fade_out: 0, linear_in: true, linear_out: true, points: [], bed: false };
/** 每一格的值就是它在來源的位置（除以總長）。 */
const ramp: ReadPcm = (_p, at, n, l, r) => {
  for (let i = 0; i < n; i++) l[i] = r[i] = (at + i) / LEN;
  return true;
};
function drain(f: Feeder): Block[] {
  const out: Block[] = [];
  for (let b = f.next(); b; b = f.next()) out.push(b);
  return out;
}

describe("Feeder", () => {
  it("1 倍：跟混音一模一樣，播到底就停", () => {
    const f = new Feeder([clip], 1000, LEN, 1, 1, ramp);
    const list = drain(f);
    expect(f.done).toBe(true);
    expect(list.reduce((n, b) => n + b.l.length, 0)).toBe(LEN - 1000);
    expect(list[0]).toMatchObject({ pos: 1000, step: 1 });
    expect(list[1].pos).toBe(1000 + BLOCK);
    expect(list[1].l[0]).toBeCloseTo((1000 + BLOCK) / LEN, 6);
    // 最後 5 毫秒淡掉
    expect(list[list.length - 1].l.slice(-1)[0]).toBe(0);
  });

  it("倒著播：從後往前讀", () => {
    const f = new Feeder([clip], 20_000, 0, 1, -1, ramp);
    const list = drain(f);
    expect(list.reduce((n, b) => n + b.l.length, 0)).toBe(20_000);
    expect(list[0].l[0]).toBeCloseTo(19_999 / LEN, 5);
    expect(list[0].l[1]).toBeLessThan(list[0].l[0]);
    expect(list[1]).toMatchObject({ pos: 20_000 - BLOCK, step: -1 });
  });

  it("2 倍、4 倍：花的時間是二分之一、四分之一", () => {
    for (const rate of [2, 4]) {
      const list = drain(new Feeder([clip], 0, LEN, rate, 1, ramp));
      expect(list.reduce((n, b) => n + b.l.length, 0)).toBe(LEN / rate);
      expect(list[1].pos).toBe(BLOCK * rate);
    }
  });

  it("聲音還沒讀到：回 null 但不算結束，讀到了從同一個地方接著來", () => {
    let ready = false;
    const f = new Feeder([clip], 0, LEN, 2, 1, (...a) => ready && ramp(...a));
    expect(f.next()).toBeNull();
    expect(f.done).toBe(false);
    ready = true;
    expect(f.next()).toMatchObject({ pos: 0 });
  });

  it("起點就在結尾：直接結束", () => {
    expect(new Feeder([clip], LEN, LEN, 1, 1, ramp).done).toBe(true);
    expect(new Feeder([clip], 0, 0, 1, -1, ramp).done).toBe(true);
  });
});
