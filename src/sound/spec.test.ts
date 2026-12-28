// 最後更新：2026-12-29 05:13（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：補 EQ 現成設定的測試
import { describe, expect, it } from "vitest";
import { EQ_PRESETS, eqPresetOf, LIMITS, outlook, packSound, PARAM_LEN, readSound, savedSound, START, suggest } from "./spec";

describe("聲音設定", () => {
  it("給運算核心的順序固定，關掉的歸零", () => {
    expect(packSound(START)).toHaveLength(PARAM_LEN);
    expect(packSound(START).slice(0, 4)).toEqual([0, 0, 0, 0]);
    const on = { ...START, denoise: { on: true, db: 12, rumbleHz: 80, deess: 0.3 }, comp: { ...START.comp, on: true }, eq: { ...START.eq, on: true } };
    expect(packSound(on)).toEqual([80, 12, 0.3, 1, -18, 3, 10, 300, 1, 120, 0, 0.7, 300, -2, 1, 3500, 2, 0.8, 10_000, 1.5, 0.7]);
  });

  it("自動：臨界值比平穩的段落低 2 dB；忽大忽小 4:1、平穩 2:1；越吵降噪越多", () => {
    const s = suggest({ floor_db: -70, voice_db: -28, steady_db: -16, spread_db: 12 });
    expect(s.comp).toEqual({ on: true, threshold: -18, ratio: 4, attackMs: 10, releaseMs: 300 });
    expect(s.denoise.db).toBe(8);
    const steady = suggest({ floor_db: -50, voice_db: -28, steady_db: -14, spread_db: 3 });
    expect([steady.comp.ratio, steady.comp.threshold, steady.denoise.db]).toEqual([2, -16, 18]);
    expect(suggest({ floor_db: -90, voice_db: -20, steady_db: -16, spread_db: 3 }).denoise.db).toBe(6);
  });

  it("還沒量完先推算：動增益整集跟著差一樣多，按回自動就是目標", () => {
    const last = { gain_db: 9, lufs: -14.2, target: -14, auto: true };
    // 沒動過就是量到的，不自己修正那 0.2
    expect(outlook(null, last, -14)).toEqual({ gain: 9, lufs: -14.2 });
    expect(outlook(8, last, -14)).toEqual({ gain: 8, lufs: -15.2 });
    expect(outlook(null, last, -16).gain).toBeCloseTo(7.2);
    expect(outlook(null, { gain_db: 8, lufs: -15.2, target: -14, auto: false }, -14)).toEqual({ gain: 9.2, lufs: -14 });
    expect(outlook(null, undefined, -14)).toEqual({ gain: 0, lufs: -Infinity });
    expect(outlook(3, undefined, -14)).toEqual({ gain: 3, lufs: -Infinity });
  });

  it("讀檔：缺的補、離譜的夾回來、不是設定的不要", () => {
    expect(readSound(START)).toEqual(START);
    expect(readSound({ comp: { on: true, threshold: 99, ratio: NaN }, eq: { bands: [{ db: -99 }] }, gainDb: 999 })).toMatchObject({ comp: { on: true, threshold: 0, ratio: 3 }, eq: { on: false, bands: [{ hz: 120, db: -12 }, {}, {}, {}] }, gainDb: 36 });
    // 限制器的上限：舊專案沒有這一格就是 −2；最高只到 −1
    expect(readSound({})?.ceilingDb).toBe(-2);
    expect(readSound({ ceilingDb: 3 })?.ceilingDb).toBe(-1);
    expect(readSound({ ceilingDb: -4.5 })?.ceilingDb).toBe(-4.5);
    for (const bad of [null, undefined, 3, "x", []]) expect(readSound(bad)).toBeNull();
    expect(savedSound(undefined, undefined)).toBeNull();
  });

  it("EQ 的現成設定：第一個就是打開 EQ 的起點；每個都在滑桿範圍裡、彼此不一樣；拉過就不算", () => {
    expect(eqPresetOf(START.eq.bands)).toBe("voice");
    expect(EQ_PRESETS[0].bands).toEqual(START.eq.bands);
    expect(new Set(EQ_PRESETS.map((p) => p.id)).size).toBe(EQ_PRESETS.length);
    for (const p of EQ_PRESETS) {
      expect(eqPresetOf(p.bands), p.id).toBe(p.id);
      expect(p.bands).toHaveLength(4);
      for (const b of p.bands) {
        expect(b.hz >= LIMITS.hz[0] && b.hz <= LIMITS.hz[1] && Math.abs(b.db) <= LIMITS.db[1] && b.q >= LIMITS.q[0] && b.q <= LIMITS.q[1], p.id).toBe(true);
        // 滑桿一格 0.5 dB：對不上格子的話，拉一下再拉回來就再也對不回這個設定
        expect(Number.isInteger(b.db * 2), p.id).toBe(true);
      }
      // 存檔再讀回來還認得
      expect(eqPresetOf(readSound({ eq: { on: true, bands: p.bands } })!.eq.bands), p.id).toBe(p.id);
    }
    expect(eqPresetOf(START.eq.bands.map((b, i) => (i ? b : { ...b, db: 1 })))).toBeNull();
    expect(eqPresetOf([])).toBeNull();
  });
});
