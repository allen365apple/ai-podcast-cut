// 最後更新：2026-12-29 19:45（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：剪開頭精華的時候，播放頭和配樂要留在精華，不會跳到正片那一份
import { describe, expect, it } from "vitest";
import { endOf, type Clip, type Timeline } from "./model";
import { cutRange, follow, insertOnMain, remap, removeClips, splitAt, trim } from "./ops";

const M = "m";
const c = (id: string, inMs: number, outMs: number, startMs: number): Clip => ({ id, mediaId: M, inMs, outMs, startMs });
/** 前面 10 秒是從正片 50–60 秒複製來的精華，後面是整份 100 秒的正片。 */
const tl = (bed: Clip[] = []): Timeline => ({ autoJoin: true, tracks: [{ id: "main", kind: "main", clips: [c("copy", 50_000, 60_000, 0), c("body", 0, 100_000, 10_000)] }, { id: "t1", kind: "audio", clips: bed }] });
const after = (x: Timeline, y: Timeline, ms: number) => remap(x.tracks[0].clips, y.tracks[0].clips, ms);

describe("同一段有兩份的時候，剪哪一份就留在哪一份", () => {
  it("剪掉播放線後面（⌘]）：留在剪的地方", () => {
    const x = tl();
    expect(after(x, trim(x, "copy", "tail", -6000, 100_000, true), 4000)).toBe(4000);
  });

  it("剪掉播放線前面（⌘[）：留在精華的新開頭，播放線不是整數也一樣", () => {
    const x = tl();
    for (const at of [4000, 4000.6, 3999.7]) expect(after(x, trim(x, "copy", "head", at, 100_000, true), at)).toBeLessThan(2);
  });

  it("精華中間挖掉一段、整段刪掉、切一刀再刪後半", () => {
    const x = tl();
    expect(after(x, cutRange(x, 3000, 5000), 4000)).toBe(3000);
    expect(after(x, removeClips(x, ["copy"]), 4000)).toBe(0);
    const y = splitAt(x, 4000, ["copy"]);
    const half = y.tracks[0].clips[1].id;
    expect(after(x, y, 7000)).toBe(7000);
    expect(after(y, removeClips(y, [half]), 7000)).toBe(4000);
  });

  it("剪正片那一份：不會跳到前面的精華", () => {
    const x = tl();
    // 正片的 55 秒在成品 65 秒
    expect(after(x, trim(x, "body", "tail", -45_000, 100_000, true), 65_000)).toBe(65_000);
    expect(after(x, cutRange(x, 63_000, 67_000), 65_000)).toBe(63_000);
  });

  it("精華底下的配樂也留在原地", () => {
    const x = tl([{ id: "bed", mediaId: "song", inMs: 0, outMs: 2000, startMs: 7000 }]);
    const y = trim(x, "copy", "tail", -6000, 100_000, true);
    expect(follow(x, { ...y, tracks: [y.tracks[0], x.tracks[1]] }).tracks[1].clips[0].startMs).toBeLessThanOrEqual(7000);
  });

  it("前面再插一份：播放頭跟著原本那一份往後推", () => {
    const x = tl();
    const y = insertOnMain(x, [c("n", 50_000, 53_000, 0)], 0);
    expect(after(x, y, 1000)).toBe(4000);
    expect(after(x, y, 61_000)).toBe(64_000);
    expect(endOf(y.tracks[0].clips[2])).toBe(113_000);
  });
});
