// 最後更新：2026-12-26 05:45（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增測試
import { expect, it } from "vitest";
import { mergeRegions, planDuck, voiceOut } from "./duck";

it("mergeRegions：靠太近的併成一段，反過來的丟掉", () => {
  expect(mergeRegions([{ startMs: 5, endMs: 9 }, { startMs: 0, endMs: 3 }, { startMs: 20, endMs: 10 }], 2)).toEqual([{ startMs: 0, endMs: 9 }]);
});

it("voiceOut：剪掉的不見，後面的往前", () => {
  const keeps = [{ srcStartMs: 0, srcEndMs: 1000, outStartMs: 0 }, { srcStartMs: 5000, srcEndMs: 9000, outStartMs: 1000 }];
  expect(voiceOut([{ startMs: 500, endMs: 6000 }, { startMs: 7000, endMs: 7500 }], keeps)).toEqual([{ startMs: 500, endMs: 2000 }, { startMs: 3000, endMs: 3500 }]);
});

it("planDuck：開口前先壓、講完再回來；從說話中間開始的一開頭就是低的", () => {
  const voice = [{ startMs: 10_000, endMs: 12_000 }];
  expect(planDuck(voice, 5000, 10_000)).toEqual([{ ms: 0, db: 0 }, { ms: 4750, db: 0 }, { ms: 5000, db: -9 }, { ms: 7000, db: -9 }, { ms: 7700, db: 0 }, { ms: 10_000, db: 0 }]);
  expect(planDuck(voice, 11_000, 500)).toEqual([{ ms: 0, db: -9 }, { ms: 500, db: -9 }]);
  expect(planDuck(voice, 30_000, 500)).toEqual([]);
});

it("planDuck：兩句話隔不到 1.5 秒不放開", () => {
  const p = planDuck([{ startMs: 1000, endMs: 2000 }, { startMs: 3000, endMs: 4000 }], 0, 10_000);
  expect(p.filter((x) => x.ms > 1000 && x.ms < 4000)).toEqual([]);
});
