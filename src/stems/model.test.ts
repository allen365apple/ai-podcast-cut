// 最後更新：2026-12-29 21:21（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：測試：每支麥克風可以鎖住
import { describe, expect, it } from "vitest";
import { audible, dropStems, emptyStems, lanesOf, MIX, patchIn, patchLane, patchPoints, readStems, setPatches, writePatch, type Stems } from "./model";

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

  it("鎖住：帶得出來、存得回來，解鎖就不留在檔案裡", () => {
    const one = patchLane(S, "a", { locked: true });
    expect(lanesOf("m", one).filter((l) => l.locked).map((l) => l.id)).toEqual(["a"]);
    expect(readStems(JSON.parse(JSON.stringify(one)), () => true)?.list[0].locked).toBe(true);
    expect(patchLane(one, "a", { locked: false })).toEqual(S);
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

describe("只改其中一條的某一段", () => {
  it("寫進去：蓋到的先切掉，連在一起又一樣的併成一段，0 與 clear 是回到沒改過", () => {
    let p = writePatch([], { startMs: 1000, endMs: 3000 }, null);
    expect(p).toEqual([{ startMs: 1000, endMs: 3000, gainDb: null }]);
    p = writePatch(p, { startMs: 2000, endMs: 4000 }, 6);
    expect(p).toEqual([{ startMs: 1000, endMs: 2000, gainDb: null }, { startMs: 2000, endMs: 4000, gainDb: 6 }]);
    p = writePatch(p, { startMs: 4000, endMs: 5000 }, 6);
    expect(p).toEqual([{ startMs: 1000, endMs: 2000, gainDb: null }, { startMs: 2000, endMs: 5000, gainDb: 6 }]);
    // 挖掉中間：前後各留一截
    expect(writePatch(p, { startMs: 2500, endMs: 3000 }, "clear")).toEqual([{ startMs: 1000, endMs: 2000, gainDb: null }, { startMs: 2000, endMs: 2500, gainDb: 6 }, { startMs: 3000, endMs: 5000, gainDb: 6 }]);
    expect(writePatch(p, { startMs: 0, endMs: 9000 }, 0)).toEqual([]);
    // 反著拉也一樣；音量夾回範圍；沒有長度的不算
    expect(writePatch([], { startMs: 900, endMs: 100 }, 99)).toEqual([{ startMs: 100, endMs: 900, gainDb: 30 }]);
    expect(writePatch([], { startMs: 100, endMs: 100 }, null)).toEqual([]);
  });

  it("這一段現在的樣子：整段都靜音才算靜音", () => {
    const p = [{ startMs: 1000, endMs: 2000, gainDb: null }, { startMs: 2000, endMs: 3000, gainDb: null }, { startMs: 5000, endMs: 6000, gainDb: -6 }];
    expect(patchIn(p, { startMs: 1200, endMs: 2800 })).toEqual({ muted: true, gainDb: 0, any: true });
    expect(patchIn(p, { startMs: 1200, endMs: 3500 })).toMatchObject({ muted: false, any: true });
    expect(patchIn(p, { startMs: 5000, endMs: 5500 })).toEqual({ muted: false, gainDb: -6, any: true });
    expect(patchIn(p, { startMs: 3000, endMs: 5000 })).toEqual({ muted: false, gainDb: 0, any: false });
  });

  it("存在那一條上；清光了就不留在檔案裡", () => {
    const one = [{ startMs: 0, endMs: 500, gainDb: null }];
    const a = setPatches(S, "a", one);
    expect(a.list[0].patches).toEqual(one);
    expect(lanesOf("m", a)[1].patches).toEqual(one);
    expect(setPatches(a, "a", [])).toEqual(S);
    const m = setPatches(S, MIX, one);
    expect(m.mix).toEqual({ patches: one });
    expect(lanesOf("m", m)[0].patches).toEqual(one);
    expect(setPatches(m, MIX, [])).toEqual(S);
    // 改名、調音量不會把改過的段落弄丟
    expect(patchLane(a, "a", { gainDb: 3 }).list[0].patches).toEqual(one);
  });

  const at = (pts: { ms: number; db: number }[], ms: number) => {
    const i = pts.findIndex((x) => x.ms > ms);
    if (i <= 0) return i === 0 ? pts[0].db : pts[pts.length - 1].db;
    return pts[i - 1].db + ((pts[i].db - pts[i - 1].db) * (ms - pts[i - 1].ms)) / (pts[i].ms - pts[i - 1].ms);
  };

  it("音量曲線：靜音的那段從頭到尾都是靜的，前後幾毫秒滑過去，其他地方不動", () => {
    const pts = patchPoints([{ startMs: 2000, endMs: 3000, gainDb: null }], 1000, 4000);
    expect(pts.every((x, i) => !i || x.ms > pts[i - 1].ms)).toBe(true);
    expect(pts[0]).toEqual({ ms: 0, db: 0 });
    expect(pts[pts.length - 1]).toEqual({ ms: 4000, db: 0 });
    for (const ms of [1000, 1001, 1500, 1999, 2000]) expect(at(pts, ms)).toBeLessThanOrEqual(-90);
    for (const ms of [0, 500, 990, 2010, 3999]) expect(at(pts, ms)).toBe(0);
    // 滑過去的那幾毫秒是一路變小，不是一下掉到底
    expect(at(pts, 997)).toBeLessThan(0);
    expect(at(pts, 997)).toBeGreaterThan(-12);
  });

  it("音量曲線：片段從改過的段落中間開始、相鄰兩段不同、完全沒碰到", () => {
    expect(patchPoints([{ startMs: 2000, endMs: 3000, gainDb: null }], 4000, 1000)).toEqual([]);
    expect(patchPoints([], 0, 1000)).toEqual([]);
    const cut = patchPoints([{ startMs: 0, endMs: 9000, gainDb: null }], 2000, 1000);
    expect(cut.every((x) => x.db <= -90)).toBe(true);
    const two = patchPoints([{ startMs: 1000, endMs: 2000, gainDb: 6 }, { startMs: 2000, endMs: 3000, gainDb: -6 }], 0, 4000);
    expect([at(two, 500), at(two, 1500), at(two, 2500), at(two, 3500)]).toEqual([0, 6, -6, 0]);
    expect(two.every((x, i) => !i || x.ms > two[i - 1].ms)).toBe(true);
    // 很短的一段：滑過去的長度不會超過它的一半
    const tiny = patchPoints([{ startMs: 100, endMs: 104, gainDb: 6 }], 0, 200);
    expect(at(tiny, 102)).toBe(6);
    expect(tiny.every((x, i) => !i || x.ms > tiny[i - 1].ms)).toBe(true);
  });

  it("讀檔：格式不對的丟掉，疊在一起的後面蓋前面，音量夾回範圍", () => {
    const got = readStems({ mix: { patches: [{ startMs: 0, endMs: 100, gainDb: null }] }, list: [{ id: "a", mediaId: "ma", patches: [{ startMs: 0, endMs: 1000, gainDb: 3 }, { startMs: 500, endMs: 800, gainDb: null }, { startMs: 9, endMs: 3, gainDb: 1 }, { startMs: 0, endMs: 5 }, "x", { startMs: 2000, endMs: 2500, gainDb: 99 }] }, { id: "b", mediaId: "ma", patches: "x" }] }, () => true);
    expect(got).toEqual({
      mix: { patches: [{ startMs: 0, endMs: 100, gainDb: null }] },
      list: [
        { id: "a", mediaId: "ma", patches: [{ startMs: 0, endMs: 500, gainDb: 3 }, { startMs: 500, endMs: 800, gainDb: null }, { startMs: 800, endMs: 1000, gainDb: 3 }, { startMs: 2000, endMs: 2500, gainDb: 30 }] },
        { id: "b", mediaId: "ma" },
      ],
    });
  });
});
