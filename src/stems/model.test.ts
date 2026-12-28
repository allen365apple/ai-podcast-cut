// 最後更新：2026-12-28 19:09（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：新增：分軌資料的測試
import { describe, expect, it } from "vitest";
import { audible, dropStems, emptyStems, lanesOf, MIX, patchLane, readStems, type Stems } from "./model";

const S: Stems = {
  list: [
    { id: "a", mediaId: "ma", channel: 3, name: "主持人" },
    { id: "b", mediaId: "mb", channel: 4, muted: true, gainDb: 6 },
    { id: "c", mediaId: null, channel: 7 },
  ],
};

describe("分軌", () => {
  it("沒有分軌就沒有條；有的話第一條是混音", () => {
    expect(lanesOf("m", null)).toEqual([]);
    expect(lanesOf("m", { list: [] })).toEqual([]);
    const lanes = lanesOf("m", S);
    expect(lanes.map((l) => [l.id, l.mediaId, l.name, l.gainDb, l.muted])).toEqual([
      [MIX, "m", "", 0, false],
      ["a", "ma", "主持人", 0, false],
      ["b", "mb", "", 6, true],
      ["c", null, "", 0, false],
    ]);
  });

  it("聽得到的：沒靜音、有聲音的；有人獨聽就只聽那幾條（靜音的也聽得到）", () => {
    const lanes = lanesOf("m", S);
    expect(audible(lanes).map((l) => l.id)).toEqual([MIX, "a"]);
    expect(audible(lanes, ["b"]).map((l) => l.id)).toEqual(["b"]);
    expect(audible(lanes, ["b", MIX]).map((l) => l.id)).toEqual([MIX, "b"]);
    // 空的聲道獨聽也沒有聲音；獨聽的那條已經拿掉就當沒按
    expect(audible(lanes, ["c"])).toEqual([]);
    expect(audible(lanes, ["沒有"]).map((l) => l.id)).toEqual([MIX, "a"]);
  });

  it("改名、調音量、靜音：回到預設的不留在檔案裡", () => {
    const one = patchLane(S, "a", { gainDb: 3, muted: true });
    expect(one.list[0]).toEqual({ id: "a", mediaId: "ma", channel: 3, name: "主持人", gainDb: 3, muted: true });
    expect(patchLane(one, "a", { gainDb: 0, muted: false, name: "" }).list[0]).toEqual({ id: "a", mediaId: "ma", channel: 3 });
    expect(patchLane(S, MIX, { muted: true }).mix).toEqual({ muted: true });
    expect(S.mix).toBeUndefined();
  });

  it("拿掉空的聲道；全部拿掉就是沒有分軌", () => {
    expect(emptyStems(S).map((x) => x.id)).toEqual(["c"]);
    expect(dropStems(S, ["c"])?.list.map((x) => x.id)).toEqual(["a", "b"]);
    expect(dropStems(S, ["a", "b", "c"])).toBeNull();
  });

  it("讀檔：壞的丟掉、重複的只留一個、音檔不見的當成空的、音量夾回範圍", () => {
    const got = readStems({ mix: { gainDb: -99, name: "  混音  " }, list: [{ id: "a", mediaId: "ma", gainDb: 99 }, { id: "a", mediaId: "x" }, { id: "b", mediaId: "不見了", muted: true, channel: 4.7 }, { mediaId: "ma" }, 3, { id: MIX }] }, (id) => id === "ma");
    expect(got).toEqual({ mix: { name: "混音", gainDb: -30 }, list: [{ id: "a", mediaId: "ma", gainDb: 30 }, { id: "b", mediaId: null, muted: true, channel: 4 }] });
    for (const bad of [null, 3, {}, { list: [] }, { list: [{}] }]) expect(readStems(bad, () => true)).toBeNull();
  });
});
