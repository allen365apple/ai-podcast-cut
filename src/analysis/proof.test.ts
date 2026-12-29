// 最後更新：2026-12-29 01:44（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：新增：AI 校對的測試（名字都是編的）
import { describe, expect, it } from "vitest";
import { findFixes, parseGlossary } from "./glossary";
import { normText } from "./normalize";
import { normalizeProof, PROOF_MAX, proofFixes, proofLines, proofPrompt, trimPair } from "./proof";
import type { Transcript } from "./types";

const tr = (...lines: string[][]): Transcript => {
  let id = 0;
  let ms = 0;
  const words: Transcript["words"] = [];
  const sentences: Transcript["sentences"] = [];
  const segments: Transcript["segments"] = [];
  lines.forEach((line, s) => {
    const ids = line.map((text) => {
      words.push({ id, segId: s, text, norm: normText(text), startMs: ms, endMs: ms + 200, prob: 1 });
      ms += 250;
      return id++;
    });
    sentences.push({ id: s, wordIds: ids, startMs: words[ids[0]].startMs, endMs: words[ids[ids.length - 1]].endMs, endsWithQuestion: false });
    segments.push({ id: s, startMs: 0, endMs: 0, text: line.join(""), avgLogprob: 0, noSpeechProb: 0, compressionRatio: 1, hallucination: false, wordIds: ids });
  });
  return { words, segments, sentences, vad: [], durationMs: ms, language: "zh", model: "" };
};

describe("AI 回來的清單", () => {
  it("格式不對、太短、沒改、重複的丟掉", () => {
    const got = normalizeProof({
      fixes: [
        { wrong: "米雷", right: "米蕾", why: "來賓的名字" },
        { wrong: "米雷", right: "米磊", why: "重複" },
        { wrong: "方", right: "芳", why: "一個字太危險" },
        { wrong: "Kubo", right: "kubo", why: "只差大小寫" },
        { wrong: "大橋投", right: "", why: "" },
        { wrong: 3, right: "x" },
        null,
        { wrong: "很長".repeat(20), right: "很長", why: "" },
      ],
    });
    expect(got).toEqual([{ wrong: "米雷", right: "米蕾", why: "來賓的名字" }]);
    expect(normalizeProof(null)).toEqual([]);
    expect(normalizeProof({ fixes: "x" })).toEqual([]);
  });

  it("最多收那麼多筆", () => {
    const fixes = Array.from({ length: PROOF_MAX + 30 }, (_, i) => ({ wrong: `錯字${i}`, right: `對字${i}`, why: "" }));
    expect(normalizeProof({ fixes })).toHaveLength(PROOF_MAX);
  });
});

describe("AI 的清單對到逐字稿", () => {
  const t = tr(["米", "雷", "來", "了"], ["林", "曉", "方", "跟", "米", "雷"], ["今", "天", "好"]);
  const glossary = parseGlossary("林小芳 = 林曉方");

  it("每一處都找出來，都算要看上下文", () => {
    const { fixes, lost } = proofFixes(t, [{ wrong: "米雷", right: "米蕾", why: "" }], glossary, findFixes(t, glossary));
    expect(lost).toEqual([]);
    expect(fixes.map((f) => [f.sentence, f.wrong, f.right, f.ask])).toEqual([
      [0, "米雷", "米蕾", true],
      [1, "米雷", "米蕾", true],
    ]);
  });

  it("詞表已經管到的錯字不重複列；跟詞表那邊同一個位置的也不列", () => {
    const known = findFixes(t, glossary);
    expect(proofFixes(t, [{ wrong: "林曉方", right: "林小方", why: "" }], glossary, known)).toEqual({ fixes: [], lost: [] });
    // 位置跟詞表那邊重疊：不列，但也不算「找不到」
    expect(proofFixes(t, [{ wrong: "曉方跟", right: "小芳跟", why: "" }], glossary, known)).toEqual({ fixes: [], lost: [] });
  });

  it("逐字稿裡沒有的寫法（AI 沒照抄）不會列成要改的，但會算進「對不到位置」", () => {
    const lost = { wrong: "阿凸伯", right: "阿土伯", why: "x" };
    expect(proofFixes(t, [lost], glossary, [])).toEqual({ fixes: [], lost: [lost] });
  });

  it("字數塞不進去的還是列出來（next 是 null），讓人自己改", () => {
    const { fixes } = proofFixes(t, [{ wrong: "今天好", right: "很好", why: "" }], glossary, []);
    expect(fixes.map((f) => [f.wrong, f.next])).toEqual([["今天好", null]]);
  });
});

describe("加進詞表之前，把 AI 連著抄的前後文拿掉", () => {
  it("頭尾一樣的字拿掉，至少留兩個字；兩個字以內的要看上下文", () => {
    expect(trimPair("山海隻間的故事", "山海之間的故事")).toEqual({ wrong: "海隻", right: "海之", ask: true });
    expect(trimPair("米雷來了", "米蕾來了")).toEqual({ wrong: "米雷", right: "米蕾", ask: true });
    expect(trimPair("去大橋投逛", "去大橋頭逛")).toEqual({ wrong: "橋投", right: "橋頭", ask: true });
    expect(trimPair("林曉方", "林小芳")).toEqual({ wrong: "曉方", right: "小芳", ask: true });
    expect(trimPair("酷寶久", "Kubo")).toEqual({ wrong: "酷寶久", right: "Kubo", ask: false });
  });
});

describe("給 AI 的話", () => {
  it("一句一行，帶著詞表的正確寫法和使用者交代的話", () => {
    const t = tr(["米", "雷", "來", "了"], [" OK", " 好"]);
    expect(proofLines(t)).toEqual(["米雷來了", "OK 好"]);
    const p = proofPrompt(t, parseGlossary("林小芳 = 林曉方\nKubo"), "用繁體中文寫。", "來賓叫米蕾");
    expect(p).toContain("林小芳、Kubo");
    expect(p).not.toContain("林曉方");
    expect(p).toContain("剪輯的人交代：\n來賓叫米蕾");
    expect(p.endsWith("米雷來了\nOK 好")).toBe(true);
  });
});
