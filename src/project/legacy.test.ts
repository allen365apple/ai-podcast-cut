// 最後更新：2026-12-26 05:45（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增測試
// 舊專案檔轉成軌道與片段：轉完聽起來要跟以前一樣。
import { describe, expect, it } from "vitest";
import type { Word } from "../analysis/types";
import { endOf, type Timeline } from "../tracks/model";
import { hasLegacyEdits, migrate, type Legacy } from "./legacy";

const D = 20_000;
/** 每個字 800 毫秒、中間空 200 毫秒。 */
const words = Array.from({ length: 20 }, (_, i) => ({ id: i, startMs: i * 1000, endMs: i * 1000 + 800, text: "字", prob: 1 }) as unknown as Word);
const cut = (id: string, startMs: number, endMs: number, more = {}) => ({ id, source: "user", startMs, endMs, wordIds: [], ...more });
const accept = (...ids: string[]) => Object.fromEntries(ids.map((id) => [id, { state: "accepted", origin: "user" }]));
const go = (r: Legacy, w: Word[] = []) => migrate(r, "m", D, w);
const spans = (t: Timeline, i = 0) => t.tracks[i].clips.map((c) => [c.inMs, c.outMs, c.startMs]);

it("hasLegacyEdits：空的、只有降噪的不用轉", () => {
  expect(hasLegacyEdits({ candidates: [], splits: [] })).toBe(false);
  expect(hasLegacyEdits({ effects: [{ kind: "denoise" }] })).toBe(false);
  expect(hasLegacyEdits({ effects: [{ kind: "gain" }] })).toBe(true);
  expect(hasLegacyEdits({ splits: [{}] })).toBe(true);
});

describe("剪除與切點", () => {
  it("剪掉的不見、後面接上；沒接受的與規則挑的不算", () => {
    const candidates = [cut("a", 2000, 5000), cut("b", 8000, 9000), cut("c", 12_000, 13_000, { source: "rule" })];
    expect(spans(go({ candidates, decisions: { ...accept("a", "c"), b: { state: "rejected" } } }))).toEqual([[0, 2000, 0], [5000, D, 2000]]);
  });
  it("對齊字的剪除，前後照以前輸出的規則多剪一點", () => {
    const candidates = [cut("a", 3000, 4800, { wordIds: [3, 4] })];
    expect(spans(go({ candidates, decisions: accept("a") }, words))).toEqual([[0, 2960, 0], [4860, D, 2960]]);
  });
  it("重疊的併成一段", () => {
    expect(spans(go({ candidates: [cut("a", 2000, 5000), cut("b", 4000, 6000)], decisions: accept("a", "b") }))).toEqual([[0, 2000, 0], [6000, D, 2000]]);
  });
  it("AI 接順的紀錄跟著走", () => {
    const join = { base: { startMs: 2500, endMs: 4500 }, reason: "順" };
    expect(go({ candidates: [cut("a", 2000, 5000, { meta: { join } })], decisions: accept("a") }).tracks[0].clips[1].join).toEqual(join);
  });
  it("切點變成兩段；留白的變成空白，自動接合就關著", () => {
    const t = go({ splits: [{ id: "s", ms: 4000 }, { id: "g", ms: 9000, gapMs: 500 }] });
    expect(spans(t)).toEqual([[0, 4000, 0], [4000, 9000, 4000], [9000, D, 9500]]);
    expect(t.autoJoin).toBe(false);
    expect(go({ splits: [{ id: "s", ms: 4000 }] }).autoJoin).toBe(true);
  });
  it("貼上的插在原本的位置", () => {
    expect(spans(go({ pastes: [{ id: "p", srcStartMs: 1000, srcEndMs: 2000, atMs: 5000 }] }))).toEqual([[0, 5000, 0], [1000, 2000, 5000], [5000, D, 6000]]);
  });
});

it("靜音、音量、淡入淡出變成片段的設定", () => {
  const t = go({
    effects: [
      { kind: "mute", startMs: 1000, endMs: 2000 },
      { kind: "gain", startMs: 5000, endMs: 6000, db: -4 },
      { kind: "fade_in", startMs: 0, endMs: 800 },
      { kind: "fade_out", startMs: 19_000, endMs: D },
      { kind: "denoise", startMs: 0, endMs: 1000 },
    ],
  });
  const at = (ms: number) => t.tracks[0].clips.find((c) => c.startMs <= ms && endOf(c) > ms)!;
  expect(at(1500).muted).toBe(true);
  expect(at(5500).gainDb).toBe(-4);
  expect(at(0).fadeInMs).toBe(800);
  expect(at(19_500).fadeOutMs).toBe(1000);
  expect(at(3000)).not.toHaveProperty("gainDb");
});

it("配樂與音效各放一條軌，疊在一起的多開一條；釘在錄音上的跟著剪完的位置", () => {
  const o = (mediaId: string, lane: string, outStartMs: number, more = {}) => ({ lane, mediaId, srcInMs: 0, srcOutMs: 3000, outStartMs, gainDb: -18, fadeInMs: 100, fadeOutMs: 0, ...more });
  const t = go({ candidates: [cut("a", 2000, 5000)], decisions: accept("a"), overlays: [o("x", "music", 0, { points: [{ ms: 0, db: -9 }] }), o("y", "music", 1000), o("z", "sfx", 0, { anchorSrcMs: 6000 })] });
  expect(t.tracks.map((x) => [x.name, x.duck, x.clips.map((c) => [c.mediaId, c.startMs])])).toEqual([
    [undefined, undefined, [["m", 0], ["m", 2000]]],
    ["配樂", true, [["x", 0]]],
    ["配樂", undefined, [["y", 1000]]],
    ["音效", undefined, [["z", 3000]]],
  ]);
  expect(t.tracks[1].clips[0]).toMatchObject({ gainDb: -18, fadeInMs: 100 });
});

it("壞掉的資料不會變成 NaN", () => {
  const t = go({ candidates: ["x", null, cut("a", NaN, 5)] as never, decisions: accept("a"), splits: [{ ms: "abc" }], pastes: [{ srcStartMs: 5, srcEndMs: 1, atMs: 0 }], overlays: [{ mediaId: "q" }], effects: [{ kind: "gain", startMs: 3 }] });
  expect(spans(t)).toEqual([[0, D, 0]]);
});
