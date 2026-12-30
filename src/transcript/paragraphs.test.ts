// 最後更新：2026-12-31 03:16（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：剪掉一整句的記號寫開頭幾個字
import { describe, expect, it } from "vitest";
import type { Sentence, Word } from "../analysis/types";
import { cutWordIds } from "../analysis/cuts";
import { around, caretAt, cutRuns, keepOpen, lineHeight, lines, paragraphs, peek, picked, spaced, stillOpen, textOfSelection } from "./paragraphs";

/** 每句 n 個字、每字 100 ms，後面停 gap 毫秒。 */
function make(list: [n: number, gap: number][]): Sentence[] {
  let id = 0;
  let at = 0;
  return list.map(([n, gap], i) => {
    const wordIds = Array.from({ length: n }, () => id++);
    const s = { id: i, wordIds, startMs: at, endMs: at + n * 100, endsWithQuestion: false };
    at = s.endMs + gap;
    return s;
  });
}
const sizes = (list: [number, number][]) => paragraphs(make(list)).map((p) => p.sentences.length);
const word = (id: number, startMs: number, endMs: number): Word => ({ id, segId: 0, text: "字", norm: "字", startMs, endMs, prob: 1 });

it("剪掉的記號：一整句以上寫開頭十個字，句子中間少幾個字不寫", () => {
  const words = [..."呃我重講一次喔你可以坐在旁邊"].map((text, id) => ({ ...word(id, id * 100, id * 100 + 90), text }));
  const ids = (from: number, to: number) => ({ wordIds: words.slice(from, to + 1).map((w) => w.id) });
  expect(peek(words, ids(0, 6), { from: 0, to: 6 })).toBe("呃我重講一次喔");
  expect(peek(words, ids(0, 6), { from: 0, to: 13 })).toBe("呃我重講一次喔你可以…");
  expect(peek(words, ids(0, 6), { from: 1, to: 3 })).toBe("");
});

describe("併成段落", () => {
  it("每一句都在、順序不變，一段不超過上限", () => {
    const s = make(Array.from({ length: 200 }, (_, i) => [(i % 14) + 3, (i * 37) % 90]));
    const p = paragraphs(s);
    expect(p.flatMap((x) => x.sentences)).toEqual(s);
    for (const x of p) expect(x.sentences.reduce((n, y) => n + y.wordIds.length, 0)).toBeLessThanOrEqual(95);
  });
  it("在停頓最長的地方換段", () => expect(sizes([[20, 0], [20, 0], [10, 300], [20, 50], [20, 0], [20, 0]])[0]).toBe(3));
  it("停很久就換段，但只講了幾個字的不自成一段", () => {
    expect(sizes([[30, 900], [30, 0]])).toEqual([1, 1]);
    expect(sizes([[5, 900], [30, 0]])).toEqual([2]);
  });
  it("一句就超過上限也放得下；空的句子跳過", () => {
    expect(sizes([[150, 0], [10, 0]])).toEqual([1, 1]);
    expect(paragraphs([{ id: 0, wordIds: [], startMs: 0, endMs: 0, endsWithQuestion: false }])).toEqual([]);
  });
  it("一句一行：每一句都在，記得哪幾句是一段的開頭", () => {
    const s = make([[30, 900], [30, 0], [10, 0]]);
    const x = lines(paragraphs(s));
    expect(x.map((p) => p.sentences)).toEqual(s.map((y) => [y]));
    expect(x.map((p) => p.lead)).toEqual([true, true, false]);
    expect(new Set(x.map((p) => p.key)).size).toBe(3);
  });
  it("字 16px 的時候行高跟以前一樣是兩倍，放大之後沒有那麼鬆", () => {
    expect(lineHeight(16)).toBe(32);
    expect(lineHeight(44) / 44).toBeLessThan(1.75);
  });
  it("行距可以調鬆調緊，再緊也比字高", () => {
    expect(lineHeight(16, 150)).toBe(48);
    expect(lineHeight(16, 70)).toBe(22);
    expect(lineHeight(40, 10)).toBe(46);
  });
});

describe("剪掉的字", () => {
  const words = Array.from({ length: 10 }, (_, i) => word(i, i * 100, i * 100 + 100));
  it("連著的收成一串", () => {
    expect(cutRuns(words, new Set([5, 2, 3, 9]))).toEqual([
      { from: 2, to: 3, startMs: 200, endMs: 400 },
      { from: 5, to: 5, startMs: 500, endMs: 600 },
      { from: 9, to: 9, startMs: 900, endMs: 1000 },
    ]);
  });
  it("點開的那一串：放回來一部分還開著，旁邊又剪了就收起來", () => {
    const run = (from: number, to: number) => ({ from, to, startMs: 0, endMs: 0 });
    const opened = new Set([5, 6, 7, 8, 9, 10]);
    expect(stillOpen(run(5, 10), opened)).toBe(true);
    expect(stillOpen(run(7, 10), opened)).toBe(true);
    expect(stillOpen(run(5, 14), opened)).toBe(false);
    expect(stillOpen(run(5, 10), null)).toBe(false);
  });
  it("放回來的字又剪掉：要收起來，不是一剪就攤開", () => {
    const opened = new Set([5, 6, 7, 8]);
    const left = keepOpen(opened, new Set([7, 8, 20]));
    expect([...(left ?? [])]).toEqual([7, 8]);
    expect(stillOpen({ from: 5, to: 8, startMs: 0, endMs: 0 }, left)).toBe(false);
    expect(keepOpen(opened, new Set([5, 6, 7, 8, 9]))).toBe(opened);
    expect(keepOpen(opened, new Set([20]))).toBeNull();
  });
  it("微調時放回來的字，按復原又剪掉：照樣開著；整段都放回來還是收起來", () => {
    const opened = new Set([5, 6, 7, 8]);
    const left = keepOpen(opened, new Set([7, 8]), new Set([5, 6]));
    expect(stillOpen({ from: 5, to: 8, startMs: 0, endMs: 0 }, left)).toBe(true);
    expect(keepOpen(opened, new Set([20]), new Set([5, 6]))).toBeNull();
  });
  it("接起來的前後文：剪掉的跳過，英文字之間空一格，沒有字就留白", () => {
    const w = ["我", "覺得", "podcast", "really", "很", "難", "做", "啊"].map((text, id) => ({ ...word(id, id * 100, id * 100 + 100), text }));
    const run = (from: number, to: number) => ({ from, to, startMs: 0, endMs: 0 });
    expect(around(w, new Set([4, 5]), run(4, 5))).toEqual({ before: "…really", after: "做啊…" });
    expect(around(w, new Set([1, 3, 4]), run(3, 4))).toEqual({ before: "…podcast", after: "難做啊…" });
    expect(around(w, new Set([4]), run(4, 4)).before).toBe("…really");
    expect(around(w, new Set([0, 1]), run(0, 1))).toEqual({ before: "", after: "podcast…" });
    expect(around(w, new Set([6, 7]), run(6, 7))).toEqual({ before: "…really很難", after: "" });
  });
  it("停著的游標：剪掉的字跳過，落在停頓裡就是下一個字", () => {
    const w = [word(0, 0, 250), word(1, 300, 550), word(2, 600, 850), word(3, 900, 1150)];
    expect(caretAt(w, 1, 300, new Set())).toBe(1);
    expect(caretAt(w, 1, 580, new Set())).toBe(2);
    // 剪掉第 1、2 個字之後，播放線停在剪掉的地方的結尾
    expect(caretAt(w, 2, 880, new Set([1, 2]))).toBe(3);
    expect(caretAt(w, 1, 300, new Set([1, 2]))).toBe(3);
    expect(caretAt(w, -1, 0, new Set())).toBe(0);
    expect(caretAt(w, 3, 2000, new Set())).toBe(-1);
    expect(caretAt([], -1, 0, new Set())).toBe(-1);
  });
  it("反白的就是會剪掉的：前後的字時間疊在一起也不多選", () => {
    const w = [word(0, 0, 220), word(1, 200, 400), word(2, 390, 600)];
    const sel = { startMs: 200, endMs: 400 };
    expect(w.filter((x) => picked(x, sel)).map((x) => x.id)).toEqual([1]);
    expect(cutWordIds(w, sel)).toEqual([1]);
    expect(picked(w[1], null)).toBe(false);
  });
});

describe("選到的字複製成文字", () => {
  const sentences = make([[30, 100], [30, 900], [3, 0]]);
  const words: Word[] = sentences.flatMap((s) => s.wordIds.map((id, i) => ({ id, segId: 0, startMs: s.startMs + i * 100, endMs: s.startMs + i * 100 + 100, text: i ? "字" : `頭${s.id}`, norm: "", prob: 1 })));
  const t = { words, sentences };
  const all = { startMs: 0, endMs: 1e6 };
  it("分行跟畫面一樣：段落裡句子空一格、換段換行；一句一行就每句換行", () => {
    const z = "字".repeat(29);
    expect(textOfSelection(t, all, new Set(), true)).toBe(`頭0${z} 頭1${z}\n頭2字字`);
    expect(textOfSelection(t, all, new Set(), false)).toBe(`頭0${z}\n頭1${z}\n頭2字字`);
  });
  it("句子結尾有標點就不再空一格", () => {
    const w = words.map((x) => (x.id === 29 ? { ...x, text: "字，" } : x));
    expect(textOfSelection({ words: w, sentences }, all, new Set(), true)).toContain("字，頭1");
  });
  it("只拿選到的；剪掉的字不帶，全部都剪掉了才給", () => {
    const s = sentences[2];
    const sel = { startMs: s.startMs, endMs: s.endMs };
    expect(textOfSelection(t, sel, new Set(), true)).toBe("頭2字字");
    expect(textOfSelection(t, sel, new Set([s.wordIds[1]]), true)).toBe("頭2字");
    expect(textOfSelection(t, sel, new Set(s.wordIds), true)).toBe("頭2字字");
  });
});

it("英文字之間空一格，中文連著排", () => {
  expect(spaced("我", "們")).toBe("我");
  expect(spaced(" You", "Tube")).toBe("You ");
  expect(spaced("AI", "工具")).toBe("AI");
  expect(spaced("AI", undefined)).toBe("AI");
});
