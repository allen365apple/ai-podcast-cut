// 最後更新：2026-12-26 07:54（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：聲音面板
import { describe, expect, it } from "vitest";
import { packSound, PARAM_LEN, readSound, savedSound, START, suggest } from "./spec";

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

  it("讀檔：缺的補、離譜的夾回來、不是設定的不要", () => {
    expect(readSound(START)).toEqual(START);
    expect(readSound({ comp: { on: true, threshold: 99, ratio: NaN }, eq: { bands: [{ db: -99 }] }, gainDb: 999 })).toMatchObject({ comp: { on: true, threshold: 0, ratio: 3 }, eq: { on: false, bands: [{ hz: 120, db: -12 }, {}, {}, {}] }, gainDb: 36 });
    for (const bad of [null, undefined, 3, "x", []]) expect(readSound(bad)).toBeNull();
    expect(savedSound(undefined, undefined)).toBeNull();
  });
});
