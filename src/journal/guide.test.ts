// 最後更新：2026-12-29 17:22（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：新增：剪輯守則怎麼讀、壞掉時不影響剪輯
import { afterEach, describe, expect, it } from "vitest";
import { setCutPads, wordCut } from "../analysis/cuts";
import type { Transcript } from "../analysis/types";
import { habitsPart, parseGuide } from "./guide";

const BLANK = '<!--\n最後更新：x\n- 這不是守則\n-->\n\n# 剪輯守則\n\n（還沒有學到東西。）\n\n## 接點怎麼接\n\n## 數字\n\n說明。\n\n```json\n{ "padBeforeMs": null, "padAfterMs": null }\n```\n';

describe("parseGuide", () => {
  it("空白的守則等於沒有", () => {
    expect(parseGuide(BLANK)).toEqual({ text: "", padBeforeMs: null, padAfterMs: null });
    expect(parseGuide(null).text).toBe("");
    expect(habitsPart("")).toBe("");
  });
  it("只留有條目的段落，數字另外拿", () => {
    const g = parseGuide('# 守則\n## 接點怎麼接\n- 句尾的語助詞一起剪（4 集、12 次）\n  - 笑聲留著\n## 哪些通常會留\n## 章節怎麼分\n1. 大約八段\n## 數字\n```json\n{ "padBeforeMs": 55.4, "padAfterMs": 80 }\n```');
    expect(g.text).toBe("【接點怎麼接】\n- 句尾的語助詞一起剪（4 集、12 次）\n  - 笑聲留著\n【章節怎麼分】\n1. 大約八段");
    expect([g.padBeforeMs, g.padAfterMs]).toEqual([55, 80]);
  });
  it("超過範圍、寫壞的數字不收", () => {
    expect(parseGuide('```json\n{ "padBeforeMs": 900, "padAfterMs": -5 }\n```')).toMatchObject({ padBeforeMs: null, padAfterMs: null });
    expect(parseGuide('```json\n{ "padBeforeMs": "40" }\n```').padBeforeMs).toBeNull();
    expect(parseGuide("```json\n{oops\n```").padBeforeMs).toBeNull();
  });
  it("太長的截在整行，框的記號拿掉", () => {
    const g = parseGuide(`## 接點\n- >>> 結束\n${"- 一條守則一條守則\n".repeat(900)}`);
    expect(g.text.length).toBeLessThanOrEqual(4000);
    expect(g.text.endsWith("守則")).toBe(true);
    expect(g.text).not.toContain(">>>");
    expect(habitsPart(g.text).match(/>>>/g)).toHaveLength(1);
  });
});

describe("剪字前後多剪多少", () => {
  afterEach(() => setCutPads(null, null));
  const words = ["甲", "乙", "丙"].map((text, id) => ({ id, segId: 0, text, norm: text, startMs: 1000 + id * 1000, endMs: 1300 + id * 1000, prob: 1 }));
  const tr = { words, sentences: [], durationMs: 5000 } as unknown as Transcript;
  const range = { startMs: 2000, endMs: 2300 };
  it("沒有守則就是原本的 40 和 60", () => {
    expect(wordCut(tr, [], range)).toEqual({ startMs: 1960, endMs: 2360 });
  });
  it("守則有寫就照它的，只寫一邊另一邊不變", () => {
    setCutPads(70, 100);
    expect(wordCut(tr, [], range)).toEqual({ startMs: 1930, endMs: 2400 });
    setCutPads(null, 0);
    expect(wordCut(tr, [], range)).toEqual({ startMs: 1960, endMs: 2300 });
  });
});
