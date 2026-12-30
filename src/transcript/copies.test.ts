// 最後更新：2026-12-30 13:36（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增測試：每一份的每一段都認得出是哪一份，只有第一段是開頭
import { describe, expect, it } from "vitest";
import type { Sentence, Word } from "../analysis/types";
import { derive } from "../tracks/derive";
import type { Clip, Timeline } from "../tracks/model";
import { cutOnTrack } from "../tracks/ops";
import { quoteOf } from "../assistant/quote";
import type { Transcript } from "../analysis/types";
import { allText, COPY_AT, copyCut, nowInShown, originOf, pickBetween, shownOf, withCopies, type Shown } from "./copies";
import { lines, paragraphs, textOfSelection } from "./paragraphs";

const S = 1000;
/** 60 個字，一秒一個（唸 0.8 秒），五個字一句。 */
const words = Array.from({ length: 60 }, (_, i): Word => ({ id: i, segId: 0, text: String.fromCharCode(0x4e00 + i), norm: "", startMs: i * S, endMs: i * S + 800, prob: 1 }));
const sentences = Array.from({ length: 12 }, (_, i): Sentence => ({ id: i, wordIds: [0, 1, 2, 3, 4].map((x) => i * 5 + x), startMs: i * 5 * S, endMs: i * 5 * S + 4800, endsWithQuestion: false }));
const t = { words, sentences, segments: [], vad: [], durationMs: 60 * S, language: "zh", model: "" } as Transcript;
const tl = (...list: [number, number, string?][]): Timeline => {
  let at = 0;
  const clips = list.map(([a, b, name], i): Clip => {
    const c = { id: `c${i}`, mediaId: "m", inMs: a * S, outMs: b * S, startMs: at, ...(name ? { name } : {}) };
    at += (b - a) * S;
    return c;
  });
  return { autoJoin: true, tracks: [{ id: "main", kind: "main", clips }] };
};
const at = (x: Timeline) => derive(x, "m", 60 * S, words);
const said = (s: Shown) => s.copies.map((p) => p.sentences.map((x) => x.wordIds.map((id) => originOf(s, id))));
const order = (x: Timeline) => {
  const d = at(x);
  const s = shownOf(t, d);
  return lines(withCopies(paragraphs(sentences), s, d)).map((p) => (p.copy === undefined ? p.id : `${p.copy.name}*${originOf(s, p.sentences[0].wordIds[0])}`));
};
const FRONT = tl([40, 45, "開頭精華"], [0, 60]);

describe("精華有自己的一段字", () => {
  it("沒有複製就是原本那些字，同一個陣列", () => {
    const s = shownOf(t, at(tl([0, 10], [20, 60])));
    expect(s.words).toBe(words);
    expect(s.copies).toEqual([]);
  });
  it("字接在正片後面，時間是成品的，一路往後", () => {
    const s = shownOf(t, at(FRONT));
    expect(said(s)).toEqual([[[40, 41, 42, 43, 44]]]);
    expect(s.words[61]).toMatchObject({ id: 61, startMs: COPY_AT, endMs: COPY_AT + 800 });
    expect(s.words.every((w, i) => w.id === i && (!i || w.startMs >= s.words[i - 1].startMs))).toBe(true);
  });
  it("正片剪一刀，精華那份沒變就回同一個物件；改了錯字才換", () => {
    const s = shownOf(t, at(FRONT));
    expect(shownOf(t, at(tl([40, 45, "開頭精華"], [0, 20], [25, 60])))).toBe(s);
    const fixed = { ...t, words: words.map((w) => (w.id === 41 ? { ...w, text: "改" } : w)) };
    expect(shownOf(fixed, at(FRONT)).words[62].text).toBe("改");
  });
  it("精華裡剪掉的字不列；同一句還是同一句", () => expect(said(shownOf(t, at(tl([40, 42, "x"], [43, 45, "x"], [0, 60]))))).toEqual([[[40, 41, 43, 44]]]));
  it("同一句放兩次，算兩句", () => {
    const s = shownOf(t, at(tl([40, 45, "x"], [40, 45, "x"], [0, 60])));
    expect(said(s)).toEqual([[[40, 41, 42, 43, 44], [40, 41, 42, 43, 44]]]);
    expect(new Set(s.copies[0].sentences.map((x) => x.id)).size).toBe(2);
  });
});

describe("放在正片的哪裡", () => {
  const all = sentences.map((s) => s.id);
  it("最前面", () => expect(order(FRONT)).toEqual(["開頭精華*40", ...all]));
  it("開頭剪掉過，還是在最前面", () => expect(order(tl([40, 45, "a"], [3, 60]))).toEqual(["a*40", ...all]));
  it("最後面", () => expect(order(tl([0, 60], [40, 45, "a"]))).toEqual([...all, "a*40"]));
  it("中間：那一段在句子的地方分成兩半", () => expect(order(tl([0, 10], [40, 45, "a"], [10, 60]))).toEqual([0, 1, "a*40", ...all.slice(2)]));
  it("前後各一份", () => expect(order(tl([40, 45, "a"], [0, 60], [20, 25, "b"]))).toEqual(["a*40", ...all, "b*20"]));
  it("每一段都記得是第幾份，只有第一段是開頭；沒取名字的也算", () => {
    const d = at(tl([30, 45], [0, 60], [20, 30, "b"]));
    const rows = lines(withCopies(paragraphs(sentences), shownOf(t, d), d));
    expect(rows.flatMap((p) => (p.copy ? [[p.copy.n, p.copy.name, p.copy.head]] : []))).toEqual([[0, "", true], [0, "", false], [0, "", false], [1, "b", true], [1, "b", false]]);
  });
  it("名字不一樣的兩份排在一起，順序不變", () => expect(order(tl([40, 45, "a"], [20, 25, "b"], [0, 60]))).toEqual(["a*40", "b*20", ...all]));
});

describe("現在唸到哪裡", () => {
  const s = shownOf(t, at(FRONT));
  it("在精華就是精華那一份，過了就是正片", () => {
    expect(nowInShown(s, 2 * S, 42 * S)).toBe(COPY_AT + 2 * S);
    expect(nowInShown(s, 5 * S, 0)).toBe(0);
  });
});

describe("選字", () => {
  const d = at(FRONT);
  const s = shownOf(t, d);
  it("正片到最後一個字，不會選到精華", () => expect(pickBetween(s, d, 58, 60)).toEqual({ words: { startMs: 58 * S, endMs: 59 * S + 800 } }));
  it("精華裡的字是成品時間，左右拖都一樣", () => {
    expect(pickBetween(s, d, 62, 64)).toEqual({ out: { startMs: 1 * S, endMs: 2 * S + 800 } });
    expect(pickBetween(s, d, 64, 62)).toEqual({ out: { startMs: 1 * S, endMs: 2 * S + 800 } });
  });
  it("從精華拖進正片：成品上的那一段", () => expect(pickBetween(s, d, 64, 2)).toEqual({ out: { startMs: 3 * S, endMs: 7 * S } }));
  it("沒有拖到字", () => expect(pickBetween(s, d, 62, 62)).toBeNull());
  it("文字只拿精華那一份；引用的時間是精華的，句子編號是原本的", () => {
    const sel = { startMs: COPY_AT + S, endMs: COPY_AT + 2800 };
    expect(textOfSelection(allText(t, s), sel, new Set(), true)).toBe(words[41].text + words[42].text);
    expect(quoteOf(t, d, sel)).toMatchObject({ from: 8, to: 8, text: words[41].text + words[42].text, at: "0:01–0:02" });
  });
});

describe("在精華剪字", () => {
  const cut = (x: Timeline, a: number, b: number) => {
    const d = at(x);
    const s = shownOf(t, d);
    const p = pickBetween(s, d, a, b);
    const r = copyCut(s, d, p && "out" in p ? p.out : { startMs: 0, endMs: 0 });
    return cutOnTrack(x, "main", r.startMs, r.endMs);
  };
  it("只有精華那一份的字不見，正片一個字都沒少", () => {
    const next = cut(FRONT, 63, 64);
    expect(said(shownOf(t, at(next)))).toEqual([[[40, 41, 43, 44]]]);
    expect(at(next).cuts).toEqual([]);
  });
  it("第一個字、最後一個字：剪到底，不留一小段沒聲音的，也不會剪到正片", () => {
    const head = cut(FRONT, 61, 62);
    expect(head.tracks[0].clips[0].inMs).toBeGreaterThanOrEqual(40_800);
    expect(head.tracks[0].clips[0].inMs).toBeLessThanOrEqual(41 * S);
    const tail = cut(FRONT, 65, 66);
    const last = tail.tracks[0].clips[1];
    expect([last.inMs, last.outMs]).toEqual([0, 60 * S]);
    expect(tail.tracks[0].clips[0].outMs).toBeLessThanOrEqual(44 * S);
  });
  it("隔壁的字剪過了：剪到接起來的地方", () => {
    const once = cut(FRONT, 63, 64);
    const twice = cut(once, 63, 64);
    expect(said(shownOf(t, at(twice)))).toEqual([[[40, 41, 44]]]);
    expect(twice.tracks[0].clips).toHaveLength(3);
  });
});
