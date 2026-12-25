// 最後更新：2026-12-26 00:49（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：接點規則的測試
import { describe, expect, it } from "vitest";
import { joinedCut, joinedSentences, joinPrompt, joinSpot, normalizeJoin } from "./join";
import { cutRangeOf } from "./outline";
import type { Candidate, Transcript } from "./types";

/** 第 i 句：i×10 秒開始、講 8 秒。 */
const n = 80;
const words = Array.from({ length: n }, (_, i) => ({ id: i, startMs: i * 10_000, endMs: i * 10_000 + 8000, text: `第${i}句`, prob: 1 }));
const T = { words, sentences: words.map((w) => ({ id: w.id, wordIds: [w.id], startMs: w.startMs, endMs: w.endMs })), durationMs: n * 10_000 } as unknown as Transcript;
const cut = (from: number, to: number, meta?: Record<string, unknown>) => ({ id: `${from}-${to}`, source: "user", ...cutRangeOf(T, from, to), ...(meta ? { meta } : {}) }) as unknown as Candidate;

describe("joinSpot", () => {
  it("找到前後兩句，兩邊最多各 30 句", () => {
    const c = cut(40, 49);
    expect(joinSpot(T, [c], c)).toEqual({ before: 39, after: 50, first: 10, last: 79 });
  });

  it("碰到別的剪除就停，不拿已經剪掉的句子來接", () => {
    const c = cut(40, 49);
    expect(joinSpot(T, [cut(30, 34), c, cut(55, 60)], c)).toMatchObject({ first: 35, last: 54 });
  });

  it("剪在最前面、最後面、或只刪了幾個字：沒有怎麼接的問題", () => {
    for (const c of [cut(0, 5), cut(70, 79), { ...cut(40, 40), startMs: 401_000, endMs: 403_000 } as Candidate]) expect(joinSpot(T, [c], c)).toBeNull();
  });
});

describe("normalizeJoin", () => {
  const c = cut(40, 49);
  const spot = joinSpot(T, [c], c)!;
  const ask = (lastKeep: unknown, firstResume: unknown) => normalizeJoin({ lastKeep, firstResume, reason: " 前一句 講完了 " }, T, spot);

  it("多剪前面兩句、還回後面一句", () => {
    const p = ask(37, 49)!;
    expect(p).toEqual({ range: cutRangeOf(T, 38, 48), reason: "前一句 講完了", same: false });
    expect(joinedCut(c, p).join.base).toEqual(cutRangeOf(T, 40, 49));
  });

  it("原本就順 → same", () => {
    expect(ask(39, 50)?.same).toBe(true);
  });

  it("超出範圍、順序反了、整塊還回來、不是整數：都不收", () => {
    for (const [a, b] of [[20, 50], [39, 70], [48, 49], [44, 43], [47, 48], ["39", 50], [39.5, 50]]) expect(ask(a, b)).toBeNull();
    expect(normalizeJoin(null, T, spot)).toBeNull();
  });

  it("再接一次時，從原本的範圍重算", () => {
    const again = cut(38, 48, { join: { base: cutRangeOf(T, 40, 49), reason: "" } });
    expect(joinSpot(T, [again], again)).toMatchObject({ before: 39, after: 50 });
    expect(joinedSentences(T, again)).toEqual({ left: 37, right: 49 });
  });
});

it("提示詞寫清楚能挑的範圍；剪掉的太長就省略中間", () => {
  const c = cut(20, 69);
  const p = joinPrompt(T, joinSpot(T, [c], c)!, "用繁體中文書寫。");
  expect(p).toContain("lastKeep 只能是 7 到 27");
  expect(p).toContain("firstResume 只能是 62 到 79");
  expect(p).toContain("中間省略");
  expect(p).not.toContain("第45句");
  expect(p).toContain("用繁體中文書寫。");
});
