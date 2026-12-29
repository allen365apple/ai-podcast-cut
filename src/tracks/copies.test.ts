// 最後更新：2026-12-29 20:52（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增測試：複製出來的精華和正片分得開
import { describe, expect, it } from "vitest";
import { copiesOf } from "./copies";
import { derive, toOut } from "./derive";
import type { Clip, Timeline } from "./model";
import { cutSource, holesOf, rememberRemoved, restoreSource } from "./ops";

const S = 1000;
/** 秒：[來源起點, 來源終點, 名字]，一段接一段。 */
const tl = (...list: [number, number, string?][]): Timeline => {
  let at = 0;
  const clips = list.map(([a, b, name], i): Clip => {
    const c = { id: `c${i}`, mediaId: "m", inMs: a * S, outMs: b * S, startMs: at, ...(name ? { name } : {}) };
    at += (b - a) * S;
    return c;
  });
  return { autoJoin: true, tracks: [{ id: "main", kind: "main", clips }] };
};
const copies = (t: Timeline) => [...copiesOf(t, "m")].sort();
const src = (t: Timeline) => t.tracks[0].clips.map((c) => [c.inMs / S, c.outMs / S]);

describe("哪幾段是複製出來的", () => {
  it("沒有複製、只是剪過", () => expect(copies(tl([0, 10], [20, 60]))).toEqual([]));
  it("精華在最前面，正片剪了很多刀", () => expect(copies(tl([40, 45], [0, 10], [12, 30], [31, 60]))).toEqual(["c0"]));
  it("精華就是正片開頭那幾句", () => {
    expect(copies(tl([0, 10], [0, 60]))).toEqual(["c0"]);
    expect(copies(tl([0, 10], [2, 60]))).toEqual(["c0"]);
  });
  it("貼在正片中間", () => {
    const t = tl([0, 10], [40, 45], [10, 60]);
    expect(copies(t)).toEqual(["c1"]);
    expect(toOut(derive(t, "m", 60 * S), 42 * S)).toBe(47 * S);
    expect(copies(tl([0, 10], [40, 45], [10, 38], [39, 60]))).toEqual(["c1"]);
  });
  it("貼在正片最後面", () => expect(copies(tl([0, 60], [40, 45]))).toEqual(["c1"]));
  it("好幾小段接成的精華", () => expect(copies(tl([40, 45], [10, 12], [30, 33], [0, 60]))).toEqual(["c0", "c1", "c2"]));
  it("只是搬到前面，不是複製", () => expect(copies(tl([40, 45], [0, 40], [45, 60]))).toEqual([]));
  it("交叉淡化借的一點聲音不算", () => expect(copies(tl([0, 10], [9.8, 60]))).toEqual([]));
  it("精華裡有幾句正片已經剪掉了，照樣是精華", () => expect(copies(tl([40, 45], [0, 41], [44.5, 60]))).toEqual(["c0"]));
  it("取過名字的，正片整段剪掉了也還是精華", () => expect(copies(tl([40, 45, "開頭精華"], [0, 40], [45, 60]))).toEqual(["c0"]));
});

describe("正片剪掉什麼，跟精華無關", () => {
  const t = tl([40, 45, "開頭精華"], [0, 41], [44, 60]);
  it("精華還留著的，正片一樣算剪掉", () => expect(holesOf(t, "m", 60 * S)).toEqual([{ startMs: 41 * S, endMs: 44 * S }]));
  it("放回來是回到正片，精華不動", () => {
    const back = restoreSource(t, "m", { startMs: 41 * S, endMs: 44 * S }, 60 * S);
    expect(src(back)).toEqual([[40, 45], [0, 60]]);
    expect(copies(back)).toEqual(["c0"]);
  });
  it("一起剪掉的，放回來只回到正片，不會跑進精華", () => {
    const from = tl([40, 45, "開頭精華"], [0, 60]);
    const r = { startMs: 42 * S, endMs: 43 * S };
    const cut = rememberRemoved(from, cutSource(from, "m", [r]), "m", [r]);
    expect(src(cut)).toEqual([[40, 42], [43, 45], [0, 42], [43, 60]]);
    const back = restoreSource(cut, "m", r, 60 * S);
    expect(src(back)).toEqual([[40, 42], [43, 45], [0, 60]]);
    expect(back.tracks[0].clips[2].name).toBeUndefined();
  });
});
