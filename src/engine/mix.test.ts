// 最後更新：2026-12-28 19:09（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：補分軌的測試
import { describe, expect, it } from "vitest";
import type { Clip, Timeline, Track } from "../tracks/model";
import { mixOf, seamOf, sliceMix, type MixInput } from "./mix";
import { gainAt } from "./render";

const c = (id: string, inMs: number, outMs: number, startMs: number, o: Partial<Clip> = {}): Clip => ({ id, mediaId: "m", inMs, outMs, startMs, ...o });
const DUR = 100_000;
const dur = () => DUR;
const input: MixInput = { mediaId: "m", source: (id) => (id === "gone" ? null : { path: `/${id}`, durationMs: DUR }) };
const tl = (main: Clip[], ...more: Partial<Track>[]): Timeline => ({ autoJoin: true, tracks: [{ id: "main", kind: "main", clips: main }, ...more.map((t, i): Track => ({ id: `t${i}`, kind: "audio", clips: [], ...t }))] });

describe("兩段之間怎麼接", () => {
  const a = c("a", 0, 5000, 0);
  it.each<[string, Clip, unknown]>([
    ["只是切開：直接相連", c("b", 5000, 9000, 5000), { halfMs: 0, fadeMs: 0, linear: true }],
    ["切開而且音量不同：10 毫秒換過去", c("b", 5000, 9000, 5000, { gainDb: -6 }), { halfMs: 5, fadeMs: 10, linear: true }],
    ["剪掉一大塊：交叉淡化 0.2 秒", c("b", 8000, 12_000, 5000), { halfMs: 100, fadeMs: 200, linear: false }],
    ["只剪掉一點：20 毫秒", c("b", 5300, 9000, 5000), { halfMs: 10, fadeMs: 20, linear: false }],
    ["剪掉的比淡化還短：只借剪掉的一半", c("b", 5012, 9000, 5000), { halfMs: 6, fadeMs: 12, linear: false }],
    ["來源往回跳：0.2 秒", c("b", 1000, 4000, 5000), { halfMs: 100, fadeMs: 200, linear: false }],
    ["不同的錄音", c("b", 1000, 4000, 5000, { mediaId: "x" }), { halfMs: 100, fadeMs: 200, linear: false }],
    ["重疊：重疊多長就淡多長", c("b", 8000, 12_000, 4200), { halfMs: 0, fadeMs: 800, linear: false }],
    ["中間有空白", c("b", 8000, 12_000, 5001), null],
    ["自己拉了淡入：照自己拉的", c("b", 8000, 12_000, 5000, { fadeInMs: 500 }), null],
    ["靜音的那一段", c("b", 8000, 12_000, 5000, { muted: true }), null],
    ["前面沒有東西可以借", c("b", 0, 4000, 5000), null],
  ])("%s", (_n, b, want) => expect(seamOf(a, b, dur)).toEqual(want));
  it("留下來的很短：最多借三分之一", () => {
    expect(seamOf(c("a", 0, 90, 0), c("b", 8000, 12_000, 90), dur)).toMatchObject({ halfMs: 30, fadeMs: 60 });
  });
});

describe("分軌", () => {
  const lanes = (list: { path: string; gainDb: number }[]): MixInput => ({ mediaId: "m", source: (id) => ({ path: `/${id}`, durationMs: DUR, ...(id === "m" ? { lanes: list } : {}) }) });
  const main = [c("a", 0, 5000, 0, { gainDb: -3 }), c("b", 8000, 12_000, 5000)];
  it("每一條各出一份，位置和淡化跟主錄音一模一樣，音量是片段的加上那一條的", () => {
    const plain = mixOf(tl(main), input);
    const out = mixOf(tl(main), lanes([{ path: "/mic1", gainDb: 6 }, { path: "/mic2", gainDb: 0 }]));
    expect(out.map((x) => x.path)).toEqual(["/mic1", "/mic2", "/mic1", "/mic2"]);
    const strip = ({ path: _p, gain_db: _g, ...rest }: (typeof out)[number]) => rest;
    expect(out.filter((x) => x.path === "/mic2").map(strip)).toEqual(plain.map(strip));
    expect(out.filter((x) => x.path === "/mic1").map(strip)).toEqual(plain.map(strip));
    expect(out.map((x) => x.gain_db)).toEqual([plain[0].gain_db + 6, plain[0].gain_db, plain[1].gain_db + 6, plain[1].gain_db]);
  });
  it("一條都聽不到就是沒有聲音，不會退回去放混音", () => {
    expect(mixOf(tl(main), lanes([]))).toEqual([]);
  });
  it("別條軌上的同一個錄音也照分軌出", () => {
    const out = mixOf(tl([], { clips: [c("x", 0, 1000, 0)] }), lanes([{ path: "/mic1", gainDb: 0 }]));
    expect(out.map((x) => x.path)).toEqual(["/mic1"]);
  });
});

describe("mixOf", () => {
  it("借出去的長度算進片段：位置往前、長度變長，總長不變", () => {
    const [a, b] = mixOf(tl([c("a", 0, 5000, 0), c("b", 8000, 12_000, 5000)]), input);
    expect([a.src, a.out, a.len, a.fade_out].map((x) => x / 48)).toEqual([0, 0, 5100, 200]);
    expect([b.src, b.out, b.len, b.fade_in].map((x) => x / 48)).toEqual([7900, 4900, 4100, 200]);
  });
  it("靜音的軌道與片段、找不到檔案的不放；軌道音量加在片段上", () => {
    const list = mixOf(tl([c("a", 0, 5000, 0, { gainDb: 2 })], { muted: true, clips: [c("x", 0, 10, 0)] }, { gainDb: -6, clips: [c("y", 0, 100, 0, { mediaId: "bgm", gainDb: -3 }), c("z", 0, 100, 200, { mediaId: "gone" }), c("w", 0, 100, 400, { muted: true })] }), input);
    expect(list.map((x) => [x.path, x.gain_db, x.bed])).toEqual([["/m", 2, false], ["/bgm", -9, true]]);
  });
  it("自動變小聲只動那一條軌", () => {
    const t = tl([c("a", 0, 5000, 0)], { duck: true, clips: [c("b", 0, 5000, 0, { mediaId: "bgm" })] });
    const [a, b] = mixOf(t, { ...input, voice: [{ startMs: 2000, endMs: 3000 }] });
    expect(a.points).toEqual([]);
    expect(b.points).toContainEqual({ ms: 2000, db: -9 });
  });
  it("only：只留某幾條軌", () => {
    expect(mixOf(tl([c("a", 0, 10, 0)], { clips: [c("b", 0, 10, 0)] }), input, (t) => t.kind === "main")).toHaveLength(1);
  });
});

it("sliceMix：切出來的那一段，每一格的音量跟整條一樣（邊緣 10 毫秒除外）", () => {
  const t = tl([c("a", 0, 5000, 0, { fadeInMs: 2000 }), c("b", 8000, 12_000, 4000), c("d", 20_000, 26_000, 8000, { fadeOutMs: 3000, gainDb: -4 })], { duck: true, clips: [c("x", 0, 14_000, 0, { mediaId: "bgm" })] });
  const whole = mixOf(t, { ...input, voice: [{ startMs: 1000, endMs: 6000 }] });
  for (const [from, to] of [[1000, 4500], [4300, 9000], [100, 13_000], [12_000, 13_500]]) {
    const cut = sliceMix(whole, from * 48, to * 48);
    for (const p of cut) {
      const w = whole.find((x) => x.path === p.path && p.src >= x.src && p.src < x.src + x.len && x.out - x.src === p.out + from * 48 - p.src)!;
      for (let k = 480; k < p.len - 480; k += 997) expect(gainAt(p, k), `${from}–${to} ${p.path} ${k}`).toBeCloseTo(gainAt(w, k + p.src - w.src), 2);
    }
  }
});
