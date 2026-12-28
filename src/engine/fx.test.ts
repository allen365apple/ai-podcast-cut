// 最後更新：2026-12-28 18:40（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：測試跟著改
import { describe, expect, it } from "vitest";
import type { AudioEffect } from "../analysis/effects";
import { FX_CHUNK, leadOf, liveRegions, makeFxReader, type LiveRegion } from "./fx";
import type { ReadPcm } from "./render";

const CHAIN = [{ kind: "dc" as const, shift: 0 }];
const tick = () => new Promise((r) => setTimeout(r));

/** 來源檔是 1，算好的第 k 個檔是 10 + k；多算的尾巴也在。 */
function setup(regions: LiveRegion[], fail = false) {
  const wet = new Map<string, { len: number; v: number }>();
  const calls: [number, number][] = [];
  const reads: [string, number][] = [];
  let clock = 0;
  let woke = 0;
  let failed = 0;
  const read: ReadPcm = (path, at, n, l, r) => {
    const w = wet.get(path);
    if (w) reads.push([path, at]);
    for (let i = 0; i < n; i++) l[i] = r[i] = w ? (at + i < w.len ? w.v : 0) : 1;
    return true;
  };
  const fx = makeFxReader({
    read,
    preload: () => {},
    regions: (path) => (path === "src" ? regions : []),
    render: async (_p, from, to) => {
      calls.push([from, to]);
      if (fail) throw new Error("壞了");
      const name = `wet${calls.length}`;
      wet.set(name, { len: to - from, v: 10 + calls.length });
      return name;
    },
    wake: () => woke++,
    failed: () => failed++,
    now: () => clock,
  });
  const take = (at: number, n: number) => {
    const l = new Float32Array(n);
    const ok = fx.readFx("src", at, n, l, new Float32Array(n));
    return { ok, l };
  };
  return { fx, take, calls, reads, stats: () => ({ woke, failed }), later: (ms: number) => (clock += ms) };
}

describe("播放時換成處理後的聲音", () => {
  it("沒有效果的檔案照原本的讀", () => {
    const { take, calls } = setup([]);
    expect(take(0, 4)).toMatchObject({ ok: true, l: new Float32Array([1, 1, 1, 1]) });
    expect(calls).toEqual([]);
  });

  it("還沒算好先說沒準備好，算好之後中間是處理後的、兩端 10 毫秒交叉", async () => {
    const { take, calls, stats } = setup([{ a: 1000, b: 5000, chain: CHAIN }]);
    expect(take(0, 6000).ok).toBe(false);
    await tick();
    expect(calls).toEqual([[1000, 5000]]);
    expect(stats().woke).toBe(1);
    const { ok, l } = take(0, 6000);
    expect(ok).toBe(true);
    expect([l[999], l[3000], l[5000]]).toEqual([1, 11, 1]);
    // 進去的第一格幾乎還是原聲，10 毫秒後完全換過去；出來的時候反過來
    expect(l[1000]).toBeCloseTo(1 + 10 * (0.5 / 480), 5);
    expect(l[1480]).toBe(11);
    expect(l[4999]).toBeCloseTo(1 + 10 * (0.5 / 480), 5);
    for (let i = 1001; i < 1480; i++) expect(l[i]).toBeGreaterThan(l[i - 1]);
  });

  it("範圍以外的地方不用等效果算好", async () => {
    const { take, calls } = setup([{ a: 1000, b: 5000, chain: CHAIN }]);
    expect(take(0, 1000).ok).toBe(true);
    expect(take(5000, 1000).ok).toBe(true);
    expect(calls).toEqual([]);
  });

  it("長的範圍切成 30 秒一塊，只算用到的那塊；接縫跟上一塊多算的尾巴交叉", async () => {
    const g = { a: 0, b: FX_CHUNK * 2 + 100, chain: CHAIN };
    const { take, calls } = setup([g]);
    take(FX_CHUNK - 10, 10);
    await tick();
    // 後面還有塊，所以多算 10 毫秒
    expect(calls).toEqual([[0, FX_CHUNK + 480]]);
    take(FX_CHUNK, 600);
    await tick();
    expect(calls[1]).toEqual([FX_CHUNK, FX_CHUNK * 2 + 480]);
    const { ok, l } = take(FX_CHUNK - 10, 600);
    expect(ok).toBe(true);
    expect(l[9]).toBe(11);
    expect(l[10]).toBeCloseTo(11 + 0.5 / 480, 5);
    expect(l[10 + 480]).toBe(12);
  });

  it("算不出來的那一塊播原本的聲音，並且講一次", async () => {
    const { take, stats } = setup([{ a: 1000, b: 5000, chain: CHAIN }], true);
    take(0, 6000);
    await tick();
    const { ok, l } = take(0, 6000);
    expect(ok).toBe(true);
    expect(l[3000]).toBe(1);
    expect(stats()).toEqual({ woke: 1, failed: 1 });
  });

  it("算不出來的塊過 30 秒會再試一次，不會一直卡在原聲", async () => {
    const { take, calls, later } = setup([{ a: 1000, b: 5000, chain: CHAIN }], true);
    take(0, 6000);
    await tick();
    take(0, 6000);
    expect(calls).toHaveLength(1);
    later(31_000);
    take(0, 6000);
    await tick();
    expect(calls).toHaveLength(2);
  });

  it("回音、殘響：第二塊起往前多算一段，讀的時候跳過那一段", async () => {
    const g: LiveRegion = { a: 0, b: FX_CHUNK * 2, chain: [{ kind: "echo", delay_ms: 600, decay: 0.5 }] };
    const { take, calls, reads } = setup([g]);
    const FX_LEAD = leadOf(g.chain);
    expect(FX_LEAD).toBe(700 * 48);
    expect(leadOf([{ kind: "reverb", size: 2, mix: 0.5 }])).toBe(414 * 48);
    expect(leadOf([{ kind: "eq", low_db: 0, mid_db: 0, high_db: 0 }])).toBe(0);
    take(FX_CHUNK + 1000, 10);
    await tick();
    expect(calls).toEqual([[FX_CHUNK - FX_LEAD, FX_CHUNK * 2]]);
    expect(take(FX_CHUNK + 1000, 10).ok).toBe(true);
    expect(reads[reads.length - 1]).toEqual(["wet1", FX_LEAD + 1000]);
    // 第一塊前面沒有東西可以多算
    take(100, 10);
    await tick();
    expect(calls[1]).toEqual([0, FX_CHUNK + 480]);
  });

  it("兩段效果緊接著的地方不露出原聲", async () => {
    const { take } = setup([
      { a: 1000, b: 3000, chain: CHAIN },
      { a: 3000, b: 5000, chain: [{ kind: "dc", shift: 0.1 }] },
    ]);
    take(0, 6000);
    await tick();
    const { l } = take(0, 6000);
    expect(Math.min(...l.slice(1480, 4520))).toBeGreaterThanOrEqual(11);
  });
});

describe("哪些效果播放時聽得到", () => {
  const fx = (kind: AudioEffect["kind"], startMs: number, endMs: number): AudioEffect => ({ id: `${kind}${startMs}`, kind, startMs, endMs, params: {} }) as AudioEffect;
  it("範圍濾波換成格；反轉、片段音量那類不算", () => {
    const got = liveRegions([fx("denoise", 1000, 3000), fx("reverse", 5000, 6000), fx("gain", 0, 500)]);
    expect(got.map((g) => [g.a, g.b, g.chain.map((c) => c.kind)])).toEqual([[48_000, 144_000, ["denoise"]]]);
  });
  it("重疊的地方切開，鏈照固定順序", () => {
    const got = liveRegions([fx("eq", 0, 2000), fx("denoise", 1000, 3000)]);
    expect(got.map((g) => [g.a / 48, g.b / 48, g.chain.map((c) => c.kind)])).toEqual([
      [0, 1000, ["eq"]],
      [1000, 2000, ["denoise", "eq"]],
      [2000, 3000, ["denoise"]],
    ]);
  });
});
