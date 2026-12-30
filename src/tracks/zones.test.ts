// 最後更新：2026-12-30 13:58（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新檔：錄音、音效配樂兩區的規則
import { describe, expect, it } from "vitest";
import { sameLength } from "../stems/import";
import { trackName } from "./names";
import type { Clip, Timeline, Track } from "./model";
import * as O from "./ops";
import { audioFrom, bedLook, dress, zoneOf } from "./zones";

const c = (id: string, ms: number, startMs = 0, extra: Partial<Clip> = {}): Clip => ({ id, mediaId: id, inMs: 0, outMs: ms, startMs, ...extra });
const tl = (more: Track[] = []): Timeline => ({ autoJoin: true, tracks: [{ id: "main", kind: "main", clips: [c("m", 60_000)] }, ...more] });
const v = (id: string, clips: Clip[] = []): Track => ({ id, kind: "voice", clips });
const a = (id: string, clips: Clip[] = [], extra: Partial<Track> = {}): Track => ({ id, kind: "audio", clips, ...extra });
const ids = (t: Timeline) => t.tracks.map((x) => x.id);
const at = (t: Timeline, id: string) => t.tracks.find((x) => x.clips.some((k) => k.id === id))!;

describe("哪一條軌屬於哪一區", () => {
  it("主軌和錄音軌是錄音，其他是音效配樂", () => {
    expect(tl([v("v"), a("a")]).tracks.map(zoneOf)).toEqual(["voice", "voice", "audio"]);
    expect([audioFrom(tl([v("v"), a("a")])), audioFrom(tl())]).toEqual([2, 1]);
  });
  it("沒取名的照自己那一區編號，別區多一條不會跟著改名", () => {
    const t = tl([v("v1"), v("v2"), a("a1"), a("a2", [], { name: "片頭" }), a("a3")]);
    expect(ids(t).map((id) => trackName(t, id))).toEqual(["主要錄音", "錄音 2", "錄音 3", "音軌 1", "片頭", "音軌 3"]);
  });
});

describe("新增、換順序都在自己那一區", () => {
  const t = tl([v("v1"), a("a1"), a("a2")]);
  it("沒說放哪：接在那一區的最後", () => {
    expect(ids(O.addTrack(t, undefined, "n", "voice").tl)).toEqual(["main", "v1", "n", "a1", "a2"]);
    expect(ids(O.addTrack(t, undefined, "n").tl)).toEqual(["main", "v1", "a1", "a2", "n"]);
  });
  it("放在誰旁邊就跟誰同一區", () => {
    for (const [id, where, kind, want] of [["main", "below", "voice", 1], ["main", "above", "voice", 1], ["v1", "below", "voice", 2], ["a1", "above", "audio", 2]] as const) {
      const r = O.addTrack(t, { id, where }, "n").tl;
      expect([ids(r).indexOf("n"), r.tracks[want].kind]).toEqual([want, kind]);
    }
  });
  it("換順序不會跑到另一區", () => {
    expect(ids(O.reorderTrack(t, "a2", 0))).toEqual(["main", "v1", "a2", "a1"]);
    expect(O.reorderTrack(t, "v1", 3)).toBe(t);
    expect(O.reorderTrack(t, "main", 2)).toBe(t);
  });
});

describe("片段換到另一區", () => {
  const move = (t: Timeline, id: string, track: string) => O.moveClips(t, [id], id, { track, startMs: 5000 }).tl;
  it("錄音搬到音效配樂：長的變配樂、短的變音效", () => {
    const t = tl([v("v1", [c("long", 30_000), c("short", 2000, 40_000)]), a("a1"), a("a2")]);
    const one = move(t, "long", "a1");
    expect(at(one, "long")).toMatchObject({ id: "a1", name: "配樂", duck: true });
    expect(at(one, "long").clips[0]).toMatchObject({ gainDb: -18, fadeInMs: 2000, fadeOutMs: 2000 });
    const two = move(t, "short", "a2");
    expect(at(two, "short")).toMatchObject({ name: "音效", clips: [{ gainDb: -6 }] });
    expect(at(two, "short").duck).toBeUndefined();
  });
  it("音效配樂搬到錄音：回到原音量；自己調過的照原樣", () => {
    const t = tl([v("v1"), a("a1", [c("bgm", 30_000, 0, bedLook(30_000)), c("mine", 2000, 40_000, { gainDb: -3 })], { name: "配樂", duck: true })]);
    const c1 = at(move(t, "bgm", "v1"), "bgm");
    expect([c1.id, c1.name, c1.duck, c1.clips[0].gainDb, c1.clips[0].fadeInMs]).toEqual(["v1", undefined, undefined, undefined, undefined]);
    expect(at(move(t, "mine", "v1"), "mine").clips[0].gainDb).toBe(-3);
  });
  it("同一區裡搬：什麼都不改；修剪過的配樂搬過去再搬回來還是配樂的樣子", () => {
    const t = tl([a("a1", [c("x", 2000)]), a("a2")]);
    const r = at(move(t, "x", "a2"), "x");
    expect([r.name, r.clips[0].gainDb]).toEqual([undefined, undefined]);
    const cut = c("y", 8000, 0, bedLook(30_000));
    expect(dress(cut, "audio", "voice").gainDb).toBeUndefined();
    expect(dress(cut, "audio", "audio")).toBe(cut);
  });
});

it("差 0.1 秒以內算一樣長", () => {
  expect([sameLength(60_000, 60_090), sameLength(60_000, 60_200)]).toEqual([true, false]);
});
