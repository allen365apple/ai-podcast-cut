// 最後更新：2026-12-31 02:01（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新檔：測成品多大聲的估算
import { describe, expect, it } from "vitest";
import type { MixClip } from "../../engine/mix";
import type { LocalAnalysis } from "../peaks";
import { heardOf, type HeardSettings } from "./heard";

/** 一段錄音：每 5 毫秒的音量照 dbAt，峰值高 10 dB。 */
function rec(secs: number, dbAt: (ms: number) => number): LocalAnalysis {
  const [nBuckets, nWin] = [secs * 200, secs * 10];
  const peak = Int8Array.from({ length: nBuckets }, (_, i) => Math.min(127, Math.round(127 * 10 ** ((dbAt(i * 5) + 10) / 20))));
  const win = new Float32Array(nWin * 3);
  for (let w = 0; w < nWin; w++) win.fill(dbAt(w * 100), w * 3, w * 3 + 3);
  return { version: 3, pps: 200, hopMs: 100, sampleRate: 48000, nBuckets, nWin, totalSamples: secs * 48000, durationMs: secs * 1000, mins: peak.map((v) => -v), maxs: peak, rmsU8: Uint8Array.from({ length: nBuckets }, (_, i) => Math.round(((dbAt(i * 5) + 60) / 60) * 255)), win, zx: null };
}
const clip = (path: string, srcMs: number, outMs: number, lenMs: number, more: Partial<MixClip> = {}): MixClip => ({ path, src: srcMs * 48, out: outMs * 48, len: lenMs * 48, gain_db: 0, fade_in: 0, fade_out: 0, linear_in: true, linear_out: true, points: [], bed: false, ...more });
const RAW: HeardSettings = { channels: 1, level: [], comp: null, denoiseDb: 0, gain: 0, ceilingDb: 60 };
/** 前 10 秒大聲、後 10 秒小 12 dB。 */
const uneven = rec(20, (ms) => (ms < 10_000 ? -20 : -32));
const run = (s: Partial<HeardSettings> = {}, clips = [clip("a", 0, 0, 20_000)], files: Record<string, { a: LocalAnalysis; channels: number }> = { a: { a: uneven, channels: 1 } }, outMs = 20_000) => heardOf(clips, (p) => files[p], outMs, { ...RAW, ...s });
/** 第 sec 秒聽起來多大聲。 */
const at = (h: ReturnType<typeof heardOf>, sec: number) => h!.after[sec * 10 - 1];
const gap = (h: ReturnType<typeof heardOf>) => at(h, 8) - at(h, 18);

describe("什麼都沒開", () => {
  it("跟錄音一樣大聲，前後一樣", () => {
    const h = run()!;
    expect(at(h, 8)).toBeCloseTo(-20, 0);
    expect(at(h, 18)).toBeCloseTo(-32, 0);
    expect([...h.after]).toEqual([...h.before]);
  });
  it("剪掉的不見，後面的往前接；片段的音量、淡出算進去", () => {
    const h = run({}, [clip("a", 0, 0, 5000), clip("a", 12_000, 5000, 8000, { gain_db: 6 })], undefined, 13_000)!;
    expect(at(h, 4)).toBeCloseTo(-20, 0);
    expect(at(h, 12)).toBeCloseTo(-26, 0);
    expect(at(run({}, [clip("a", 0, 0, 10_000, { fade_out: 5000 * 48 })], undefined, 10_000), 10)).toBeLessThan(-25);
  });
});

describe("這次輸出會套用的處理", () => {
  it("逐段音量把小聲的補上來；補過頭，落差就看得到", () => {
    const step = (db: number) => [{ ms: 9990, db: 0 }, { ms: 10_010, db }];
    expect(gap(run({ level: step(12) }))).toBeCloseTo(0, 0);
    expect(gap(run({ level: step(24) }))).toBeCloseTo(-12, 0);
  });
  it("壓縮器把差距縮小，壓縮比越大縮越多", () => {
    const comp = (ratio: number) => gap(run({ comp: { threshold: -36, ratio, attackMs: 10, releaseMs: 200 } }));
    expect(comp(2)).toBeCloseTo(6, 0);
    expect(comp(6)).toBeLessThan(3);
  });
  it("總音量開太大，大聲的那邊頂到上限，差距也會變小", () => {
    expect(gap(run({ gain: 6, ceilingDb: -2 }))).toBeCloseTo(12, 0);
    expect(gap(run({ gain: 16, ceilingDb: -2 }))).toBeCloseTo(4, 0);
  });
  it("自動：整集開到目標；寧可小聲的不碰上限", () => {
    const loud = run({ gain: { target: -14 }, ceilingDb: 60 })!;
    expect(at(loud, 8)).toBeGreaterThan(-14.5);
    // 峰值 −10，離 −2 還有 8 dB
    expect(at(run({ gain: { target: -8, gentle: true }, ceilingDb: -2 }), 8)).toBeCloseTo(-12, 0);
    expect(gap(run({ gain: { target: -8, gentle: true }, ceilingDb: -2 }))).toBeCloseTo(12, 0);
  });
  it("降噪只壓底噪，不動說話", () => {
    const noisy = rec(20, (ms) => (ms < 10_000 ? -20 : -50));
    const h = run({ denoiseDb: 12 }, undefined, { a: { a: noisy, channels: 1 } });
    expect(at(h, 8)).toBeCloseTo(-20, 0);
    expect(at(h, 18)).toBeCloseTo(-62, 0);
  });
});

describe("好幾個音檔", () => {
  it("兩支麥克風疊在一起會變大聲", () => {
    expect(at(run({}, [clip("a", 0, 0, 20_000), clip("b", 0, 0, 20_000)], { a: { a: uneven, channels: 1 }, b: { a: uneven, channels: 1 } }), 8)).toBeCloseTo(-17, 0);
  });
  it("配樂不經過逐段音量和總音量，但聽得到，會把落差補起來", () => {
    const files = { a: { a: uneven, channels: 1 }, bgm: { a: rec(20, () => -20), channels: 1 } };
    const h = run({ gain: 0 }, [clip("a", 0, 0, 20_000), clip("bgm", 0, 10_000, 10_000, { bed: true })], files)!;
    expect(gap(h)).toBeCloseTo(0, 0);
    // 有沒有人在說話只看錄音
    expect(h.before[179]).toBeCloseTo(-32, 0);
  });
  it("有錄音還沒分析完就不猜；配樂還沒好先不算它", () => {
    expect(run({}, [clip("a", 0, 0, 20_000), clip("b", 0, 0, 20_000)])).toBeNull();
    expect(gap(run({}, [clip("a", 0, 0, 20_000), clip("b", 0, 0, 20_000, { bed: true })]))).toBeCloseTo(12, 0);
  });
  it("左右聲道的檔：響度一樣，峰值比合成一軌量到的小 3 dB，比較晚才碰到上限", () => {
    const files = (channels: number) => ({ a: { a: uneven, channels } });
    const s = { gain: 11, ceilingDb: -2 };
    expect(at(run({ channels: 2 }, undefined, files(2)), 8)).toBeCloseTo(-20, 0);
    expect(gap(run(s, undefined, files(1)))).toBeCloseTo(9, 0);
    expect(gap(run({ ...s, channels: 2 }, undefined, files(2)))).toBeCloseTo(12, 0);
  });
});
