// 最後更新：2026-12-28 21:11（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：章節顏色從八個加到十六個，自動選色十六段以內都不重複
import { describe, expect, it } from "vitest";
import { derive } from "./derive";
import { newTimeline } from "./model";
import * as ops from "./ops";
import { erase, heardIn, moveEdge, nextColor, paint, sectionRuns, upTo, type Heard, type Section } from "./sections";

const S = 1000;
const all: Heard = (r) => Math.max(0, r.endMs - r.startMs);
const sec = (id: string, a: number, b: number, color = 0, title = id): Section => ({ id, startMs: a * S, endMs: b * S, color, title });
const r = (a: number, b: number) => ({ startMs: a * S, endMs: b * S });
/** [開始, 結束, 顏色, 名字]，秒。 */
const show = (list: readonly Section[]) => list.map((s) => [s.startMs / S, s.endMs / S, s.color, s.title]);

describe("塗顏色", () => {
  it("空的地方：新的章節，沒有名字", () => {
    expect(show(paint([], r(10, 20), 3, all).list)).toEqual([[10, 20, 3, ""]]);
  });

  it("整個章節都塗到：換顏色，名字留著", () => {
    const x = paint([sec("a", 0, 10), sec("b", 10, 20, 1)], r(10, 20), 5, all);
    expect(show(x.list)).toEqual([[0, 10, 0, "a"], [10, 20, 5, "b"]]);
    expect(x.id).toBe("b");
  });

  it("換成跟隔壁一樣的顏色也不會被併掉", () => {
    expect(show(paint([sec("a", 0, 10), sec("b", 10, 20, 1)], r(10, 20), 0, all).list)).toEqual([[0, 10, 0, "a"], [10, 20, 0, "b"]]);
  });

  it("塗中間：切成前後兩半，都留著名字，編號不重複", () => {
    const { list } = paint([sec("a", 0, 30)], r(10, 20), 1, all);
    expect(show(list)).toEqual([[0, 10, 0, "a"], [10, 20, 1, ""], [20, 30, 0, "a"]]);
    expect(new Set(list.map((s) => s.id)).size).toBe(3);
  });

  it("貼著同顏色的：接上去", () => {
    expect(show(paint([sec("a", 0, 10)], r(10, 20), 0, all).list)).toEqual([[0, 20, 0, "a"]]);
    expect(show(paint([sec("b", 20, 30)], r(10, 20), 0, all).list)).toEqual([[10, 30, 0, "b"]]);
  });

  it("在章節裡面塗同一個顏色：沒有變化", () => {
    expect(show(paint([sec("a", 0, 30)], r(10, 20), 0, all).list)).toEqual([[0, 30, 0, "a"]]);
  });

  it("兩段一起塗：併成一個，留有名字的那個", () => {
    expect(show(paint([sec("a", 0, 10, 0, ""), sec("b", 10, 14, 1)], r(0, 14), 4, all).list)).toEqual([[0, 14, 4, "b"]]);
  });

  it("旁邊只剩一點點的：一起塗掉", () => {
    expect(show(paint([sec("a", 0, 10)], r(0.2, 9.8), 2, all).list)).toEqual([[0, 10, 2, "a"]]);
  });

  it("中間剪掉的算進來，放回來才不會沒有顏色", () => {
    // 10–12 剪掉了
    const heard: Heard = (x) => all(x) - all({ startMs: Math.max(x.startMs, 10 * S), endMs: Math.min(x.endMs, 12 * S) });
    expect(show(paint([sec("a", 0, 10)], r(12, 20), 1, heard).list)).toEqual([[0, 10, 0, "a"], [10, 20, 1, ""]]);
    expect(show(paint([sec("a", 0, 10)], r(12, 20), 0, heard).list)).toEqual([[0, 20, 0, "a"]]);
  });
});

describe("拿掉顏色", () => {
  it("中間挖掉", () => expect(show(erase([sec("a", 0, 30)], r(10, 20), all))).toEqual([[0, 10, 0, "a"], [20, 30, 0, "a"]]));
  it("整段拿掉", () => expect(erase([sec("a", 0, 30)], r(0, 30), all)).toEqual([]));
});

describe("自動選色", () => {
  it("跟前後都不一樣，先用沒用過的", () => {
    let list: Section[] = [];
    for (let i = 0; i < 20; i++) list = paint(list, r(i * 10, i * 10 + 10), nextColor(list, r(i * 10, i * 10 + 10)), all).list;
    expect(list).toHaveLength(20);
    expect(new Set(list.slice(0, 16).map((s) => s.color)).size).toBe(16);
    list.slice(1).forEach((s, i) => expect(s.color).not.toBe(list[i].color));
  });
  it("同一段再選一次會換一個", () => {
    const list = [sec("a", 0, 10, nextColor([], r(0, 10)))];
    expect(nextColor(list, r(0, 10))).not.toBe(list[0].color);
  });
});

it("塗到播放線：從上一個章節的結尾開始", () => {
  const list = [sec("a", 0, 10), sec("b", 40, 50)];
  expect(upTo(list, 30 * S)).toEqual({ range: r(10, 30) });
  expect(upTo([], 30 * S)).toEqual({ range: r(0, 30) });
  expect(upTo(list, 5 * S)).toEqual({ at: list[0] });
  expect(upTo(list, 10 * S)).toEqual({ range: r(10, 10) });
});

describe("移動邊界", () => {
  const list = [sec("a", 0, 10), sec("b", 10, 20, 1), sec("c", 30, 40, 2)];
  it("貼著的一起移，不會蓋掉隔壁", () => {
    expect(show(moveEdge(list, "b", "start", 6 * S, all)).slice(0, 2)).toEqual([[0, 6, 0, "a"], [6, 20, 1, "b"]]);
    expect(show(moveEdge(list, "b", "start", -5 * S, all)).slice(0, 2)).toEqual([[0, 0.5, 0, "a"], [0.5, 20, 1, "b"]]);
  });
  it("中間有空的：只到隔壁為止", () => expect(show(moveEdge(list, "b", "end", 99 * S, all)).slice(1)).toEqual([[10, 30, 1, "b"], [30, 40, 2, "c"]]));
});

describe("在成品的位置", () => {
  const at = (tl: ReturnType<typeof newTimeline>) => derive(tl, "m", 60 * S);
  const runs = (tl: ReturnType<typeof newTimeline>, list: Section[]) => sectionRuns(at(tl), list).map((x) => [x.id, x.startMs / S, x.endMs / S]);
  const tl = newTimeline("m", 60 * S);
  const list = [sec("a", 0, 20), sec("b", 20, 40)];

  it("沒剪過：跟來源一樣", () => expect(runs(tl, list)).toEqual([["a", 0, 20], ["b", 20, 40]]));

  it("剪掉中間：顏色跟著內容，長度變短", () => {
    const cut = ops.cutSource(tl, "m", [r(5, 10), r(18, 25)], () => true);
    expect(runs(cut, list)).toEqual([["a", 0, 13], ["b", 13, 28]]);
    expect(heardIn(at(cut), list[0])).toBe(13 * S);
  });

  it("整段剪掉就不見，放回來又出現", () => {
    const cut = ops.cutSource(tl, "m", [r(0, 20)], () => true);
    expect(runs(cut, list)).toEqual([["b", 0, 20]]);
    expect(runs(ops.restoreSource(cut, "m", r(0, 20), 60 * S), list)).toEqual([["a", 0, 20], ["b", 20, 40]]);
  });

  it("把 b 搬到最前面：順序跟著換", () => {
    const first = ops.splitAt(tl, 20 * S, [tl.tracks[0].clips[0].id]);
    const three = ops.splitAt(first, 40 * S, [first.tracks[0].clips[1].id]);
    const { id } = three.tracks[0].clips[1];
    const moved = ops.moveClips(three, [id], id, { track: three.tracks[0].id, startMs: 0 }, false).tl;
    const got = sectionRuns(at(moved), list).map((x) => x.id);
    expect(got.indexOf("b")).toBeLessThan(got.indexOf("a"));
  });
});
