// 最後更新：2026-12-31 14:31（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：測試：音量曲線有幾萬個點也放得下
// 用的是真的 sound.wasm，也順便確認它是從現在的原始碼編的。
// @ts-expect-error 沒有裝 node 的型別，只有這個測試要讀檔
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
// @ts-expect-error 建置用的 script，沒有型別
import { sourceHash } from "../../scripts/build-sound.mjs";
import { BLOCK, Feeder } from "../engine/feed";
import type { MixClip } from "../engine/mix";
import type { ReadPcm } from "../engine/render";
import type { Block } from "../engine/worklet";
import { compCurve, eqCurve, loadCore, Rack, type RackSettings } from "./rack";
import { packSound, START, type SoundSpec } from "./spec";

const SR = 48_000;
const LEN = SR * 6;
const clip = (path: string, bed = false): MixClip => ({ path, src: 0, out: 0, len: LEN, gain_db: 0, fade_in: 0, fade_out: 0, linear_in: true, linear_out: true, points: [], bed });
const ROOM = 0.002;
/** 每個位置固定的雜訊，-1 到 1。 */
const hiss = (i: number) => {
  const h = Math.imul(i ^ (i >>> 15), 0x2c1b3c6d);
  return ((h ^ (h >>> 13)) >>> 0) / 2 ** 31 - 1;
};
/** 一句一句、忽大忽小的聲音，加一點房間的底噪。一直不變的音會被降噪當成底噪，不能拿來測。 */
const at = (path: string, i: number) =>
  path === "bgm" ? 0.05 * Math.sin(i * 0.02) : Math.max(0, Math.sin(i / 4000)) * (0.15 + 0.25 * Math.abs(Math.sin(i / 30_000))) * (Math.sin(i * 0.031) + 0.2 * Math.sin(i * 0.4)) + ROOM * hiss(i);
const read: ReadPcm = (path, from, n, l, r) => {
  for (let i = 0; i < n; i++) {
    l[i] = at(path, from + i);
    r[i] = l[i] * 0.5;
  }
  return true;
};
const ON: SoundSpec = { ...START, denoise: { ...START.denoise, on: true, deess: 0.3 }, comp: { ...START.comp, on: true, threshold: -24, ratio: 4 }, eq: { ...START.eq, on: true } };
const flat: RackSettings = { params: [], noise: [], gainDb: 0, ceilingDb: 60, channels: 2, level: [] };
const full: RackSettings = { params: packSound(ON), noise: Array.from({ length: 513 }, () => ((512 * ROOM ** 2) / 3) * 0.625), gainDb: 6, ceilingDb: -2, channels: 2, level: [{ ms: 0, db: 3 }, { ms: 2990, db: 3 }, { ms: 3010, db: -3 }] };

function play(clips: MixClip[], s: RackSettings | null, from: number, rate = 1): { l: Float32Array; r: Float32Array; list: Block[]; rack: Rack | null } {
  const rack = s && new Rack(s, from);
  const f = new Feeder(clips, from, LEN, rate, 1, read, rack);
  const list: Block[] = [];
  for (let b = f.next(); b; b = f.next()) list.push(b);
  const join = (k: "l" | "r") => Float32Array.from(list.flatMap((b) => [...b[k]]));
  return { l: join("l"), r: join("r"), list, rack };
}
const db = (n: number, f: (i: number) => number) => {
  let e = 0;
  for (let i = 0; i < n; i++) e += f(i) ** 2;
  return 10 * Math.log10(e / n + 1e-20);
};

beforeAll(() => loadCore(readFileSync("src/sound/sound.wasm")));

describe("播放時的聲音處理", () => {
  it("sound.wasm 是最新的（不是的話跑 npm run sound:build）", () => {
    expect(JSON.parse(readFileSync("src/sound/sound.wasm.json", "utf8"))).toEqual({ source: sourceHash() });
  });

  it("什麼都沒開：每一格都在原來的位置，配樂也對得齊", () => {
    const [a, b] = [play([clip("m"), clip("bgm", true)], flat, 100_000), play([clip("m"), clip("bgm", true)], null, 100_000)];
    expect(a.l.length).toBe(LEN - 100_000);
    expect(db(a.l.length, (i) => a.l[i] - b.l[i])).toBeLessThan(-100);
    expect(db(a.r.length, (i) => a.r[i] - b.r[i])).toBeLessThan(-100);
  });

  it("外加的音效不跟著總音量：開大 8 dB，多出來的還是原本那麼大的音效", () => {
    const s = { ...full, gainDb: 8, ceilingDb: 60 };
    const [all, voice, bed] = [play([clip("m"), clip("bgm", true)], s, 0), play([clip("m")], s, 0), play([clip("bgm", true)], null, 0)];
    expect(db(all.l.length, (i) => all.l[i] - voice.l[i] - bed.l[i])).toBeLessThan(-100);
    expect(db(voice.l.length, (i) => voice.l[i])).toBeGreaterThan(db(bed.l.length, (i) => bed.l[i]));
  });

  it("從中間開始播，跟從頭播到那裡是同一個聲音", () => {
    const from = SR * 3 + 7;
    const [all, mid] = [play([clip("m"), clip("bgm", true)], full, 0), play([clip("m"), clip("bgm", true)], full, from)];
    expect(db(mid.l.length, (i) => mid.l[i] - all.l[from + i])).toBeLessThan(db(mid.l.length, (i) => mid.l[i]) - 90);
    // 逐段音量、壓縮器真的有作用，峰值也守住
    expect(all.l.reduce((a, v) => Math.max(a, Math.abs(v)), 0)).toBeLessThan(0.8);
    expect(db(SR, (i) => all.l[SR + i] - at("m", SR + i))).toBeGreaterThan(-40);
  });

  it("音量曲線有五萬個點（長節目把小聲拉到底）：跟同樣形狀的三個點是同一個聲音", () => {
    const line = full.level;
    const db0 = (ms: number) => (ms <= 2990 ? 3 : ms >= 3010 ? -3 : 3 - ((ms - 2990) / 20) * 6);
    const dense = [...Array.from({ length: 50_000 }, (_, i) => i * 0.2), 2990, 3010].sort((x, y) => x - y).map((ms) => ({ ms, db: db0(ms) }));
    const [few, many] = [play([clip("m")], { ...full, level: line }, 0), play([clip("m")], { ...full, level: dense }, 0)];
    expect(db(few.l.length, (i) => few.l[i] - many.l[i])).toBeLessThan(-90);
  });

  it("讀數跟著播放的位置走，還沒播到的地方沒有", () => {
    const { rack } = play([clip("m")], full, SR);
    const x = rack!.at(SR * 1.7)!;
    expect(x.shortTerm).toBeGreaterThan(-30);
    expect(x.squeeze).toBeLessThan(-1);
    expect(x.input).toBeGreaterThan(-26);
    expect(rack!.at(LEN * 9)).toBeNull();
    expect(new Rack(flat, 0).at(0)).toBeNull();
  });

  it("單聲道的節目：兩邊合成一軌", () => {
    const m = play([clip("m")], { ...flat, channels: 1 }, 0);
    expect(m.l[5000]).toBeCloseTo(at("m", 5000) * 0.75, 4);
    expect(m.r[5000]).toBe(m.l[5000]);
  });

  it("2 倍速：先處理再變速", () => {
    const f = play([clip("m")], full, 0, 2);
    expect(f.l.length).toBe(LEN / 2);
    expect(f.list[1].pos).toBe(BLOCK * 2);
  });

  it("聲音還沒讀到：什麼都不動，讀到了再接著來", () => {
    let ready = false;
    const f = new Feeder([clip("m")], 0, LEN, 1, 1, (...a) => ready && read(...a), new Rack(flat, 0));
    expect(f.next()).toBeNull();
    ready = true;
    expect(f.next()!.l[300]).toBeCloseTo(at("m", 300), 5);
  });

  it("畫 EQ 曲線的數字跟設定對得上", () => {
    const [low, dip, up] = eqCurve(packSound(ON), [40, 300, 3500]);
    expect(low).toBeLessThan(-10); // 80 Hz 以下切掉了
    expect(dip).toBeCloseTo(-2, 0);
    expect(up).toBeGreaterThan(1.8);
  });

  it("壓縮曲線：臨界值以下不動，超過的照比率壓", () => {
    expect(compCurve(-40, -20, 4)).toBe(-40);
    expect(compCurve(-8, -20, 4)).toBeCloseTo(-17, 3);
  });
});
