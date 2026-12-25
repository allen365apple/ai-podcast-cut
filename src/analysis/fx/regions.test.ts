// 最後更新：2026-12-26 05:45（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：測試改用多軌時間軸
import { describe, expect, it } from "vitest";
import type { AudioEffect } from "../effects";
import { FRAMES_PER_MS } from "../../engine/mix";
import type { Keep } from "../../tracks/derive";
import { FX_MIN_REGION_FRAMES, FX_XF_FRAMES, fxRegionsToOut, toRenderFx, type FxRegion } from "./regions";

const F = (ms: number) => Math.round(ms * FRAMES_PER_MS);
/** 來源的幾段，接起來放。lap 是跟前一段重疊多少毫秒（負的是留空白）。 */
function keepsOf(spans: [from: number, to: number, lap?: number][]): Keep[] {
  let at = 0;
  return spans.map(([srcStartMs, srcEndMs, lap = 0], id) => {
    const outStartMs = at - lap;
    at = outStartMs + srcEndMs - srcStartMs;
    return { id, clipId: `c${id}`, srcStartMs, srcEndMs, outStartMs, outEndMs: at };
  });
}
const covered = (regions: FxRegion[], id: string) => regions.reduce((n, r) => n + (r.effectIds.includes(id) ? F(r.out_end_ms) - F(r.out_start_ms) : 0), 0);
const fx = (kind: AudioEffect["kind"], startMs: number, endMs: number, params?: Record<string, number>): AudioEffect => ({
  id: `${kind}:${startMs}-${endMs}`,
  kind,
  startMs,
  endMs,
  ...(params ? { params } : {}),
});

/** 可重現的偽亂數。 */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

describe("toRenderFx", () => {
  it("params 袋 → Rust 的型別化效果；缺的用預設", () => {
    expect(toRenderFx(fx("denoise", 0, 1, { nrDb: 15, nfDb: -45 }))).toEqual({ kind: "denoise", nr_db: 15, nf_db: -45 });
    expect(toRenderFx(fx("denoise", 0, 1))).toEqual({ kind: "denoise", nr_db: 12, nf_db: -50 });
    expect(toRenderFx(fx("hum", 0, 1, { baseHz: 50, harmonics: 6 }))).toEqual({ kind: "hum", base_hz: 50, harmonics: 6 });
    expect(toRenderFx(fx("dc", 0, 1))).toEqual({ kind: "dc", shift: 0 });
  });
  it("增益類不是範圍效果 → null；六種音色 / 動態 / 空間效果都有對應", () => {
    expect(toRenderFx(fx("gain", 0, 1))).toBeNull();
    expect(toRenderFx(fx("reverb", 0, 1))).toEqual({ kind: "reverb", size: 1, mix: 0.6 });
    expect(toRenderFx(fx("reverse", 0, 1))).toEqual({ kind: "reverse" });
    expect(toRenderFx(fx("pitch", 0, 1, { semitones: 3 }))).toEqual({ kind: "pitch", semitones: 3 });
    expect(toRenderFx(fx("compressor", 0, 1, { thresholdDb: -20 }))).toMatchObject({ kind: "compressor", threshold_db: -20, ratio: 4 });
  });
});

describe("fxRegionsToOut", () => {
  const keeps = keepsOf([[0, 10_000], [20_000, 30_000, 20]]);

  it("落在剪除區的效果不產生區域（也不算「太短」）", () => {
    const r = fxRegionsToOut([fx("denoise", 12_000, 18_000)], keeps);
    expect(r.regions).toEqual([]);
    expect(r.dropped).toEqual([]);
  });

  it("跨剪點的效果是一塊，長度 = 兩邊保留的部分 − crossfade 重疊", () => {
    const e = fx("denoise", 8_000, 22_000);
    const { regions } = fxRegionsToOut([e], keeps);
    expect(regions).toHaveLength(1);
    expect(F(regions[0].out_start_ms)).toBe(F(8_000));
    // 8–10 s 在第一段、20–22 s 在第二段；第二段在成品從 10 s − 20 ms 開始
    expect(F(regions[0].out_end_ms)).toBe(F(10_000) - F(20) + F(2_000));
    expect(regions[0].chain).toEqual([{ kind: "denoise", nr_db: 12, nf_db: -50 }]);
  });

  it("兩種效果重疊 → 三塊，中間那塊的鏈依 rank 排（dc 先於 denoise）", () => {
    const a = fx("denoise", 1_000, 5_000);
    const b = fx("dc", 3_000, 7_000);
    const { regions } = fxRegionsToOut([a, b], keeps);
    expect(regions.map((r) => [F(r.out_start_ms), F(r.out_end_ms)])).toEqual([
      [F(1_000), F(3_000)],
      [F(3_000), F(5_000)],
      [F(5_000), F(7_000)],
    ]);
    expect(regions[1].chain.map((c) => c.kind)).toEqual(["dc", "denoise"]);
    expect(regions[1].effectIds).toEqual([b.id, a.id]);
  });

  it("同一段同時被兩個相同鏈的效果蓋到時不重複（跨 seg 的同一效果）", () => {
    const e = fx("declick", 9_995, 20_005);
    const { regions } = fxRegionsToOut([e], keeps);
    // 9.995–10 s 與 20–20.005 s 各 5 ms，crossfade 重疊區兩個 piece 疊在一起 → 一塊但太短會被丟掉
    expect(regions.every((r) => r.effectIds.length === 1)).toBe(true);
  });

  it("短於 2·XF 的碎片丟掉，整個沒套到的效果列在 dropped", () => {
    const tiny = fx("declick", 1_000, 1_000 + 15);
    const r = fxRegionsToOut([tiny], keeps);
    expect(r.regions).toEqual([]);
    expect(r.dropped).toEqual([tiny]);
    const ok = fx("declick", 1_000, 1_000 + 20);
    const r2 = fxRegionsToOut([ok], keeps);
    expect(r2.regions).toHaveLength(1);
    expect(r2.dropped).toEqual([]);
  });

  it("只是被修掉一小塊、別處還有套到的效果不算 dropped", () => {
    // 4.990–5.000 s 兩個效果疊在一起（10 ms < 2·XF 丟掉），但各自另一邊都還在
    const a = fx("denoise", 1_000, 5_000);
    const b = fx("dc", 4_990, 7_000);
    const r = fxRegionsToOut([a, b], keeps);
    expect(r.regions).toHaveLength(2);
    expect(r.dropped).toEqual([]);
    // 兩個都太短就兩個都列
    const r2 = fxRegionsToOut([fx("denoise", 1_000, 1_010), fx("dc", 3_000, 3_012)], keeps);
    expect(r2.dropped.map((e) => e.kind)).toEqual(["denoise", "dc"]);
  });

  it("兩塊之間短於 XF 的縫收起來（前一塊延到後一塊起點）", () => {
    const a = fx("denoise", 1_000, 2_000);
    const b = fx("declick", 2_005, 3_000);
    const { regions } = fxRegionsToOut([a, b], keeps);
    expect(regions).toHaveLength(2);
    expect(F(regions[0].out_end_ms)).toBe(F(regions[1].out_start_ms));
  });

  it("縫夠長就保留", () => {
    const a = fx("denoise", 1_000, 2_000);
    const b = fx("declick", 2_050, 3_000);
    const { regions } = fxRegionsToOut([a, b], keeps);
    expect(F(regions[1].out_start_ms) - F(regions[0].out_end_ms)).toBe(F(50));
  });

  it("增益類效果完全不理", () => {
    expect(fxRegionsToOut([fx("gain", 0, 5_000), fx("mute", 0, 5_000)], keeps).regions).toEqual([]);
  });

  it("中間有空白：後面的區域跟著往後", () => {
    const { regions } = fxRegionsToOut([fx("denoise", 21_000, 22_000)], keepsOf([[0, 10_000], [20_000, 30_000, -500]]));
    expect(F(regions[0].out_start_ms)).toBe(F(10_000) + F(500) + F(1_000));
  });

  it("同一段來源放了兩次：兩個地方都套", () => {
    const { regions } = fxRegionsToOut([fx("denoise", 1_000, 2_000)], keepsOf([[0, 5_000], [0, 5_000]]));
    expect(regions.map((r) => r.out_start_ms)).toEqual([1_000, 6_000]);
  });

  it("隨機輸入：依序、不重疊、縫 0 或夠長、長度夠、不超出成品、該套的都有套到", () => {
    for (let seed = 1; seed <= 200; seed++) {
      const r = rng(seed);
      const spans: [number, number, number][] = [];
      let t = 0;
      for (let i = 0, n = 1 + Math.floor(r() * 5); i < n; i++) {
        t += Math.floor(r() * 3000);
        const len = 30 + Math.floor(r() * 5000);
        const k = r();
        spans.push([t, t + len, !i || k > 0.8 ? 0 : k < 0.5 ? 20 : -Math.floor(r() * 400)]);
        t += len;
      }
      const list = keepsOf(spans);
      const kinds: AudioEffect["kind"][] = ["dc", "declick", "declip", "hum", "denoise"];
      const effects = Array.from({ length: 1 + Math.floor(r() * 4) }, (_, i) => {
        const a = Math.floor(r() * t);
        return { ...fx(kinds[Math.floor(r() * kinds.length)], a, Math.min(t, a + 10 + Math.floor(r() * 6000))), id: `e${i}` };
      });
      const { regions } = fxRegionsToOut(effects, list);
      const total = F(list[list.length - 1].outEndMs);
      regions.forEach((x, i) => {
        const [a, b] = [F(x.out_start_ms), F(x.out_end_ms)];
        expect(b - a, `seed ${seed} 第 ${i} 塊太短`).toBeGreaterThanOrEqual(FX_MIN_REGION_FRAMES);
        expect(b, `seed ${seed} 第 ${i} 塊超出成品`).toBeLessThanOrEqual(total);
        const gap = i ? a - F(regions[i - 1].out_end_ms) : 0;
        expect(gap === 0 || gap >= FX_XF_FRAMES || i === 0, `seed ${seed} 第 ${i} 塊前面的縫 ${gap}`).toBe(true);
        const ranks = x.chain.map((c) => kinds.indexOf(c.kind));
        expect([...ranks].sort((p, q) => p - q), `seed ${seed} 順序`).toEqual(ranks);
      });
      // 丟掉的碎片、收起來的縫、重疊處只算一次，都有上限
      const slack = (list.length + effects.length * 2) * (FX_MIN_REGION_FRAMES + FX_XF_FRAMES);
      for (const e of effects) {
        const want = list.reduce((n, k) => n + Math.max(0, F(Math.min(e.endMs, k.srcEndMs)) - F(Math.max(e.startMs, k.srcStartMs))), 0);
        expect(Math.abs(covered(regions, e.id) - want), `seed ${seed} ${e.id}`).toBeLessThanOrEqual(slack);
      }
    }
  });
});
