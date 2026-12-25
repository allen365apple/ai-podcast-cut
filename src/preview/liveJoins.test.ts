// 最後更新：2026-12-26 02:30（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：測接點淡化長度
import { describe, expect, it } from "vitest";
import { buildEdl } from "../analysis/edl/build";
import { MIN_HALF_MS } from "./joinCover";
import { liveJoins } from "./liveJoins";
import type { Candidate, DecisionMap } from "../analysis/types";

const cut = (startMs: number, endMs: number) => ({ id: `${startMs}`, kind: "manual", source: "user", startMs, endMs, wordIds: [], score: 1, reason: "" }) as unknown as Candidate;
const edlOf = (cuts: Candidate[]) => buildEdl({ words: [], sentences: [], vad: [], durationMs: 60_000 }, cuts, Object.fromEntries(cuts.map((c) => [c.id, { state: "accepted" }])) as unknown as DecisionMap);

describe("liveJoins", () => {
  it("大塊淡 0.1 秒一邊、小塊只防喀聲；頭尾剪掉的也算", () => {
    const j = liveJoins(edlOf([cut(0, 2000), cut(10_000, 15_000), cut(30_000, 30_300), cut(58_000, 60_000)]), 60_000);
    expect(j).toEqual([
      { startMs: 0, endMs: 2000, halfMs: MIN_HALF_MS },
      { startMs: 10_000, endMs: 15_000, halfMs: 100 },
      { startMs: 30_000, endMs: 30_300, halfMs: MIN_HALF_MS },
      { startMs: 58_000, endMs: 60_000, halfMs: MIN_HALF_MS },
    ]);
  });
  it("沒剪過就沒有接點；只下刀不算", () => {
    expect(liveJoins(edlOf([]), 60_000)).toEqual([]);
    expect(liveJoins(buildEdl({ words: [], sentences: [], vad: [], durationMs: 60_000, splits: [{ id: "s", ms: 5000 }] as never }, [], {}), 60_000)).toEqual([]);
  });
});
