// 最後更新：2026-12-29 07:04（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：補分軌裡只靜音一段時，播放那條路的測試
import { describe, expect, it } from "vitest";
import type { MixClip } from "./mix";
import { gainAt, renderMix, type ReadPcm } from "./render";
import { patchPoints } from "../stems/model";

const clip = (o: Partial<MixClip> = {}): MixClip => ({ path: "a", src: 0, out: 0, len: 48_000, gain_db: 0, fade_in: 0, fade_out: 0, linear_in: false, linear_out: false, points: [], bed: false, ...o });
/** 每個檔案都是一條直流：a = 1、b = 0.5。 */
const flat: ReadPcm = (path, _at, n, l, r) => {
  const v = path === "a" ? 1 : 0.5;
  l.fill(v, 0, n);
  r.fill(-v, 0, n);
  return true;
};

// 這張表跟 src-tauri/src/timeline.rs 的測試是同一張：兩邊聲音一樣靠它守著
describe("gainAt", () => {
  const c = clip({ gain_db: -6, fade_in: 4800, fade_out: 9600, linear_out: true, points: [{ ms: 200, db: 0 }, { ms: 450, db: -9 }, { ms: 700, db: -90 }] });
  it.each([
    [0, 0.0000820083],
    [2400, 0.3544509],
    [9600, 0.5011872],
    [15_600, 0.2985383],
    [21_600, 0.1778279],
    [40_000, 0],
  ])("第 %i 格", (k, want) => expect(gainAt(c, k)).toBeCloseTo(want, 6));
  it("沒有曲線時的結尾", () => expect(gainAt({ ...c, points: [] }, 47_999)).toBeCloseTo(0.0000261035, 8));
});

describe("renderMix", () => {
  it("交叉淡化：兩段的能量加起來不變（等功率）", () => {
    const a = clip({ len: 10_000, fade_out: 9600 });
    const b = clip({ out: 400, len: 10_000, fade_in: 9600 });
    for (const k of [400, 3000, 5200, 9999]) expect(gainAt(a, k) ** 2 + gainAt(b, k - 400) ** 2).toBeCloseTo(1, 6);
  });

  it("疊在一起就相加；沒有片段的地方是 0", () => {
    const m = renderMix([clip({ len: 100 }), clip({ path: "b", out: 50, len: 100 })], 0, 200, flat)!;
    expect([m.l[10], m.l[60], m.l[120], m.l[180]]).toEqual([1, 1.5, 0.5, 0]);
    expect(m.r[60]).toBe(-1.5);
  });

  it("一塊一塊混跟一次混完一模一樣", () => {
    const wave: ReadPcm = (_p, at, n, l, r) => {
      for (let i = 0; i < n; i++) l[i] = r[i] = Math.sin((at + i) / 7);
      return true;
    };
    const list = [clip({ src: 100, len: 5000, fade_out: 900, points: [{ ms: 10, db: 0 }, { ms: 40, db: -12 }] }), clip({ src: 9000, out: 4100, len: 4000, fade_in: 900, fade_out: 240 })];
    const whole = renderMix(list, 0, 9000, wave)!;
    for (let at = 0; at < 9000; at += 700) {
      const n = Math.min(700, 9000 - at);
      expect(renderMix(list, at, n, wave)!.l).toEqual(whole.l.slice(at, at + n));
    }
  });

  it("分軌裡只靜音一段：那一段是完全的 0，前後原樣；不管一塊切在哪裡都一樣", () => {
    // 片段讀錄音的 0–1 秒，其中 300–600 毫秒靜音
    const c = clip({ points: patchPoints([{ startMs: 300, endMs: 600, gainDb: null }], 0, 1000) });
    const whole = renderMix([c], 0, 48_000, flat)!;
    const at = (ms: number) => whole.l[Math.round(ms * 48)];
    expect([at(100), at(290), at(610), at(900)]).toEqual([1, 1, 1, 1]);
    expect(whole.l.slice(300 * 48, 600 * 48).every((v) => v === 0)).toBe(true);
    // 進去和出來都是幾毫秒滑過去，不是一格掉到底
    expect(at(297)).toBeGreaterThan(0);
    expect(at(297)).toBeLessThan(1);
    expect(at(603)).toBeGreaterThan(0);
    expect(at(603)).toBeLessThan(1);
    // 整塊落在靜音裡、整塊落在外面、跨過邊界：都要跟一次混完一樣
    for (const size of [480, 4800, 7001]) {
      for (let k = 0; k < 48_000; k += size) {
        const n = Math.min(size, 48_000 - k);
        expect(renderMix([c], k, n, flat)!.l).toEqual(whole.l.slice(k, k + n));
      }
    }
  });
  it("有一段還沒讀到就回 null，但其他的也都問過了", () => {
    const asked: string[] = [];
    const read: ReadPcm = (path) => {
      asked.push(path);
      return path === "b";
    };
    expect(renderMix([clip(), clip({ path: "b" })], 0, 10, read)).toBeNull();
    expect(asked).toEqual(["a", "b"]);
  });
});
