// 最後更新：2027-01-02 05:41（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：加上還沒逐字稿的提醒：最後、前面、剪掉、只輸出一段
import { describe, expect, it } from "vitest";
import { derive } from "../tracks/derive";
import type { Clip, Timeline, Track } from "../tracks/model";
import type { QcFinding } from "./audioQc";
import { FIRST_SPOTS, firstSpots, hasBlocker, loudTracks, preflight } from "./preflight";

const M = "m";
const clip = (id: string, mediaId: string, inMs: number, outMs: number, startMs: number, more: Partial<Clip> = {}): Clip => ({ id, mediaId, inMs, outMs, startMs, ...more });
/** 60 秒的錄音，中間剪掉 20–30 秒；下面再放幾條音軌。 */
const tl = (...rest: Partial<Track>[]): Timeline => ({
  autoJoin: true,
  tracks: [
    { id: "main", kind: "main", clips: [clip("a", M, 0, 20_000, 0), clip("b", M, 30_000, 60_000, 20_000)] },
    ...rest.map((x, i) => ({ id: `t${i}`, kind: "audio" as const, clips: [], ...x })),
  ],
}) as Timeline;
const of = (t: Timeline = tl()) => derive(t, M, 60_000);
const jump = (startMs: number, value: number): QcFinding => ({ kind: "level_jump", startMs, endMs: startMs + 100, value });
const ids = (f: ReturnType<typeof preflight>) => f.map((x) => x.id);

describe("沒事就不出聲", () => {
  it("還沒分析完、分析過很乾淨，都是空的", () => {
    expect(preflight(of(), null)).toEqual([]);
    expect(preflight(of(), [])).toEqual([]);
  });
});

describe("只有整集是空的才擋", () => {
  it("沒有東西可以輸出：只講這件事", () => {
    const f = preflight(derive({ ...tl(), tracks: [{ ...tl().tracks[0], clips: [] }] }, M, 60_000), [jump(1000, 9)]);
    expect(ids(f)).toEqual(["empty"]);
    expect(hasBlocker(f)).toBe(true);
  });
  it("聲音的毛病再多都不擋", () => {
    const qc: QcFinding[] = [jump(1000, 18), { kind: "clipping", startMs: 2000, endMs: 9000, value: 7000 }, { kind: "dead_air", startMs: 31_000, endMs: 40_000, value: 9000 }, { kind: "dc_offset", startMs: 0, endMs: 60_000, value: 4 }];
    const f = preflight(of(), qc);
    expect(ids(f)).toEqual(["qc-jump", "qc-clipping", "qc-dead-air", "qc-dc"]);
    expect(hasBlocker(f)).toBe(false);
  });
});

describe("每一處都點得到", () => {
  it("位置是剪完之後的時間，說得出變大還是變小", () => {
    const [f, clip] = preflight(of(), [jump(10_000, -18.2), jump(30_000, 9.6), { kind: "clipping", startMs: 40_000, endMs: 40_100, value: 100 }]);
    // 破音記的是錄音上的時間，要換算；忽大忽小量的就是成品
    expect(clip.spots.map((s) => s.ms)).toEqual([30_000]);
    expect(f.spots.map((s) => [s.ms, s.tip, s.vars])).toEqual([
      [10_000, "突然變小 {db} dB", { db: 18 }],
      [30_000, "突然變大 {db} dB", { db: 10 }],
    ]);
  });
  it("超過幾處也全部都在；先列的是最明顯的，照時間排", () => {
    const [f] = preflight(of(), Array.from({ length: 12 }, (_, i) => jump(1000 + i * 1000, 8 + ((i * 5) % 12))));
    expect(f.spots).toHaveLength(12);
    const first = firstSpots(f.spots);
    expect(first).toHaveLength(FIRST_SPOTS);
    expect(Math.min(...first.map((s) => s.size))).toBeGreaterThan(Math.max(...f.spots.filter((s) => !first.includes(s)).map((s) => s.size)));
    expect(first.map((s) => s.ms)).toEqual([...first.map((s) => s.ms)].sort((a, b) => a - b));
  });
  it("只輸出一段：那一段外面的不列", () => {
    const [f] = preflight(of(), [jump(5000, 9), jump(12_000, 9), jump(30_000, 9)], { startMs: 10_000, endMs: 30_000 });
    expect(f.spots.map((s) => s.ms)).toEqual([12_000]);
  });
});

describe("說話時配樂沒變小聲", () => {
  const music = clip("x", "bgm", 0, 15_000, 45_000);
  it("從開始疊到說話的地方聽", () => {
    expect(preflight(of(tl({ clips: [music] })), null)[0]).toMatchObject({ id: "duck", spots: [{ ms: 45_000 }] });
  });
  it("有開自動變小聲、整軌靜音、那一段靜音、短的音效、沒跟說話疊在一起：都不提", () => {
    for (const row of [{ clips: [music], duck: true }, { clips: [music], muted: true }, { clips: [{ ...music, muted: true }] }, { clips: [clip("x", "ding", 0, 3000, 45_000)] }, { clips: [clip("x", "bgm", 0, 15_000, 50_000)] }]) expect(preflight(of(tl(row)), null)).toEqual([]);
  });
  it("一鍵放的開頭、中場配樂不提；旁邊自己拖進來的照樣提", () => {
    const cue = { ...music, cue: { kind: "break" as const, leadMs: 1500 } };
    expect(preflight(of(tl({ clips: [cue] })), null)).toEqual([]);
    expect(preflight(of(tl({ clips: [cue] }, { clips: [{ ...music, id: "y", startMs: 5000 }] })), null)[0]).toMatchObject({ id: "duck", spots: [{ ms: 5000 }] });
    expect(loudTracks(of(tl({ clips: [cue] }, { clips: [{ ...music, id: "y", startMs: 5000 }] })))).toEqual(["t1"]);
  });
  it("另外加的錄音不是配樂；配樂疊到它也要提醒", () => {
    const guest = { id: "v2", kind: "voice" as never, clips: [clip("g", "guest", 0, 30_000, 60_000)] };
    expect(preflight(of(tl(guest)), null)).toEqual([]);
    expect(preflight(of(tl(guest, { clips: [clip("x", "bgm", 0, 15_000, 70_000)] })), null)[0]).toMatchObject({ id: "duck", spots: [{ ms: 70_000 }] });
  });
});

describe("接上的那一段還沒辨識", () => {
  const bare = (pending: { startMs: number; endMs: number }[], range: { startMs: number; endMs: number } | null = null) => preflight(of(), [], range, pending).map((f) => [f.id, f.title, f.vars, f.spots.map((s) => s.ms)]);
  it("在最後：說最後多長，照剪完的算；不擋輸出", () => {
    expect(bare([{ startMs: 44_000, endMs: 60_000 }])).toEqual([["no-words", "最後 {len} 還沒有逐字稿", { len: "0:16" }, [34_000]]]);
    expect(hasBlocker(preflight(of(), [], null, [{ startMs: 44_000, endMs: 60_000 }]))).toBe(false);
  });
  it("接在前面：不說最後，扣掉剪掉的", () => {
    expect(bare([{ startMs: 0, endMs: 25_000 }])).toEqual([["no-words", "有 {len} 還沒有逐字稿", { len: "0:20" }, [0]]]);
  });
  it("整段剪掉了、或不在要輸出的那一段裡：不提醒", () => {
    expect(bare([{ startMs: 20_000, endMs: 30_000 }])).toEqual([]);
    expect(bare([{ startMs: 44_000, endMs: 60_000 }], { startMs: 0, endMs: 30_000 })).toEqual([]);
  });
});
