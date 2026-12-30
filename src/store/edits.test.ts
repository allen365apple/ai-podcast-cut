// 最後更新：2026-12-31 06:11（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：整則拿回來時，後面還沒重做的不會不見
import { beforeEach, describe, expect, it } from "vitest";
import { newTimeline } from "../tracks/model";
import { addTrack } from "../tracks/ops";
import { useEdits } from "./edits";

const M = "m";
const s = () => useEdits.getState();
const A = newTimeline(M, 1000);
const B = addTrack(A).tl;
const C = addTrack(B).tl;

beforeEach(() => useEdits.setState({ timelines: {}, effects: {}, markers: {}, sections: {}, past: [], future: [], follow: true }));

describe("剪輯的復原", () => {
  it("改一次一筆，復原回到原本的物件，重做再回來", () => {
    expect(s().commit(M, "x", { timeline: A })).toBe(true);
    s().commit(M, "y", { timeline: B }, false);
    expect(s().follow).toBe(false);
    s().undo();
    expect(s().timelines[M]).toBe(A);
    s().undo();
    expect(s().timelines).toEqual({});
    s().undo();
    s().redo();
    s().redo();
    expect(s().timelines[M]).toBe(B);
    expect(s().future).toEqual([]);
  });

  it("沒有變化就不記；新的修改會清掉重做", () => {
    s().commit(M, "x", { timeline: A });
    expect(s().commit(M, "x", { timeline: A })).toBe(false);
    s().undo();
    s().commit(M, "z", { timeline: B });
    expect(s().future).toEqual([]);
    expect(s().past).toHaveLength(1);
  });

  it("同一次拖曳合成一筆，中間插了別的就分開", () => {
    s().commit(M, "音量", { timeline: A }, false, "vol1");
    s().commit(M, "音量", { timeline: B }, false, "vol1");
    expect(s().past).toHaveLength(1);
    s().undo();
    expect(s().timelines).toEqual({});
    s().redo();
    s().addMarker(M, 5);
    s().commit(M, "音量", { timeline: C }, false, "vol1");
    expect(s().past).toHaveLength(3);
  });

  it("一筆修改帶著順手換掉的東西：復原、重做那一筆時各叫一次，別筆不叫", () => {
    const log: string[] = [];
    s().commit(M, "x", { timeline: A }, true, undefined, { undo: () => log.push("undo"), redo: () => log.push("redo") });
    s().commit(M, "y", { timeline: B });
    s().undo();
    expect(log).toEqual([]);
    s().undo();
    s().redo();
    s().redo();
    expect(log).toEqual(["undo", "redo"]);
    // 沒有變化、沒記成一筆的，帶著的東西也不留
    expect(s().commit(M, "y", { timeline: B }, true, undefined, { undo: () => log.push("no"), redo: () => log.push("no") })).toBe(false);
    s().undo();
    expect(log).toEqual(["undo", "redo"]);
  });

  it("只改標記：時間軸與效果還是同一個物件", () => {
    s().commit(M, "x", { timeline: A });
    const before = s();
    s().addMarker(M, 10);
    expect(s().timelines).toBe(before.timelines);
    expect(s().effects).toBe(before.effects);
  });
});

describe("標記與效果", () => {
  it("標記依時間排，改名、移動、刪除都能復原", () => {
    const b = s().addMarker(M, 900);
    const a = s().addMarker(M, 100);
    expect(s().markers[M].map((m) => m.id)).toEqual([a, b]);
    s().updateMarker(M, a, { ms: 2000, title: "笑場" });
    expect(s().markers[M].map((m) => m.id)).toEqual([b, a]);
    s().removeMarker(M, b);
    s().undo();
    expect(s().markers[M]).toHaveLength(2);
    s().removeMarker(M, "沒有這個");
    expect(s().past).toHaveLength(3);
  });

  it("效果同一個 id 會換掉，不會有兩份", () => {
    s().addEffects(M, [{ id: "e", kind: "denoise", startMs: 0, endMs: 10 }], "降噪");
    s().addEffects(M, [{ id: "e", kind: "denoise", startMs: 0, endMs: 20 }], "降噪");
    expect(s().effects[M]).toEqual([{ id: "e", kind: "denoise", startMs: 0, endMs: 20 }]);
    s().removeEffect(M, "e");
    expect(s().effects[M]).toEqual([]);
  });

  it("拉拉桿連續改同一個效果：復原只算一筆", () => {
    s().addEffects(M, [{ id: "a", kind: "echo", startMs: 0, endMs: 10, params: { delayMs: 100 } }], "回音");
    const n = s().past.length;
    s().addEffects(M, [{ id: "b", kind: "echo", startMs: 0, endMs: 10, params: { delayMs: 200 } }], "回音", "fx:echo");
    s().addEffects(M, [{ id: "c", kind: "echo", startMs: 0, endMs: 10, params: { delayMs: 300 } }], "回音", "fx:echo");
    expect(s().past).toHaveLength(n + 1);
    expect(s().effects[M].map((e) => e.id)).toEqual(["c"]);
    s().undo();
    expect(s().effects[M].map((e) => e.id)).toEqual(["a"]);
  });

  it("同一段再套一次同一種效果是換掉，不是疊上去；別種效果與別段不受影響", () => {
    s().addEffects(M, [{ id: "a", kind: "denoise", startMs: 0, endMs: 10, params: { nr: 12 } }], "降噪");
    s().addEffects(M, [{ id: "c", kind: "eq", startMs: 0, endMs: 10 }, { id: "d", kind: "denoise", startMs: 0, endMs: 5 }], "x");
    s().addEffects(M, [{ id: "b", kind: "denoise", startMs: 0, endMs: 10, params: { nr: 20 } }], "降噪");
    expect(s().effects[M].map((e) => e.id).sort()).toEqual(["b", "c", "d"]);
    s().undo();
    expect(s().effects[M].map((e) => e.id).sort()).toEqual(["a", "c", "d"]);
  });
});

it("一次拿回幾步：後面還沒重做的留著；不是接下來那幾步的照舊換掉", () => {
  for (const [l, tl] of [["a", A], ["b", B], ["c", C]] as const) s().commit(M, l, { timeline: tl });
  const [a, b, c] = s().past;
  for (let i = 0; i < 3; i++) s().undo();
  s().shift([], [a, b]);
  expect(s().past).toEqual([a, b]);
  expect(s().future).toEqual([c]);
  s().redo();
  expect(s().timelines[M]).toBe(C);
  s().undo();
  s().shift([b], [c]);
  expect(s().past).toEqual([a, c]);
  expect(s().future).toEqual([]);
});

it("清掉一個檔案：它的復原紀錄一起不見，別的不受影響", () => {
  s().commit(M, "x", { timeline: A });
  s().commit("n", "x", { timeline: B });
  s().clear(M);
  expect(Object.keys(s().timelines)).toEqual(["n"]);
  expect(s().past.map((p) => p.mediaId)).toEqual(["n"]);
});
