// 最後更新：2026-12-28 19:09（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：新增：分軌操作的測試
import { beforeEach, describe, expect, it } from "vitest";
import { useEdits } from "../store/edits";
import { useSolo } from "../store/solo";
import { dropEmptyLanes, listenTo, removeLanes, setLane } from "./actions";
import { audible, lanesOf, MIX } from "./model";

const M = "m";
const start = () =>
  useEdits.getState().load(M, {
    stems: {
      list: [
        { id: "a", mediaId: "ma", muted: true, channel: 3 },
        { id: "b", mediaId: "mb", muted: true, channel: 4 },
        { id: "e", mediaId: null, channel: 5 },
      ],
    },
  });
const heard = () => audible(lanesOf(M, useEdits.getState().stems[M]), useSolo.getState().ids[M]).map((l) => l.id);

describe("分軌的操作", () => {
  beforeEach(() => {
    useEdits.getState().clear(M);
    useSolo.getState().clear(M);
    start();
  });

  it("剛加進來：聽到的還是混音", () => {
    expect(heard()).toEqual([MIX]);
  });

  it("改聽麥克風：混音關掉、麥克風全開；可以復原", () => {
    listenTo(M, "mics");
    expect(heard()).toEqual(["a", "b"]);
    useEdits.getState().undo();
    expect(heard()).toEqual([MIX]);
    listenTo(M, "mics");
    listenTo(M, "mix");
    expect(heard()).toEqual([MIX]);
  });

  it("獨聽蓋過靜音，但空的聲道怎麼按都沒有聲音", () => {
    useSolo.getState().toggle(M, "b");
    expect(heard()).toEqual(["b"]);
    useSolo.getState().toggle(M, "e");
    expect(heard()).toEqual(["b"]);
  });

  it("拉音量連續幾次只算一筆復原", () => {
    const before = useEdits.getState().past.length;
    setLane(M, "a", { gainDb: 3 }, "分軌音量", "lane:a:1");
    setLane(M, "a", { gainDb: 6 }, "分軌音量", "lane:a:1");
    expect(useEdits.getState().past.length).toBe(before + 1);
    expect(useEdits.getState().stems[M].list[0].gainDb).toBe(6);
  });

  it("拿掉空的聲道；拿掉正在獨聽的那條，獨聽也跟著取消", () => {
    expect(dropEmptyLanes(M)).toBe(1);
    expect(useEdits.getState().stems[M].list.map((x) => x.id)).toEqual(["a", "b"]);
    expect(dropEmptyLanes(M)).toBe(0);
    useSolo.getState().toggle(M, "a");
    removeLanes(M, ["a"], "拿掉分軌");
    expect(useSolo.getState().ids[M]).toEqual([]);
    expect(heard()).toEqual([MIX]);
  });

  it("最後一條也拿掉：回到沒有分軌", () => {
    removeLanes(M, ["a", "b", "e"], "拿掉分軌");
    expect(useEdits.getState().stems[M]).toBeUndefined();
  });
});
