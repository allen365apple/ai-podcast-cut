// 最後更新：2026-12-26 00:38（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：剪掉與放回的區間運算測試
import { describe, expect, it } from "vitest";
import { activeCuts, baseOf, closeGap, coverage, cutWordIds, planCuts, planRestore } from "./cuts";
import type { Candidate, Transcript } from "./types";

const cut = (startMs: number, endMs: number, over: Partial<Candidate> = {}): Candidate => ({
  id: `${startMs}-${endMs}`, kind: "manual", startMs, endMs, wordIds: [], reason: "", score: 1, source: "user", sentenceId: -1, ...over,
});
const joined = (startMs: number, endMs: number, base: [number, number]) => cut(startMs, endMs, { meta: { join: { base: { startMs: base[0], endMs: base[1] }, reason: "接得順" } } });

/** 每個字 200 ms、中間空 100 ms：0–200、300–500、600–800… */
const tr = (n: number, at: (i: number) => [number, number] = (i) => [i * 300, i * 300 + 200]) =>
  ({ words: Array.from({ length: n }, (_, i) => ({ id: i, startMs: at(i)[0], endMs: at(i)[1], text: "字", prob: 1 })), sentences: [] }) as unknown as Transcript;

describe("activeCuts", () => {
  it("只算自己動手剪、而且有生效的", () => {
    const list = [cut(0, 100), cut(200, 300), cut(400, 500, { source: "rule" })];
    const on = { state: "accepted", origin: "user", at: "" } as const;
    expect(activeCuts(list, { "0-100": on, "200-300": { ...on, state: "rejected" }, "400-500": on }).map((c) => c.id)).toEqual(["0-100"]);
  });
});

describe("planCuts", () => {
  it("碰不到別人的就單獨一段", () => {
    expect(planCuts([cut(0, 100)], [{ startMs: 500, endMs: 900 }])).toEqual({ removeIds: [], add: [{ startMs: 500, endMs: 900 }] });
  });

  it("重疊或貼在一起的併成一段", () => {
    expect(planCuts([cut(0, 500), cut(900, 1200)], [{ startMs: 500, endMs: 1000 }])).toEqual({ removeIds: ["0-500", "900-1200"], add: [{ startMs: 0, endMs: 1200 }] });
  });

  it("本來就剪掉了 → 什麼都不做", () => {
    expect(planCuts([cut(0, 1000)], [{ startMs: 200, endMs: 1000 }])).toEqual({ removeIds: [], add: [] });
  });

  it("一次剪好幾段：碰到同一個舊的只會剩一段", () => {
    const r = planCuts([cut(400, 600)], [{ startMs: 300, endMs: 450 }, { startMs: 550, endMs: 700 }, { startMs: 2000, endMs: 2100 }]);
    expect(r.removeIds).toEqual(["400-600"]);
    expect(r.add).toEqual([{ startMs: 300, endMs: 700 }, { startMs: 2000, endMs: 2100 }]);
  });

  it("併進接順過的剪除時，原本的範圍跟著擴大", () => {
    const r = planCuts([joined(800, 2300, [1000, 2000])], [{ startMs: 2300, endMs: 3000 }]);
    expect(r.add).toEqual([{ startMs: 800, endMs: 3000, join: { base: { startMs: 1000, endMs: 3000 }, reason: "接得順" } }]);
  });
});

describe("planRestore", () => {
  it("從中間放回一段，兩邊留著", () => {
    expect(planRestore([cut(0, 1000)], { startMs: 400, endMs: 600 })).toEqual({ removeIds: ["0-1000"], add: [{ startMs: 0, endMs: 400 }, { startMs: 600, endMs: 1000 }] });
  });

  it("整段放回就沒有剩下的，太短的殘片也不留", () => {
    expect(planRestore([cut(0, 1000)], { startMs: 10, endMs: 1000 })).toEqual({ removeIds: ["0-1000"], add: [] });
  });

  it("那裡沒剪過 → null", () => {
    expect(planRestore([cut(0, 100)], { startMs: 100, endMs: 300 })).toBeNull();
  });

  it("接順過的：放回原本要剪的那段，多剪的也一起回來", () => {
    expect(planRestore([joined(800, 2300, [1000, 2000])], { startMs: 1000, endMs: 2000 })).toEqual({ removeIds: ["800-2300"], add: [] });
  });

  it("接順過的：只放回多剪的那一點，其他照舊", () => {
    expect(planRestore([joined(800, 2300, [1000, 2000])], { startMs: 2100, endMs: 2300 })).toEqual({ removeIds: ["800-2300"], add: [{ startMs: 800, endMs: 2100 }] });
  });
});

describe("coverage", () => {
  it("重疊的剪除不重複算", () => {
    expect(coverage([cut(0, 600), cut(400, 800)], { startMs: 0, endMs: 1000 })).toBeCloseTo(0.8);
  });
  it("byBase 用接順前的範圍", () => {
    const c = joined(800, 2300, [1000, 2000]);
    expect(baseOf(c)).toEqual({ startMs: 1000, endMs: 2000 });
    expect(coverage([c], { startMs: 2000, endMs: 2300 })).toBe(1);
    expect(coverage([c], { startMs: 2000, endMs: 2300 }, true)).toBe(0);
  });
});

describe("cutWordIds", () => {
  it("蓋到一半以上才算剪掉", () => {
    expect(cutWordIds(tr(4), { startMs: 390, endMs: 720 })).toEqual([1, 2]);
    expect(cutWordIds(tr(4), { startMs: 420, endMs: 690 })).toEqual([]);
  });
});

describe("closeGap", () => {
  it("前後的字已經剪掉：中間的停頓一起剪", () => {
    expect(closeGap(tr(4), [cut(0, 200), cut(600, 800)], { startMs: 300, endMs: 500 })).toEqual({ startMs: 200, endMs: 600 });
  });
  it("旁邊的字還在：停頓留著", () => {
    expect(closeGap(tr(4), [cut(0, 200)], { startMs: 600, endMs: 800 })).toEqual({ startMs: 600, endMs: 800 });
  });
  it("空太久的不收，那可能是沒寫出來的笑聲", () => {
    const far = tr(2, (i) => [i * 5000, i * 5000 + 200]);
    expect(closeGap(far, [cut(0, 200)], { startMs: 5000, endMs: 5200 })).toEqual({ startMs: 5000, endMs: 5200 });
  });
});
