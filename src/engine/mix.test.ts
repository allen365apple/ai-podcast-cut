// 最後更新：2026-12-30 16:05（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：錄音區的片段都當人聲處理
import { describe, expect, it } from "vitest";
import type { Clip, Timeline, Track } from "../tracks/model";
import { FRAMES_PER_MS, joinsNear, mixOf, ownXfade, seamOf, sliceMix, sameThrough, xfadeFit, xfadeRoom, type MixInput } from "./mix";
import type { Patch } from "../stems/model";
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
    ["剪掉一大塊：不自動加交叉淡化，只有 20 毫秒不爆音", c("b", 8000, 12_000, 5000), { halfMs: 10, fadeMs: 20, linear: false }],
    ["只剪掉一點：20 毫秒", c("b", 5300, 9000, 5000), { halfMs: 10, fadeMs: 20, linear: false }],
    ["剪掉的比淡化還短：只借剪掉的一半", c("b", 5012, 9000, 5000), { halfMs: 6, fadeMs: 12, linear: false }],
    ["來源往回跳：20 毫秒", c("b", 1000, 4000, 5000), { halfMs: 10, fadeMs: 20, linear: false }],
    ["不同的錄音", c("b", 1000, 4000, 5000, { mediaId: "x" }), { halfMs: 10, fadeMs: 20, linear: false }],
    ["重疊：重疊多長就淡多長", c("b", 8000, 12_000, 4200), { halfMs: 0, fadeMs: 800, linear: false }],
    ["中間有空白", c("b", 8000, 12_000, 5001), null],
    ["自己拉了淡入：照自己拉的", c("b", 8000, 12_000, 5000, { fadeInMs: 500 }), null],
    ["靜音的那一段", c("b", 8000, 12_000, 5000, { muted: true }), null],
    ["前面沒有東西可以借", c("b", 0, 4000, 5000), null],
  ])("%s", (_n, b, want) => expect(seamOf(a, b, dur)).toEqual(want));
  it("留下來的很短：最多借三分之一", () => {
    expect(seamOf(c("a", 0, 24, 0), c("b", 8000, 12_000, 24), dur)).toMatchObject({ halfMs: 8, fadeMs: 16 });
  });
});

describe("分軌", () => {
  const lanes = (list: { path: string; gainDb: number; patches?: Patch[] }[]): MixInput => ({ mediaId: "m", source: (id) => ({ path: `/${id}`, durationMs: DUR, ...(id === "m" ? { lanes: list } : {}) }) });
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
  it("只改其中一條的某一段：那一條在那裡沒聲音，其他條和其他地方原樣", () => {
    // 錄音的 9–10 秒只把 mic1 靜音；b 讀的是錄音的 8–12 秒
    const out = mixOf(tl(main), lanes([{ path: "/mic1", gainDb: 0, patches: [{ startMs: 9000, endMs: 10_000, gainDb: null }] }, { path: "/mic2", gainDb: 0 }]));
    const [a1, a2, b1, b2] = out;
    expect([a1.path, a2.path, b1.path, b2.path]).toEqual(["/mic1", "/mic2", "/mic1", "/mic2"]);
    expect(a1.points).toEqual([]);
    expect(b2.points).toEqual([]);
    // 片段前面借了一點來接（before），曲線的時間也要跟著算
    const srcMs = (k: number) => (b1.src + k) / FRAMES_PER_MS;
    const frame = (ms: number) => Math.round(ms * FRAMES_PER_MS - b1.src);
    expect(srcMs(frame(9500))).toBe(9500);
    for (const ms of [9000, 9500, 9999]) expect(gainAt(b1, frame(ms))).toBe(0);
    for (const ms of [8500, 8990, 10_010, 11_000]) expect(gainAt(b1, frame(ms))).toBeCloseTo(gainAt(b2, frame(ms)), 9);
    expect(gainAt(b2, frame(9500))).toBe(1);
  });
  it("前面再剪一刀、把片段搬走，靜音的還是錄音上的那幾秒", () => {
    const moved = [c("a", 2000, 5000, 0), c("b2", 9500, 12_000, 20_000)];
    const out = mixOf(tl(moved), lanes([{ path: "/mic1", gainDb: 0, patches: [{ startMs: 9000, endMs: 10_000, gainDb: null }] }]));
    const b = out[1];
    const frame = (ms: number) => Math.round(ms * FRAMES_PER_MS - b.src);
    expect(gainAt(b, frame(9700))).toBe(0);
    expect(gainAt(b, frame(9999))).toBe(0);
    expect(gainAt(b, frame(10_500))).toBe(1);
    expect(out[0].points).toEqual([]);
  });
  it("別條軌上的同一個錄音也照分軌出", () => {
    const out = mixOf(tl([], { clips: [c("x", 0, 1000, 0)] }), lanes([{ path: "/mic1", gainDb: 0 }]));
    expect(out.map((x) => x.path)).toEqual(["/mic1"]);
  });
});

describe("mixOf", () => {
  it("借出去的長度算進片段：位置往前、長度變長，總長不變", () => {
    const [a, b] = mixOf(tl([c("a", 0, 5000, 0), c("b", 8000, 12_000, 5000)]), input);
    expect([a.src, a.out, a.len, a.fade_out].map((x) => x / 48)).toEqual([0, 0, 5010, 20]);
    expect([b.src, b.out, b.len, b.fade_in].map((x) => x / 48)).toEqual([7990, 4990, 4010, 20]);
  });
  it("靜音的軌道與片段、找不到檔案的不放；軌道音量加在片段上", () => {
    const list = mixOf(tl([c("a", 0, 5000, 0, { gainDb: 2 })], { muted: true, clips: [c("x", 0, 10, 0)] }, { gainDb: -6, clips: [c("y", 0, 100, 0, { mediaId: "bgm", gainDb: -3 }), c("z", 0, 100, 200, { mediaId: "gone" }), c("w", 0, 100, 400, { muted: true })] }), input);
    expect(list.map((x) => [x.path, x.gain_db, x.bed])).toEqual([["/m", 2, false], ["/bgm", -9, true]]);
  });
  it("錄音區的都當人聲處理，不管是哪個檔；音效配樂區照舊", () => {
    const list = mixOf(tl([c("a", 0, 5000, 0), c("b", 0, 1000, 5000, { mediaId: "phone" })], { kind: "voice", clips: [c("v", 0, 1000, 7000, { mediaId: "phone" })] }, { clips: [c("x", 0, 1000, 9000, { mediaId: "bgm" })] }), input);
    expect(list.map((x) => [x.path, x.bed])).toEqual([["/m", false], ["/phone", false], ["/phone", false], ["/bgm", true]]);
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

describe("自己定的交叉淡化", () => {
  const a = c("a", 0, 5000, 0);
  const b = (ms: number, o: Partial<Clip> = {}) => c("b", 8000, 12_000, 5000, { xfade: { src: "m", out: 5000, in: 8000, ms }, ...o });
  it("照定的長度，兩邊各借一半", () => {
    expect(seamOf(a, b(600), dur)).toEqual({ halfMs: 300, fadeMs: 600, linear: false, own: true });
    expect(ownXfade(a, b(600))).toBe(600);
  });
  it("沒加的接點：輸出只有 20 毫秒", () => {
    const [x, y] = mixOf(tl([a, c("b", 8000, 12_000, 5000)]), input);
    expect([x.len, y.src, x.fade_out, y.fade_in]).toEqual([5010 * 48, 7990 * 48, 20 * 48, 20 * 48]);
  });
  it("輸出跟著變：借的長度、淡化的長度都照定的", () => {
    const [x, y] = mixOf(tl([a, b(600)]), input);
    expect([x.len, y.src, x.fade_out, y.fade_in]).toEqual([5300 * 48, 7700 * 48, 600 * 48, 600 * 48]);
  });
  it("放不下就縮：剪掉的一半、兩段各自的三分之一", () => {
    expect(xfadeRoom(a, b(0), dur)).toBe(2666);
    expect(seamOf(a, b(90_000), dur)).toMatchObject({ halfMs: 1333, fadeMs: 2666, own: true });
    expect(xfadeRoom(a, c("b", 5400, 9000, 5000), dur)).toBe(400);
  });
  it("接點動過就不算數，回到預設", () => {
    const auto = { halfMs: 10, fadeMs: 20, linear: false };
    expect(seamOf(c("a", 0, 4000, 1000), b(600), dur)).toEqual(auto);
    expect(seamOf(a, { ...b(600), inMs: 8500 }, dur)).toEqual(auto);
    expect(seamOf(c("z", 0, 5000, 0, { mediaId: "x" }), b(600), dur)).toEqual(auto);
    expect(ownXfade(c("z", 0, 5000, 0, { mediaId: "x" }), b(600))).toBeNull();
    // 前一段換了 id（被切過一刀）但接在同一個地方：還算數
    expect(ownXfade(c("z", 3000, 5000, 3000), b(600))).toBe(600);
  });
  it("只是切開、沒剪掉東西：也加得了，用直線淡，疊起來的音量跟沒切一樣", () => {
    const join = { src: "m", out: 5000, in: 5000, ms: 200 };
    const next = c("b", 5000, 9000, 5000, { xfade: join });
    expect(xfadeFit(a, c("b", 5000, 9000, 5000), dur)).toEqual({ ms: 200, lap: false });
    expect(seamOf(a, next, dur)).toEqual({ halfMs: 100, fadeMs: 200, linear: true, own: true });
    expect(seamOf(a, c("b", 5000, 9000, 5000), dur)).toEqual({ halfMs: 0, fadeMs: 0, linear: true });
    const [x, y] = mixOf(tl([a, next]), input);
    // 疊著的那一段兩邊放的是同一格聲音，音量加起來是 1
    expect(x.out - x.src).toBe(y.out - y.src);
    for (let k = 0; k < 200 * 48; k += 480) expect(gainAt(x, y.out - x.out + k) + gainAt(y, k)).toBeCloseTo(1, 2);
    expect([sameThrough(a, next), sameThrough(a, { ...next, gainDb: -3 })]).toEqual([true, false]);
  });
  it("接點在檔案的結尾或開頭，沒有多的聲音：改成往前疊；檔案長度還不知道就不動", () => {
    const end = c("a", 0, 5000, 0, { mediaId: "x" });
    const start = c("b", 0, 4000, 5000);
    expect(xfadeFit(end, c("b", 8000, 12_000, 5000), () => 5000)).toEqual({ ms: 200, lap: true });
    expect(xfadeFit(end, start, dur)).toEqual({ ms: 200, lap: true });
    expect(xfadeFit(end, c("b", 0, 300, 5000), dur)).toEqual({ ms: 100, lap: true });
    expect(xfadeFit(end, c("b", 0, 30, 5000), dur)).toBeNull();
    expect(xfadeFit(end, start, () => 0)).toBeNull();
    expect(xfadeFit(end, { ...start, muted: true }, dur)).toBeNull();
    expect(xfadeFit(end, { ...start, fadeInMs: 300 }, dur)).toBeNull();
    // 中間只剪掉 10 毫秒：放不下，也不要疊
    expect(xfadeFit(a, c("b", 5010, 9000, 5000), dur)).toBeNull();
  });
  it("重疊、自己拉了淡入的接點：沒得拉", () => {
    expect(xfadeRoom(a, c("b", 8000, 12_000, 4200), dur)).toBe(0);
    expect(xfadeRoom(a, b(600, { fadeInMs: 500 }), dur)).toBe(0);
    expect(seamOf(a, b(600, { fadeInMs: 500 }), dur)).toBeNull();
  });
  it("按一下加在播放線旁邊的接點：最近的那一個，每條軌同一個位置的一起；太遠、鎖住的不算", () => {
    const main = [a, c("b", 8000, 12_000, 5000), c("d", 12_000, 15_000, 9000), c("e", 20_000, 30_000, 12_000)];
    const more = (o: Partial<Track> = {}): Partial<Track> => ({ clips: [c("p", 0, 5000, 0, { mediaId: "x" }), c("q", 9000, 12_000, 5000, { mediaId: "x" })], ...o });
    const near = (t: Timeline, ms: number) => joinsNear(t, ms, 2000, dur);
    expect(near(tl(main), 5400)).toEqual(["b"]);
    expect(near(tl(main), 9000)).toEqual(["d"]);
    expect(near(tl(main), 10_600)).toEqual(["e"]);
    expect(joinsNear(tl(main), 7001, 1900, dur)).toEqual([]);
    expect(near(tl(main, more()), 4000)).toEqual(["b", "q"]);
    expect(near(tl(main, more({ locked: true })), 4000)).toEqual(["b"]);
  });
});
